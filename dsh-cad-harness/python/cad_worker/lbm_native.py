"""Native D3Q19 BGK LBM (numba, CPU) — the `native` fluid backend.

This is the first slice of the fluid-backend plan in
`docs/dev/FLUID-BACKENDS.md`: a self-contained, dependency-light 3D LBM
channel used to validate the shared geometry/BC/report contract.  It is
deliberately *not* a general CFD solver yet: it has bounce-back walls,
an equilibrium velocity inlet and a pressure outlet.  STL/voxel geometry,
Zou-He inlet, LES and moving boundaries come in the next slices.

The output shape mirrors the XLB channel template so the acceptance suite
and the eventual `simulate_flow` adapter can compare backends on the same
metrics (peak ratio, mirror error, inlet velocity, wall time).

Run:
    python python/cad_worker/lbm_native.py --json --grid 48 24 24 \
        --u 0.05 --re 100 --steps 20000
"""

from __future__ import annotations

import argparse
import json
import math
import resource
import sys
import time

import numpy as np
from numba import njit

# Fluid presets for the lattice -> SI conversion (G0-1, 2026-12-07).
#
# These numbers never reach the solver: the lattice run is unchanged, and the
# conversion only relabels its output.  A wrong preset therefore cannot
# destabilise a run — it can only mis-state the engineering units, which is
# why `physical` reports the preset it used verbatim.
FLUID_PRESETS = {
    "water": {"name": "water@20C", "density": 998.2, "kinematicViscosity": 1.004e-6},
    "air": {"name": "air@20C", "density": 1.204, "kinematicViscosity": 1.516e-5},
}
DEFAULT_FLUID = "water"


def resolve_fluid(fluid=None):
    """Normalise a fluid spec into {key, name, density, kinematicViscosity}.

    Accepts a preset name ("water"/"air"), or an explicit
    {"density", "kinematicViscosity"} dict (SI: kg/m3, m2/s).  Explicit values
    are used as given; the default preset only fills the gaps.
    """
    if fluid is None:
        fluid = DEFAULT_FLUID
    if isinstance(fluid, str):
        key = fluid.strip().lower()
        if key not in FLUID_PRESETS:
            raise ValueError(f"unknown fluid preset {fluid!r}; use one of {sorted(FLUID_PRESETS)}")
        out = dict(FLUID_PRESETS[key])
        out["key"] = key
        return out
    if not isinstance(fluid, dict):
        raise ValueError("fluid must be a preset name or a {density, kinematicViscosity} dict")
    key = str(fluid.get("key") or "").strip().lower()
    preset = FLUID_PRESETS.get(key) if key else None
    base = preset or FLUID_PRESETS[DEFAULT_FLUID]
    density = float(fluid.get("density") if fluid.get("density") is not None else base["density"])
    nu = float(fluid.get("kinematicViscosity") if fluid.get("kinematicViscosity") is not None else base["kinematicViscosity"])
    if density <= 0.0 or nu <= 0.0:
        raise ValueError("fluid density and kinematicViscosity must be positive")
    return {
        "key": key or "custom",
        "name": str(fluid.get("name") or (preset["name"] if preset else "custom")),
        "density": density,
        "kinematicViscosity": nu,
    }


_OPENING_NAMES = ["+x", "-x", "+y", "-y", "+z", "-z"]


def _parse_openings(openings):
    """['+x','+z'] -> face codes [0, 4].  Also accepts ints 0..5."""
    codes = []
    if isinstance(openings, (str, int)):
        openings = [openings]
    for item in openings:
        if isinstance(item, int):
            code = int(item)
        else:
            key = str(item).strip().lower()
            if key not in _OPENING_NAMES:
                raise ValueError(f"opening must be one of {_OPENING_NAMES}, got {item!r}")
            code = _OPENING_NAMES.index(key)
        if not 0 <= code < 6:
            raise ValueError(f"opening code out of range: {code}")
        codes.append(code)
    return codes


def _hydraulic_diameter_mm(solid, nx, ny, nz, dx_mm):
    """4A/P of the widest x-normal fluid plane, in mm.

    Uses the same plane that carries the most fluid cells (the inlet plane for
    a through-duct) and counts fluid/solid edges plus domain-edge fluid cells as
    perimeter.  A staircase estimate: fine for a label, not for calibration.
    """
    best_n = 0
    best_plane = None
    for x in range(nx):
        plane = ~solid[x]
        n = int(plane.sum())
        if n > best_n:
            best_n, best_plane = n, plane
    if best_plane is None or best_n == 0:
        return None
    p = best_plane.astype(np.int8)
    edges = int(np.abs(np.diff(p, axis=0)).sum() + np.abs(np.diff(p, axis=1)).sum())
    edges += int(p[0].sum() + p[-1].sum() + p[:, 0].sum() + p[:, -1].sum())
    if edges == 0:
        return None
    return 4.0 * best_n * float(dx_mm) * float(dx_mm) / (edges * float(dx_mm))


AXIS_VECTORS = {
    "x": (1.0, 0.0, 0.0), "-x": (-1.0, 0.0, 0.0),
    "y": (0.0, 1.0, 0.0), "-y": (0.0, -1.0, 0.0),
    "z": (0.0, 0.0, 1.0), "-z": (0.0, 0.0, -1.0),
}


def parse_flow_axis(axis):
    """'x' | '-y' | 'z' | [dx,dy,dz] -> unit vector in world coordinates."""
    if axis is None:
        return np.array([1.0, 0.0, 0.0])
    if isinstance(axis, str):
        key = axis.strip().lower()
        if key not in AXIS_VECTORS:
            raise ValueError(f"flow axis must be one of {sorted(AXIS_VECTORS)} or a 3-vector")
        return np.array(AXIS_VECTORS[key], dtype=np.float64)
    vec = np.asarray(axis, dtype=np.float64).reshape(-1)
    if vec.shape != (3,) or float(np.linalg.norm(vec)) == 0.0:
        raise ValueError("flow axis must be a non-zero 3-vector")
    return vec / float(np.linalg.norm(vec))


def rotation_from_to(src, dst):
    """3x3 R with R @ src_hat == dst_hat (Rodrigues, with the 0/180 cases)."""
    a = np.asarray(src, dtype=np.float64)
    a = a / np.linalg.norm(a)
    b = np.asarray(dst, dtype=np.float64)
    b = b / np.linalg.norm(b)
    v = np.cross(a, b)
    c = float(np.dot(a, b))
    if c > 1.0 - 1e-12:
        return np.eye(3)
    if c < -1.0 + 1e-12:
        axis = np.array([1.0, 0.0, 0.0]) if abs(a[0]) <= 0.9 else np.array([0.0, 1.0, 0.0])
        axis = axis - a * float(np.dot(axis, a))
        axis = axis / np.linalg.norm(axis)
        return 2.0 * np.outer(axis, axis) - np.eye(3)
    vx = np.array([[0.0, -v[2], v[1]], [v[2], 0.0, -v[0]], [-v[1], v[0], 0.0]])
    return np.eye(3) + vx + vx @ vx * (1.0 / (1.0 + c))


def to_world(points, rotation):
    """Flow-frame mm -> world mm.  rotation is R with v_flow = R @ v_world,
    so the inverse on row vectors is `p @ R`."""
    if rotation is None:
        return points
    return np.asarray(points, dtype=np.float64) @ np.asarray(rotation, dtype=np.float64)


# D3Q19.  Order matters for OPP; keep this table and the opposite table in
# sync.  Weights sum to 1.
C = np.array(
    [
        [0, 0, 0],
        [1, 0, 0], [-1, 0, 0],
        [0, 1, 0], [0, -1, 0],
        [0, 0, 1], [0, 0, -1],
        [1, 1, 0], [-1, -1, 0],
        [1, -1, 0], [-1, 1, 0],
        [1, 0, 1], [-1, 0, -1],
        [1, 0, -1], [-1, 0, 1],
        [0, 1, 1], [0, -1, -1],
        [0, 1, -1], [0, -1, 1],
    ],
    dtype=np.int32,
)
W = np.array(
    [
        1.0 / 3.0,
        1.0 / 18.0, 1.0 / 18.0,
        1.0 / 18.0, 1.0 / 18.0,
        1.0 / 18.0, 1.0 / 18.0,
        1.0 / 36.0, 1.0 / 36.0,
        1.0 / 36.0, 1.0 / 36.0,
        1.0 / 36.0, 1.0 / 36.0,
        1.0 / 36.0, 1.0 / 36.0,
        1.0 / 36.0, 1.0 / 36.0,
        1.0 / 36.0, 1.0 / 36.0,
    ],
    dtype=np.float64,
)
OPP = np.array(
    [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17],
    dtype=np.int32,
)
# Unknown populations at an x-normal velocity inlet (cx > 0).
UNKNOWN_X = np.array([1, 7, 9, 11, 13], dtype=np.int32)


@njit(cache=True)
def _feq(i, rho, ux, uy, uz):
    cu = C[i, 0] * ux + C[i, 1] * uy + C[i, 2] * uz
    u2 = ux * ux + uy * uy + uz * uz
    return W[i] * rho * (1.0 + 3.0 * cu + 4.5 * cu * cu - 1.5 * u2)


@njit(cache=True)
def _macroscopic(f, rho, ux, uy, uz, solid, nx, ny, nz):
    for x in range(nx):
        for y in range(ny):
            for z in range(nz):
                if solid[x, y, z]:
                    rho[x, y, z] = 1.0
                    ux[x, y, z] = 0.0
                    uy[x, y, z] = 0.0
                    uz[x, y, z] = 0.0
                    continue
                r = 0.0
                mx = 0.0
                my = 0.0
                mz = 0.0
                for i in range(19):
                    fi = f[i, x, y, z]
                    r += fi
                    mx += fi * C[i, 0]
                    my += fi * C[i, 1]
                    mz += fi * C[i, 2]
                if r <= 1e-12:
                    r = 1e-12
                rho[x, y, z] = r
                ux[x, y, z] = mx / r
                uy[x, y, z] = my / r
                uz[x, y, z] = mz / r


@njit(cache=True)
def _collide(f, f_post, solid, tau, nx, ny, nz):
    inv_tau = 1.0 / tau
    for x in range(nx):
        for y in range(ny):
            for z in range(nz):
                if solid[x, y, z]:
                    for i in range(19):
                        f_post[i, x, y, z] = 0.0
                    continue
                r = 0.0
                mx = 0.0
                my = 0.0
                mz = 0.0
                for i in range(19):
                    fi = f[i, x, y, z]
                    r += fi
                    mx += fi * C[i, 0]
                    my += fi * C[i, 1]
                    mz += fi * C[i, 2]
                if r <= 1e-12:
                    r = 1e-12
                ux = mx / r
                uy = my / r
                uz = mz / r
                for i in range(19):
                    fi = f[i, x, y, z]
                    f_post[i, x, y, z] = fi - inv_tau * (fi - _feq(i, r, ux, uy, uz))


@njit(cache=True)
def _collide_regularized(f, f_post, solid, tau, cs, use_les, nx, ny, nz):
    """Regularized BGK (+ optional Smagorinsky), stable as tau -> 0.5.

    Plain BGK multiplies the raw non-equilibrium part, which carries the
    grid-scale modes that blow up near tau=0.5.  Here f^neq is projected onto
    its second-order Hermite content (the momentum-flux tensor) and rebuilt:

        f_i^neq = 4.5 w_i [ Qxx(cx^2-1/3) + ... + 2 Qxy cx cy + ... ]
        f_post  = feq + (1 - 1/tau_eff) f^neq

    The projection drops exactly the modes that are not resolved, which is why
    this runs at tau 0.5002 where BGK diverges.
    """
    cs2 = cs * cs
    for x in range(nx):
        for y in range(ny):
            for z in range(nz):
                if solid[x, y, z]:
                    for i in range(19):
                        f_post[i, x, y, z] = 0.0
                    continue
                r = 0.0
                ux = 0.0
                uy = 0.0
                uz = 0.0
                mxx = 0.0
                myy = 0.0
                mzz = 0.0
                mxy = 0.0
                mxz = 0.0
                myz = 0.0
                for i in range(19):
                    fi = f[i, x, y, z]
                    r += fi
                    cx = C[i, 0]
                    cy = C[i, 1]
                    cz = C[i, 2]
                    ux += fi * cx
                    uy += fi * cy
                    uz += fi * cz
                    mxx += fi * cx * cx
                    myy += fi * cy * cy
                    mzz += fi * cz * cz
                    mxy += fi * cx * cy
                    mxz += fi * cx * cz
                    myz += fi * cy * cz
                if r <= 1e-12:
                    r = 1e-12
                ux = ux / r
                uy = uy / r
                uz = uz / r
                qxx = mxx - r / 3.0 - r * ux * ux
                qyy = myy - r / 3.0 - r * uy * uy
                qzz = mzz - r / 3.0 - r * uz * uz
                qxy = mxy - r * ux * uy
                qxz = mxz - r * ux * uz
                qyz = myz - r * uy * uz
                tau_eff = tau
                if use_les:
                    qnorm = np.sqrt(2.0 * (qxx * qxx + qyy * qyy + qzz * qzz
                                           + 2.0 * (qxy * qxy + qxz * qxz + qyz * qyz)))
                    strain = 3.0 * qnorm / (2.0 * r * tau)
                    tau_eff = tau + 3.0 * cs2 * strain
                    if tau_eff > 3.0:
                        tau_eff = 3.0
                relax = 1.0 - 1.0 / tau_eff
                for i in range(19):
                    cx = C[i, 0]
                    cy = C[i, 1]
                    cz = C[i, 2]
                    fneq = 4.5 * W[i] * (
                        qxx * (cx * cx - 1.0 / 3.0)
                        + qyy * (cy * cy - 1.0 / 3.0)
                        + qzz * (cz * cz - 1.0 / 3.0)
                        + 2.0 * qxy * cx * cy
                        + 2.0 * qxz * cx * cz
                        + 2.0 * qyz * cy * cz
                    )
                    f_post[i, x, y, z] = _feq(i, r, ux, uy, uz) + relax * fneq


@njit(cache=True)
def _collide_les(f, f_post, solid, tau, cs, nx, ny, nz):
    """BGK with a Smagorinsky sub-grid eddy viscosity.

    The non-equilibrium momentum flux gives the strain rate:
        Q_ab = M_ab - (rho/3) delta_ab - rho u_a u_b
        |S|  = 3 * |Q| / (2 rho tau),  nu_t = (Cs)^2 |S|,  tau_eff = tau + 3 nu_t
    This is what keeps tau away from 0.5 in a shear layer: it is a stability
    device first and a turbulence model second, which is why it stays opt-in
    (at laminar Re it would add viscosity that is not there).
    """
    cs2 = cs * cs
    for x in range(nx):
        for y in range(ny):
            for z in range(nz):
                if solid[x, y, z]:
                    for i in range(19):
                        f_post[i, x, y, z] = 0.0
                    continue
                r = 0.0
                ux = 0.0
                uy = 0.0
                uz = 0.0
                mxx = 0.0
                myy = 0.0
                mzz = 0.0
                mxy = 0.0
                mxz = 0.0
                myz = 0.0
                for i in range(19):
                    fi = f[i, x, y, z]
                    r += fi
                    cx = C[i, 0]
                    cy = C[i, 1]
                    cz = C[i, 2]
                    ux += fi * cx
                    uy += fi * cy
                    uz += fi * cz
                    mxx += fi * cx * cx
                    myy += fi * cy * cy
                    mzz += fi * cz * cz
                    mxy += fi * cx * cy
                    mxz += fi * cx * cz
                    myz += fi * cy * cz
                if r <= 1e-12:
                    r = 1e-12
                ux = ux / r
                uy = uy / r
                uz = uz / r
                qxx = mxx - r / 3.0 - r * ux * ux
                qyy = myy - r / 3.0 - r * uy * uy
                qzz = mzz - r / 3.0 - r * uz * uz
                qxy = mxy - r * ux * uy
                qxz = mxz - r * ux * uz
                qyz = myz - r * uy * uz
                qnorm = np.sqrt(2.0 * (qxx * qxx + qyy * qyy + qzz * qzz
                                       + 2.0 * (qxy * qxy + qxz * qxz + qyz * qyz)))
                strain = 3.0 * qnorm / (2.0 * r * tau)
                nu_t = cs2 * strain
                tau_eff = tau + 3.0 * nu_t
                if tau_eff > 3.0:
                    tau_eff = 3.0
                inv_tau = 1.0 / tau_eff
                for i in range(19):
                    fi = f[i, x, y, z]
                    f_post[i, x, y, z] = fi - inv_tau * (fi - _feq(i, r, ux, uy, uz))


def _mirror_table(axis):
    out = np.zeros(19, dtype=np.int32)
    for i in range(19):
        target = C[i].copy()
        target[axis] = -target[axis]
        for j in range(19):
            if C[j, 0] == target[0] and C[j, 1] == target[1] and C[j, 2] == target[2]:
                out[i] = j
                break
    return out


MIRROR_Y = _mirror_table(1)
MIRROR_Z = _mirror_table(2)


@njit(cache=True)
def _stream_slip(f_post, f_new, solid, nx, ny, nz):
    """Streaming with specular (free-slip) lateral faces.

    An external box must not put no-slip walls beside the body: they grow
    boundary layers the body never sees and would carry streamwise drag.
    Specular reflection keeps the tangential component, so the lateral faces
    transfer no streamwise momentum and MEM stays "force on the body".
    """
    for i in range(19):
        cx = C[i, 0]
        cy = C[i, 1]
        cz = C[i, 2]
        o = OPP[i]
        my = MIRROR_Y[i]
        mz = MIRROR_Z[i]
        for x in range(nx):
            for y in range(ny):
                for z in range(nz):
                    if solid[x, y, z]:
                        f_new[i, x, y, z] = 0.0
                        continue
                    sx = x - cx
                    sy = y - cy
                    sz = z - cz
                    if sx < 0 or sx >= nx:
                        f_new[i, x, y, z] = f_post[o, x, y, z]
                    elif sy < 0 or sy >= ny:
                        f_new[i, x, y, z] = f_post[my, x, y, z]
                    elif sz < 0 or sz >= nz:
                        f_new[i, x, y, z] = f_post[mz, x, y, z]
                    elif solid[sx, sy, sz]:
                        f_new[i, x, y, z] = f_post[o, x, y, z]
                    else:
                        f_new[i, x, y, z] = f_post[i, sx, sy, sz]


@njit(cache=True)
def _stream(f_post, f_new, solid, nx, ny, nz):
    for i in range(19):
        cx = C[i, 0]
        cy = C[i, 1]
        cz = C[i, 2]
        for x in range(nx):
            for y in range(ny):
                for z in range(nz):
                    if solid[x, y, z]:
                        f_new[i, x, y, z] = 0.0
                        continue
                    sx = x - cx
                    sy = y - cy
                    sz = z - cz
                    if sx < 0 or sy < 0 or sz < 0 or sx >= nx or sy >= ny or sz >= nz or solid[sx, sy, sz]:
                        f_new[i, x, y, z] = f_post[OPP[i], x, y, z]
                    else:
                        f_new[i, x, y, z] = f_post[i, sx, sy, sz]


@njit(cache=True)
def _stream_ibb(f_post, f_new, solid, phi, nx, ny, nz):
    """Streaming with Bouzidi interpolated bounce-back on curved walls.

    `phi` is a signed distance to the surface at the interface band (positive
    in fluid, zero elsewhere).  For a blocked link the wall sits at
        q = phi_f / (phi_f - phi_solid_neighbour)      (0 < q <= 1)
    and the reflected population is the two-point Bouzidi form.  q = 0.5 (any
    link without a phi, e.g. a domain wall) reproduces plain bounce-back
    exactly, so this single kernel covers both cases.
    """
    for i in range(19):
        cx = C[i, 0]
        cy = C[i, 1]
        cz = C[i, 2]
        o = OPP[i]
        for x in range(nx):
            for y in range(ny):
                for z in range(nz):
                    if solid[x, y, z]:
                        f_new[i, x, y, z] = 0.0
                        continue
                    sx = x - cx
                    sy = y - cy
                    sz = z - cz
                    if sx < 0 or sy < 0 or sz < 0 or sx >= nx or sy >= ny or sz >= nz or solid[sx, sy, sz]:
                        f1 = f_post[o, x, y, z]
                        q = 0.5
                        if sx >= 0 and sy >= 0 and sz >= 0 and sx < nx and sy < ny and sz < nz:
                            pf = phi[x, y, z]
                            ps = phi[sx, sy, sz]
                            if pf > 0.0 and ps <= 0.0 and (pf - ps) > 1e-12:
                                q = pf / (pf - ps)
                                if q < 0.01:
                                    q = 0.01
                                elif q > 1.0:
                                    q = 1.0
                        tx = x + cx
                        ty = y + cy
                        tz = z + cz
                        if tx >= 0 and ty >= 0 and tz >= 0 and tx < nx and ty < ny and tz < nz and not solid[tx, ty, tz]:
                            f2 = f_post[o, tx, ty, tz]
                        else:
                            f2 = f1
                        if q < 0.5:
                            f_new[i, x, y, z] = 2.0 * q * f1 + (1.0 - 2.0 * q) * f2
                        else:
                            f_new[i, x, y, z] = (1.0 / (2.0 * q)) * f1 + ((2.0 * q - 1.0) / (2.0 * q)) * f2
                    else:
                        f_new[i, x, y, z] = f_post[i, sx, sy, sz]


@njit(cache=True)
def _zouhe_inlet(f, solid, nx, ny, nz, u_in):
    """Zou-He velocity inlet for an x-normal face, u=(u_in,0,0).

    Unknown populations are cx>0 (1,7,9,11,13).  Mass + x-momentum give
    rho=(K+N)/(1-u), and non-equilibrium bounce-back gives each unknown
    f_i = f_i^eq(rho,u) + (f_opp - f_opp^eq(rho,u)).  The five formulas
    satisfy the mass/momentum constraints exactly for u_y=u_z=0.
    """
    for y in range(ny):
        for z in range(nz):
            if solid[0, y, z]:
                continue
            known_sum = 0.0
            negative_sum = 0.0
            for i in range(19):
                is_unknown = False
                for k in range(5):
                    if i == UNKNOWN_X[k]:
                        is_unknown = True
                        break
                if is_unknown:
                    continue
                fi = f[i, 0, y, z]
                known_sum += fi
                if C[i, 0] < 0:
                    negative_sum += fi
            rho = (known_sum + negative_sum) / (1.0 - u_in)
            if rho < 1e-6:
                rho = 1e-6
            for k in range(5):
                i = UNKNOWN_X[k]
                j = OPP[i]
                f[i, 0, y, z] = _feq(i, rho, u_in, 0.0, 0.0) + (
                    f[j, 0, y, z] - _feq(j, rho, u_in, 0.0, 0.0)
                )


@njit(cache=True)
def _zouhe_inlet_pressure(f, solid, nx, ny, nz, rho_in):
    """Zou-He PRESSURE inlet for an x-normal face: rho prescribed, ux solved.

    Same unknown set as the velocity inlet (cx>0).  From mass and x-momentum:
        N = rho - K,   rho*u = -neg + N   =>   u = 1 - (K + neg)/rho
    with K the known-population sum and neg the cx<0 sum.  The unknowns then
    take the non-equilibrium bounce-back of their opposites.
    """
    for y in range(ny):
        for z in range(nz):
            if solid[0, y, z]:
                continue
            known_sum = 0.0
            negative_sum = 0.0
            for i in range(19):
                is_unknown = False
                for k in range(5):
                    if i == UNKNOWN_X[k]:
                        is_unknown = True
                        break
                if is_unknown:
                    continue
                fi = f[i, 0, y, z]
                known_sum += fi
                if C[i, 0] < 0:
                    negative_sum += fi
            ux = 1.0 - (known_sum + negative_sum) / rho_in
            if ux > 0.35:
                ux = 0.35
            elif ux < -0.35:
                ux = -0.35
            for k in range(5):
                i = UNKNOWN_X[k]
                j = OPP[i]
                f[i, 0, y, z] = _feq(i, rho_in, ux, 0.0, 0.0) + (
                    f[j, 0, y, z] - _feq(j, rho_in, ux, 0.0, 0.0)
                )


@njit(cache=True)
def _apply_inlet(f, solid, nx, ny, nz, u_in, use_zouhe):
    if use_zouhe:
        _zouhe_inlet(f, solid, nx, ny, nz, u_in)
        return
    # Simple equilibrium inlet, kept for regression/back-to-back comparison.
    for y in range(ny):
        for z in range(nz):
            if solid[0, y, z]:
                continue
            for i in range(19):
                f[i, 0, y, z] = _feq(i, 1.0, u_in, 0.0, 0.0)


@njit(cache=True)
def _outlet_cell(f, x, y, z, axis, side, rho_out):
    """Zou-He pressure on one face cell; replaces the INCOMING directions only.

    axis/side select the face (axis=0,side=+1 -> x=nx-1).  The outgoing
    populations are left alone: rewriting all 19 from an equilibrium pins
    momentum and mass, which is fine in a developed duct and wrong on an
    opening.
    """
    known_sum = 0.0
    positive_sum = 0.0
    for i in range(19):
        cn = C[i, 0] if axis == 0 else (C[i, 1] if axis == 1 else C[i, 2])
        if cn * side < 0:
            continue
        fi = f[i, x, y, z]
        known_sum += fi
        if cn * side > 0:
            positive_sum += fi
    u_n = (known_sum + positive_sum) / rho_out - 1.0
    if u_n > 0.35:
        u_n = 0.35
    elif u_n < -0.35:
        u_n = -0.35
    ux = u_n * side if axis == 0 else 0.0
    uy = u_n * side if axis == 1 else 0.0
    uz = u_n * side if axis == 2 else 0.0
    for i in range(19):
        cn = C[i, 0] if axis == 0 else (C[i, 1] if axis == 1 else C[i, 2])
        if cn * side >= 0:
            continue
        j = OPP[i]
        f[i, x, y, z] = _feq(i, rho_out, ux, uy, uz) + (
            f[j, x, y, z] - _feq(j, rho_out, ux, uy, uz)
        )


@njit(cache=True)
def _on_other_face(faces, face, x, y, z, nx, ny, nz):
    """True when the cell also sits on another active face (an edge).

    Applying two Zou-He outlets to one cell sets some incoming directions
    twice with different equilibria, which is inconsistent and unstable; the
    edge is left to plain bounce-back instead.
    """
    for d in range(faces.shape[0]):
        g = faces[d]
        if g == face:
            continue
        ga = g // 2
        gs = 1 if g % 2 == 0 else -1
        if ga == 0:
            gi = nx - 1 if gs > 0 else 0
            if x == gi:
                return True
        elif ga == 1:
            gi = ny - 1 if gs > 0 else 0
            if y == gi:
                return True
        else:
            gi = nz - 1 if gs > 0 else 0
            if z == gi:
                return True
    return False


@njit(cache=True)
def _apply_openings(f, solid, nx, ny, nz, faces, rho_out):
    """Apply a Zou-He pressure outlet to every declared face (face code list).

    0..5 = +x,-x,+y,-y,+z,-z.  A cell on two faces (an edge) takes the first
    matching face; edges carry a negligible share of the flow.
    """
    for c in range(faces.shape[0]):
        face = faces[c]
        axis = face // 2
        side = 1 if face % 2 == 0 else -1
        if axis == 0:
            x = nx - 1 if side > 0 else 0
            for y in range(ny):
                for z in range(nz):
                    if solid[x, y, z]:
                        continue
                    if _on_other_face(faces, face, x, y, z, nx, ny, nz):
                        continue
                    _outlet_cell(f, x, y, z, 0, side, rho_out)
        elif axis == 1:
            y = ny - 1 if side > 0 else 0
            for x in range(nx):
                for z in range(nz):
                    if solid[x, y, z]:
                        continue
                    if _on_other_face(faces, face, x, y, z, nx, ny, nz):
                        continue
                    _outlet_cell(f, x, y, z, 1, side, rho_out)
        else:
            z = nz - 1 if side > 0 else 0
            for x in range(nx):
                for y in range(ny):
                    if solid[x, y, z]:
                        continue
                    if _on_other_face(faces, face, x, y, z, nx, ny, nz):
                        continue
                    _outlet_cell(f, x, y, z, 2, side, rho_out)


@njit(cache=True)
def _face_flux_axis(f, solid, nx, ny, nz, axis, side):
    """Outflow (positive = leaving) through one face, lattice units."""
    # Measure ONE CELL INSIDE the face: a Zou-He/CB boundary rewrites the
    # incoming populations, so the flux computed on the boundary plane is not
    # the physical one (it read 20% low even on a straight channel).
    total = 0.0
    if axis == 0:
        x = max(0, nx - 2) if side > 0 else min(nx - 1, 1)
        for y in range(ny):
            for z in range(nz):
                if solid[x, y, z]:
                    continue
                for i in range(19):
                    total += f[i, x, y, z] * C[i, 0] * side
    elif axis == 1:
        y = max(0, ny - 2) if side > 0 else min(ny - 1, 1)
        for x in range(nx):
            for z in range(nz):
                if solid[x, y, z]:
                    continue
                for i in range(19):
                    total += f[i, x, y, z] * C[i, 1] * side
    else:
        z = max(0, nz - 2) if side > 0 else min(nz - 1, 1)
        for x in range(nx):
            for y in range(ny):
                if solid[x, y, z]:
                    continue
                for i in range(19):
                    total += f[i, x, y, z] * C[i, 2] * side
    return total


@njit(cache=True)
def _outlet_nee(f, solid, rho, u, nx, ny, nz, rho_out):
    """Non-equilibrium extrapolation (NEE) outlet at x=nx-1.

    For the incoming directions only:

        f_i(b) = feq_i(rho_target, u_neighbour) + [f_i(n) - feq_i(rho_n, u_neighbour)]

    The second bracket is the non-equilibrium part taken from the interior, so
    the boundary adds no constraint of its own — that is exactly what the
    all-19 equilibrium outlet gets wrong on an open boundary (19 constraints
    where the physics allows about four).
    """
    xn = nx - 2
    for y in range(ny):
        for z in range(nz):
            if solid[nx - 1, y, z]:
                continue
            rn = rho[xn, y, z]
            ux = u[0, xn, y, z]
            uy = u[1, xn, y, z]
            uz = u[2, xn, y, z]
            for i in range(19):
                if C[i, 0] >= 0:
                    continue
                f[i, nx - 1, y, z] = _feq(i, rho_out, ux, uy, uz) + (
                    f[i, xn, y, z] - _feq(i, rn, ux, uy, uz)
                )


@njit(cache=True)
def _apply_outlet_pressure(f, solid, u, nx, ny, nz):
    # Pressure outlet: rho=1 and zero-gradient velocity from the last fluid cell.
    for y in range(ny):
        for z in range(nz):
            if solid[nx - 1, y, z]:
                continue
            ux = u[0, nx - 2, y, z]
            uy = u[1, nx - 2, y, z]
            uz = u[2, nx - 2, y, z]
            for i in range(19):
                f[i, nx - 1, y, z] = _feq(i, 1.0, ux, uy, uz)


@njit(cache=True)
def _wall_force(f_post, solid, nx, ny, nz, slip_lateral):
    """Momentum-exchange force on the solids, lattice units.

    Every bounce-back link carries 2*c_i*f_i into the wall.  Links that leave
    the domain through an x-normal face are the inlet/outlet BCs, not walls, so
    they are excluded; lateral faces and internal solids are counted.
    """
    fx = 0.0
    fy = 0.0
    fz = 0.0
    for x in range(nx):
        for y in range(ny):
            for z in range(nz):
                if solid[x, y, z]:
                    continue
                for i in range(19):
                    cx = C[i, 0]
                    cy = C[i, 1]
                    cz = C[i, 2]
                    sx = x + cx
                    sy = y + cy
                    sz = z + cz
                    if sx < 0 or sx >= nx:
                        continue
                    lateral_blocked = sy < 0 or sz < 0 or sy >= ny or sz >= nz
                    if lateral_blocked and slip_lateral:
                        continue
                    if lateral_blocked or solid[sx, sy, sz]:
                        m = 2.0 * f_post[i, x, y, z]
                        fx += m * cx
                        fy += m * cy
                        fz += m * cz
    return fx, fy, fz


@njit(cache=True)
def _momentum_flux_x(f, solid, nx, ny, nz, xface):
    """Sum of the xx momentum-flux component through an x-normal face."""
    total = 0.0
    for y in range(ny):
        for z in range(nz):
            if solid[xface, y, z]:
                continue
            for i in range(19):
                total += f[i, xface, y, z] * C[i, 0] * C[i, 0]
    return total


@njit(cache=True)
def _total_mass(f, solid, nx, ny, nz):
    total = 0.0
    for x in range(nx):
        for y in range(ny):
            for z in range(nz):
                if solid[x, y, z]:
                    continue
                for i in range(19):
                    total += f[i, x, y, z]
    return total


def voxelize_stl(stl_path, dx_mm=1.0, pad=0.0, seal_outside=True, flow_dir=None):
    """Rasterize a solid STL to a boolean solid mask along x.

    The ray is cast along +x for every (y,z) cell centre and the hit intervals
    are marked solid.  This is the "fluid flows through the bore" convention
    used by the MPM tool: the STL is the SOLID (pipe wall, valve body), and the
    void inside is fluid.  For a pipe with open ends, use pad=0 so the inlet
    and outlet faces are the pipe ends; padding would add fluid cells outside
    the pipe and the inlet BC would drive them too.

    Returns (solid, origin_mm, cells, stats).  The mesh must be x-ray-closed
    enough that hits alternate enter/exit; open shells still work as long as
    the wall is traversed an even number of times.
    """
    try:
        import trimesh
    except Exception as error:  # pragma: no cover - runtime dependency
        raise RuntimeError("voxelize_stl needs trimesh in the Python runtime") from error

    dx = float(dx_mm)
    if dx <= 0:
        raise ValueError("dx_mm must be > 0")
    mesh = trimesh.load(stl_path, force="mesh")
    if isinstance(mesh, trimesh.Scene):
        mesh = trimesh.util.concatenate(tuple(mesh.geometry.values()))
    if mesh.is_empty:
        raise ValueError(f"empty STL: {stl_path}")
    # Rotate the SOLID so the requested flow direction becomes +x; the solver
    # only ever streams along +x.  `rotation` maps world -> flow frame, and the
    # outputs are mapped back with `to_world`.
    rotation = None
    if flow_dir is not None:
        direction = parse_flow_axis(flow_dir)
        candidate = rotation_from_to(direction, (1.0, 0.0, 0.0))
        if not np.allclose(candidate, np.eye(3)):
            mesh.vertices = np.asarray(mesh.vertices, dtype=np.float64) @ candidate.T
            rotation = candidate
    bounds = np.asarray(mesh.bounds, dtype=np.float64)
    origin = bounds[0] - float(pad) * dx
    span = bounds[1] - bounds[0] + 2.0 * float(pad) * dx
    cells = np.maximum(8, np.ceil(span / dx).astype(np.int64))
    if int(cells[0]) * int(cells[1]) * int(cells[2]) > 4_000_000:
        raise ValueError(f"voxel grid too large: {tuple(int(v) for v in cells)} (limit 4M cells)")
    nx, ny, nz = (int(v) for v in cells)
    xs = origin[0] + (np.arange(nx) + 0.5) * dx
    ys = origin[1] + (np.arange(ny) + 0.5) * dx
    zs = origin[2] + (np.arange(nz) + 0.5) * dx
    yy, zz = np.meshgrid(ys, zs, indexing="ij")
    origins = np.column_stack([
        np.full(yy.size, origin[0] - dx),
        yy.ravel(),
        zz.ravel(),
    ])
    directions = np.zeros_like(origins)
    directions[:, 0] = 1.0
    intersector = trimesh.ray.ray_triangle.RayMeshIntersector(mesh)
    locations, index_ray, _ = intersector.intersects_location(origins, directions, multiple_hits=True)

    solid = np.zeros((nx, ny, nz), dtype=np.bool_)
    hits_by_ray = {}
    for x_hit, ray in zip(locations[:, 0], index_ray):
        hits_by_ray.setdefault(int(ray), []).append(float(x_hit))
    for ray, hits in hits_by_ray.items():
        hits.sort()
        iy = ray // nz
        iz = ray % nz
        for a, b in zip(hits[0::2], hits[1::2]):
            if b <= a:
                continue
            i0 = int(np.ceil((a - origin[0]) / dx - 0.5))
            i1 = int(np.floor((b - origin[0]) / dx - 0.5))
            i0 = max(0, i0)
            i1 = min(nx - 1, i1)
            if i1 >= i0:
                solid[i0:i1 + 1, iy, iz] = True
    sealed = 0
    if seal_outside:
        # A round pipe inside a rectangular grid leaves fluid corners OUTSIDE
        # the pipe; the inlet BC would drive them as a second, wall-less duct.
        # Flood-fill the mid-plane fluid from the border: that component is
        # "outside the part"; the bore is enclosed by the wall and stays fluid.
        mid = nx // 2
        fluid2d = ~solid[mid]
        outside = np.zeros_like(fluid2d)
        stack = []
        for iy in range(ny):
            for iz in range(nz):
                if (iy in (0, ny - 1) or iz in (0, nz - 1)) and fluid2d[iy, iz]:
                    outside[iy, iz] = True
                    stack.append((iy, iz))
        while stack:
            iy, iz = stack.pop()
            for dy, dz in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                jy, jz = iy + dy, iz + dz
                if 0 <= jy < ny and 0 <= jz < nz and fluid2d[jy, jz] and not outside[jy, jz]:
                    outside[jy, jz] = True
                    stack.append((jy, jz))
        for iy in range(ny):
            for iz in range(nz):
                if outside[iy, iz]:
                    solid[:, iy, iz] = True
                    sealed += 1
    solid_cells = int(solid.sum())
    fluid_cells = int((~solid).sum())
    if solid_cells == 0:
        raise ValueError("voxelization produced no solid cells; check dx and the mesh")
    # Signed distance at the interface band, for interpolated bounce-back.
    # The sign comes from the voxel mask (we already know which side each band
    # cell is on) and the magnitude from the mesh, which avoids trimesh's slow
    # ray-cast sign test.
    phi = np.zeros((nx, ny, nz), dtype=np.float32)
    band = np.zeros((nx, ny, nz), dtype=np.bool_)
    band[:-1] |= solid[:-1] != solid[1:]
    band[1:] |= solid[:-1] != solid[1:]
    band[:, :-1] |= solid[:, :-1] != solid[:, 1:]
    band[:, 1:] |= solid[:, :-1] != solid[:, 1:]
    band[:, :, :-1] |= solid[:, :, :-1] != solid[:, :, 1:]
    band[:, :, 1:] |= solid[:, :, :-1] != solid[:, :, 1:]
    band_cells = np.argwhere(band)
    if band_cells.size:
        points = origin + (band_cells + 0.5) * dx
        try:
            query = trimesh.proximity.ProximityQuery(mesh)
            _, distance, _ = query.on_surface(points)
            sign = np.where(solid[band], -1.0, 1.0)
            phi[band] = (np.asarray(distance, dtype=np.float64) * sign).astype(np.float32)
        except Exception:
            phi[:] = 0.0

    stats = {
        "stlPath": str(stl_path),
        "dxMm": dx,
        "originMm": [float(v) for v in origin],
        "cells": [nx, ny, nz],
        "solidCells": solid_cells,
        "fluidCells": fluid_cells,
        "sealedOutsideCells": sealed,
        "rotation": None if rotation is None else [[float(v) for v in row] for row in rotation],
        "interfaceCells": int(band_cells.shape[0]),
    }
    return solid, origin, cells, stats, phi


@njit(cache=True)
def _face_flux(f, solid, nx, ny, nz, xface):
    """Mass flux Σ f_i c_ix through an x-normal face (lattice units)."""
    total = 0.0
    for y in range(ny):
        for z in range(nz):
            if solid[xface, y, z]:
                continue
            for i in range(19):
                total += f[i, xface, y, z] * C[i, 0]
    return total


def _write_field_exports(field_dir, u, solid, nx, ny, nz, origin_mm, dx_mm, rotation=None):
    """Write mid-z / mid-y slices (CSV) and a full structured-point VTK.

    Values are LATTICE units (ux/uy/uz/speed), not mm/s; the CSV header says so.
    Solid cells in the VTK are zero so the grid stays rectangular.
    """
    import os
    os.makedirs(field_dir, exist_ok=True)
    ox, oy, oz = (float(v) for v in origin_mm)
    dx = float(dx_mm)
    ux, uy, uz = u[0], u[1], u[2]
    speed = np.sqrt(ux * ux + uy * uy + uz * uz)
    files = {}

    for axis, index in (("z", nz // 2), ("y", ny // 2)):
        name = f"slice_{axis}.csv"
        path = os.path.join(field_dir, name)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write("# native LBM slice; units=lattice; flow=+x\n")
            fh.write("x_mm,y_mm,z_mm,ux,uy,uz,speed\n")
            if axis == "z":
                cells = ((x, y, index) for x in range(nx) for y in range(ny) if not solid[x, y, index])
            else:
                cells = ((x, index, z) for x in range(nx) for z in range(nz) if not solid[x, index, z])
            for x, y, z in cells:
                px, py, pz = to_world(
                    [[ox + (x + 0.5) * dx, oy + (y + 0.5) * dx, oz + (z + 0.5) * dx]], rotation
                )[0]
                fh.write(
                    f"{float(px):.6f},{float(py):.6f},{float(pz):.6f},"
                    f"{ux[x, y, z]:.8f},{uy[x, y, z]:.8f},{uz[x, y, z]:.8f},{speed[x, y, z]:.8f}\n"
                )
        files[f"slice_{axis}"] = path

    # STRUCTURED_POINTS cannot carry a rotation: a rotated grid is not
    # axis-aligned, so the VTK is omitted rather than silently mislabelled.
    if rotation is not None:
        return files
    vtk = os.path.join(field_dir, "volume.vtk")
    with open(vtk, "w", encoding="utf-8") as fh:
        fh.write("# vtk DataFile Version 3.0\n")
        fh.write("native LBM field (lattice units; solid cells zero)\n")
        fh.write("ASCII\nDATASET STRUCTURED_POINTS\n")
        fh.write(f"DIMENSIONS {nx} {ny} {nz}\n")
        fh.write(f"ORIGIN {ox:.6f} {oy:.6f} {oz:.6f}\n")
        fh.write(f"SPACING {dx:.6f} {dx:.6f} {dx:.6f}\n")
        fh.write(f"POINT_DATA {nx * ny * nz}\n")
        fh.write("VECTORS velocity float\n")
        for z in range(nz):
            for y in range(ny):
                for x in range(nx):
                    if solid[x, y, z]:
                        fh.write("0 0 0\n")
                    else:
                        fh.write(f"{ux[x, y, z]:.8f} {uy[x, y, z]:.8f} {uz[x, y, z]:.8f}\n")
        fh.write("SCALARS speed float 1\nLOOKUP_TABLE default\n")
        for z in range(nz):
            for y in range(ny):
                for x in range(nx):
                    fh.write("0\n" if solid[x, y, z] else f"{speed[x, y, z]:.8f}\n")
    files["volume"] = vtk
    return files


def _write_tracer_frames(out_dir, u, solid, nx, ny, nz, origin_mm, dx_mm, frame_count, rotation=None):
    """Integrate massless tracers through the steady field and write playback frames.

    Not physical particles: each seed follows the final velocity field with a
    forward Euler step. Frames sample each path at the same phase so the panel
    shows moving streamlines instead of a static cloud.
    """
    import os
    os.makedirs(out_dir, exist_ok=True)
    ux, uy, uz = u[0], u[1], u[2]
    speed = np.sqrt(ux * ux + uy * uy + uz * uz)
    dx = float(dx_mm)
    ox, oy, oz = (float(v) for v in origin_mm)
    seeds = []
    for y in range(ny):
        for z in range(nz):
            if not solid[0, y, z]:
                seeds.append((0.5 * dx, (y + 0.5) * dx, (z + 0.5) * dx))
    if not seeds:
        return []
    # Keep the point cloud readable: cap at ~320 seeds, evenly spaced.
    stride = max(1, int(len(seeds) / 320))
    seeds = seeds[::stride]
    max_steps = 600
    dt = 3.0
    paths = []
    for sx, sy, sz in seeds:
        px, py, pz = sx, sy, sz
        points = []
        speeds = []
        for _ in range(max_steps):
            ix = int(px / dx)
            iy = int(py / dx)
            iz = int(pz / dx)
            if ix < 0 or iy < 0 or iz < 0 or ix >= nx or iy >= ny or iz >= nz:
                break
            if solid[ix, iy, iz]:
                break
            sp = float(speed[ix, iy, iz])
            points.append((ox + (ix + 0.5) * dx, oy + (iy + 0.5) * dx, oz + (iz + 0.5) * dx))
            speeds.append(sp)
            px += float(ux[ix, iy, iz]) * dt * dx
            py += float(uy[ix, iy, iz]) * dt * dx
            pz += float(uz[ix, iy, iz]) * dt * dx
        if len(points) >= 2:
            paths.append((points, speeds))
    if not paths:
        return []
    count = max(2, int(frame_count))
    frames = []
    vmax = 0.0
    for k in range(count):
        pos = []
        spd = []
        for points, speeds in paths:
            idx = int(round(k * (len(points) - 1) / (count - 1)))
            pos.append(points[idx])
            spd.append(speeds[idx])
            vmax = max(vmax, speeds[idx])
        arr = np.empty((len(pos), 4), dtype=np.float32)
        arr[:, :3] = to_world(np.asarray(pos, dtype=np.float64), rotation).astype(np.float32)
        arr[:, 3] = np.asarray(spd, dtype=np.float32)
        name = f"stream_{k:06d}.bin"
        # Playback layout is pos[3N] ++ speed[N], not interleaved.
        flat = np.concatenate([arr[:, :3].ravel(), arr[:, 3]]).astype(np.float32)
        flat.tofile(os.path.join(out_dir, name))
        frames.append({
            "step": k,
            "timeSec": k,
            "points": len(pos),
            "vmax": round(float(max(spd)), 6),
            "file": name,
        })
    return frames


def _flow_features(u, solid, nx, ny, nz, origin_mm, dx_mm, rotation=None):
    """Simple qualitative features for the verdict card: dead zone, backflow, jet."""
    ux, uy, uz = u[0], u[1], u[2]
    speed = np.sqrt(ux * ux + uy * uy + uz * uz)
    fluid = ~solid
    inlet_speed = float(speed[0][fluid[0]].mean()) if fluid[0].any() else 0.0
    peak = float(speed.max()) if speed.size else 0.0
    ox, oy, oz = (float(v) for v in origin_mm)
    dx = float(dx_mm)
    xs = np.arange(nx)[:, None, None]
    interior = (xs >= 2) & (xs <= nx - 3)
    features = []

    def add(kind, mask, severity):
        count = int(mask.sum())
        if count == 0:
            return
        idx = np.argwhere(mask)
        c = idx.mean(axis=0)
        centre = to_world([[ox + (float(c[0]) + 0.5) * dx,
                            oy + (float(c[1]) + 0.5) * dx,
                            oz + (float(c[2]) + 0.5) * dx]], rotation)[0]
        features.append({
            "kind": kind,
            "count": count,
            "centroidMm": [round(float(centre[0]), 4), round(float(centre[1]), 4), round(float(centre[2]), 4)],
            "severity": round(float(severity), 4),
        })

    if peak > 0:
        add("dead", interior & fluid & (speed < 0.08 * peak), 0.08 * peak)
        add("backflow", interior & fluid & (ux < -0.02 * peak), 0.02 * peak)
        if peak > 1.05 * inlet_speed and inlet_speed > 0:
            idx = np.unravel_index(int(np.argmax(speed)), speed.shape)
            jc = to_world([[ox + (float(idx[0]) + 0.5) * dx,
                            oy + (float(idx[1]) + 0.5) * dx,
                            oz + (float(idx[2]) + 0.5) * dx]], rotation)[0]
            features.append({
                "kind": "jet",
                "count": 1,
                "centroidMm": [
                    round(float(jc[0]), 4),
                    round(float(jc[1]), 4),
                    round(float(jc[2]), 4),
                ],
                "severity": round(peak / max(inlet_speed, 1e-12), 4),
            })
    return features


def run_channel(
    grid_shape=None,
    lattice_velocity=0.05,
    reynolds=100.0,
    steps=2000,
    *,
    solid_mask=None,
    dx_mm=1.0,
    origin_mm=(0.0, 0.0, 0.0),
    source="channel",
    inlet="zouhe",
    outlet="pressure",
    fluid=None,
    length_mm=None,
    drive="velocity",
    delta_p_pa=None,
    rotation=None,
    phi=None,
    openings=None,
    slip_lateral=False,
    les=False,
    smagorinsky=0.16,
    regularized=False,
    sample_x=None,
    snapshot_dir=None,
    snapshot_count=8,
    field_dir=None,
    tracers=False,
    tracer_count=8,
    progress=None,
    check_every=200,
):
    """Run a 3D channel (or a supplied solid mask) and report flow metrics.

    With no `solid_mask`, the domain is `grid_shape` cells, flow is +x, the
    y/z faces are no-slip bounce-back walls, x=0 is a velocity inlet and
    x=nx-1 is a pressure outlet.  With `solid_mask`, the caller owns the
    geometry (e.g. an STL voxelization); the same inlet/outlet faces apply.
    """
    if solid_mask is not None:
        solid = np.asarray(solid_mask, dtype=np.bool_)
        if solid.ndim != 3:
            raise ValueError("solid_mask must be a 3D boolean array")
        nx, ny, nz = (int(v) for v in solid.shape)
        if grid_shape is not None:
            want = tuple(int(v) for v in grid_shape)
            if want != (nx, ny, nz):
                raise ValueError(f"grid_shape {want} does not match solid_mask {(nx, ny, nz)}")
    else:
        if grid_shape is None:
            raise ValueError("run_channel needs grid_shape or solid_mask")
        nx, ny, nz = (int(v) for v in grid_shape)
        solid = np.zeros((nx, ny, nz), dtype=np.bool_)
        solid[:, 0, :] = True
        solid[:, ny - 1, :] = True
        solid[:, :, 0] = True
        solid[:, :, nz - 1] = True
    if min(nx, ny, nz) < 8:
        raise ValueError("grid must be at least 8 cells in every axis")
    if not (~solid[0]).any():
        raise ValueError("no fluid cells at the inlet face (x=0); is the geometry open along +x?")
    if not (~solid[nx - 1]).any():
        raise ValueError("no fluid cells at the outlet face (x=nx-1); is the geometry open along +x?")
    u_in = float(lattice_velocity)
    re = float(reynolds)
    if inlet not in ("zouhe", "equilibrium"):
        raise ValueError("inlet must be 'zouhe' or 'equilibrium'")
    if outlet not in ("pressure", "donothing", "nee"):
        raise ValueError("outlet must be 'pressure', 'donothing' or 'nee'")
    # G0-2c: explicit openings.  Each entry is a pressure outlet on a bounding
    # face ("+x", "-y", "+z", ...); the -x face stays the velocity inlet.
    opening_codes = None
    if openings is not None:
        faces = _parse_openings(openings)
        if 1 in faces:
            raise ValueError("'-x' is the velocity inlet; it cannot also be an opening")
        opening_codes = np.array(sorted(set(faces)), dtype=np.int64)
        if opening_codes.size == 0:
            opening_codes = None
    use_zouhe = inlet == "zouhe"
    # Characteristic length: (ny-1) cells is the XLB-template convention kept
    # for backward compatibility; pass length_mm to override it (the
    # general-geometry hook for G0).
    fluid_props = resolve_fluid(fluid)
    dx_m = float(dx_mm) / 1000.0
    if length_mm is not None:
        if float(length_mm) <= 0.0:
            raise ValueError("length_mm must be positive")
        length_m = float(length_mm) / 1000.0
        length_basis = "explicit lengthMm"
    else:
        length_m = float(ny - 1) * dx_m
        length_basis = "transverse cells (ny-1)"
    # Re = U*L/nu fixes the physical velocity.  u_lat then fixes the time and
    # pressure scales, so the three cannot drift apart.
    u_phys = re * float(fluid_props["kinematicViscosity"]) / length_m
    c_ref = u_phys / u_in
    dt_s = dx_m / c_ref
    p_scale = float(fluid_props["density"]) * c_ref * c_ref
    nu = u_in * (length_m / dx_m) / re
    tau = 3.0 * nu + 0.5
    if tau <= 0.5:
        raise ValueError("tau <= 0.5: choose a larger viscosity/lower Re")

    # Driving mode.  "velocity" keeps the Zou-He velocity inlet; "delta_p"
    # prescribes rho at the inlet so that p_in - p_out = delta_p_pa and the flow
    # rate is an OUTPUT.  Both share the same (nu, c_ref): the pressure is
    # converted with p_scale, so the pair still means the same physical fluid.
    use_les = bool(les)
    if use_les and not (0.0 <= float(smagorinsky) < 1.0):
        raise ValueError("smagorinsky must be in [0, 1)")

    use_regularized = bool(regularized)
    use_ibb = phi is not None

    def _apply_opening_set(field, solid_, u_, nx_, ny_, nz_, codes):
        # The axial face keeps the proven full-equilibrium outlet; lateral
        # faces get the incoming-only Zou-He (the all-19 form would pin them).
        rest = codes
        if 0 in codes:
            _apply_outlet_pressure(field, solid_, u_, nx_, ny_, nz_)
            rest = codes[codes != 0]
        if rest.size:
            _apply_openings(field, solid_, nx_, ny_, nz_, rest, 1.0)

    def _step_stream(post, nxt):
        if use_ibb:
            _stream_ibb(post, nxt, solid, phi, nx, ny, nz)
        elif slip_lateral:
            _stream_slip(post, nxt, solid, nx, ny, nz)
        else:
            _stream(post, nxt, solid, nx, ny, nz)

    def _step_collide(field, post):
        if use_regularized:
            _collide_regularized(field, post, solid, tau, float(smagorinsky), use_les, nx, ny, nz)
        elif use_les:
            _collide_les(field, post, solid, tau, float(smagorinsky), nx, ny, nz)
        else:
            _collide(field, post, solid, tau, nx, ny, nz)

    if drive not in ("velocity", "delta_p"):
        raise ValueError("drive must be 'velocity' or 'delta_p'")
    pressure_driven = drive == "delta_p"
    if pressure_driven:
        if delta_p_pa is None or float(delta_p_pa) <= 0.0:
            raise ValueError("drive='delta_p' needs a positive delta_p_pa")
        if outlet != "pressure":
            raise ValueError("drive='delta_p' needs outlet='pressure' (the reference pressure)")
        rho_in = 1.0 + 3.0 * float(delta_p_pa) / p_scale
        if rho_in <= 1.0:
            raise ValueError("delta_p_pa is too small for this velocity scale")
    else:
        rho_in = 1.0

    f = np.zeros((19, nx, ny, nz), dtype=np.float64)
    f_post = np.zeros_like(f)
    f_new = np.zeros_like(f)
    rho = np.ones((nx, ny, nz), dtype=np.float64)
    u = np.zeros((3, nx, ny, nz), dtype=np.float64)

    # Initial condition: equilibrium at rest, then the inlet BC sets the drive.
    # A pressure-driven run starts on the linear density ramp instead, so the
    # body force is already in place at step 0 (otherwise the inlet has to
    # pressurise the whole column first).
    if pressure_driven:
        for x in range(nx):
            frac = x / max(1, nx - 1)
            r = rho_in + (1.0 - rho_in) * frac
            for i in range(19):
                f[i, x, :, :] = _feq(i, r, 0.0, 0.0, 0.0)
    else:
        for i in range(19):
            f[i, :, :, :] = _feq(i, 1.0, 0.0, 0.0, 0.0)
    if pressure_driven:
        _zouhe_inlet_pressure(f, solid, nx, ny, nz, rho_in)
    else:
        _apply_inlet(f, solid, nx, ny, nz, u_in, use_zouhe)
    if outlet == "pressure":
        _apply_outlet_pressure(f, solid, u, nx, ny, nz)

    # Warm-up: the first call JIT-compiles the four kernels.  Timing that as
    # "solve" made a 64x32x32 run look 9x slower than a 48x24x24 one (the
    # compile time was being charged to the first 2,000 steps).  Measure it
    # separately, then time the remaining steps.
    t_compile0 = time.perf_counter()
    _macroscopic(f, rho, u[0], u[1], u[2], solid, nx, ny, nz)
    _step_collide(f, f_post)
    _step_stream(f_post, f_new)
    f, f_new = f_new, f
    if opening_codes is not None:
        _apply_opening_set(f, solid, u, nx, ny, nz, opening_codes)
    elif outlet == "donothing":
        f[:, nx - 1, :, :] = f_post[:, nx - 1, :, :]
    elif outlet == "nee":
        _outlet_nee(f, solid, rho, u, nx, ny, nz, 1.0)
    else:
        _apply_outlet_pressure(f, solid, u, nx, ny, nz)
    if pressure_driven:
        _zouhe_inlet_pressure(f, solid, nx, ny, nz, rho_in)
    else:
        _apply_inlet(f, solid, nx, ny, nz, u_in, use_zouhe)
    compile_seconds = time.perf_counter() - t_compile0

    stable = True
    mass0 = _total_mass(f, solid, nx, ny, nz)
    inlet_mass = 0.0
    outlet_mass = 0.0
    snapshots = []
    snap_steps = set()
    snap_pos = None
    snap_fluid = None
    snap_vmax = 0.0
    frame_style = "streamlines" if tracers else "field"
    if snapshot_dir and not tracers:
        import os
        os.makedirs(snapshot_dir, exist_ok=True)
        snap_fluid = ~solid
        snap_cells = np.argwhere(snap_fluid)
        origin = np.asarray(origin_mm, dtype=np.float64)
        snap_pos = to_world(origin + (snap_cells + 0.5) * float(dx_mm), rotation)
        if snapshot_count > 0:
            if snapshot_count == 1:
                snap_steps = {steps}
            else:
                snap_steps = {max(2, int(round(2 + i * (steps - 2) / (snapshot_count - 1)))) for i in range(snapshot_count)}
                snap_steps.add(steps)

    def _capture(step_no):
        nonlocal snap_vmax
        _macroscopic(f, rho, u[0], u[1], u[2], solid, nx, ny, nz)
        speed = np.sqrt(u[0] ** 2 + u[1] ** 2 + u[2] ** 2)
        vals = speed[snap_fluid]
        arr = np.concatenate([snap_pos.ravel(), vals]).astype(np.float32)
        name = f"frame_{int(step_no):06d}.bin"
        arr.tofile(os.path.join(snapshot_dir, name))
        vmax = float(vals.max()) if vals.size else 0.0
        snap_vmax = max(snap_vmax, vmax)
        snapshots.append({"step": int(step_no), "timeSec": int(step_no), "points": int(vals.size), "vmax": round(vmax, 6), "file": name})

    t0 = time.perf_counter()
    progress_every = max(10, steps // 20)
    for step in range(2, steps + 1):
        if progress is not None and step % progress_every == 0:
            progress(step, steps)
        _macroscopic(f, rho, u[0], u[1], u[2], solid, nx, ny, nz)
        _step_collide(f, f_post)
        _step_stream(f_post, f_new)
        f, f_new = f_new, f
        if opening_codes is not None:
            _apply_opening_set(f, solid, u, nx, ny, nz, opening_codes)
        elif outlet == "donothing":
            f[:, nx - 1, :, :] = f_post[:, nx - 1, :, :]
        elif outlet == "nee":
            _outlet_nee(f, solid, rho, u, nx, ny, nz, 1.0)
        else:
            _apply_outlet_pressure(f, solid, u, nx, ny, nz)
        if pressure_driven:
            _zouhe_inlet_pressure(f, solid, nx, ny, nz, rho_in)
        else:
            _apply_inlet(f, solid, nx, ny, nz, u_in, use_zouhe)
        inlet_mass += _face_flux(f, solid, nx, ny, nz, 0)
        outlet_mass += _face_flux(f, solid, nx, ny, nz, nx - 1)
        if step in snap_steps:
            _capture(step)
        if step % check_every == 0 or step == steps:
            if not np.isfinite(f).all():
                stable = False
                break
    wall = time.perf_counter() - t0
    timed_steps = max(1, steps - 1)

    _macroscopic(f, rho, u[0], u[1], u[2], solid, nx, ny, nz)
    flow_features = _flow_features(u, solid, nx, ny, nz, origin_mm, dx_mm, rotation)
    field_exports = _write_field_exports(field_dir, u, solid, nx, ny, nz, origin_mm, dx_mm, rotation) if field_dir else {}
    if snapshot_dir and tracers:
        snapshots = _write_tracer_frames(snapshot_dir, u, solid, nx, ny, nz, origin_mm, dx_mm, tracer_count, rotation)
        snap_vmax = max((s["vmax"] for s in snapshots), default=0.0)
    elif snapshot_dir and stable and steps not in snap_steps:
        _capture(steps)
    ux = u[0]
    mid_z = nz // 2
    sample_x = int(nx // 2 if sample_x is None else sample_x)
    sample_x = max(1, min(nx - 2, sample_x))
    profile = [float(ux[sample_x, y, mid_z]) for y in range(ny)]
    peak = max(profile) if profile else 0.0
    interior = profile[2:ny - 2]
    mirror_err = 0.0
    if interior:
        n = len(interior)
        mirror_err = max(abs(interior[i] - interior[n - 1 - i]) for i in range(n)) / (abs(peak) or 1.0)
    mass1 = _total_mass(f, solid, nx, ny, nz)
    mass_balance_residual = (mass1 - mass0) - (inlet_mass - outlet_mass)
    mass_balance_relative = abs(mass_balance_residual) / max(abs(inlet_mass), 1e-12)
    opening_flux = {}
    opening_balance_relative = None
    if opening_codes is not None:
        for code in opening_codes:
            code = int(code)
            ax = code // 2
            sd = 1 if code % 2 == 0 else -1
            opening_flux[_OPENING_NAMES[code]] = round(
                float(_face_flux_axis(f, solid, nx, ny, nz, ax, sd)), 6
            )
        # Positive = leaving the domain, so the inlet's flux is negative;
        # in = out means (sum of openings) + (inlet flux) == 0.
        open_sum = sum(opening_flux.values())
        inlet_flux = float(_face_flux_axis(f, solid, nx, ny, nz, 0, -1))
        opening_balance_relative = abs(open_sum + inlet_flux) / max(abs(inlet_flux), 1e-12)

    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    max_rss_mb = rss / (1024 * 1024) if sys.platform == "darwin" else rss / 1024

    # --- lattice -> SI (G0-1) --------------------------------------------
    # Probe one plane in from each end: the Zou-He inlet and the pressure
    # outlet both perturb the density of the plane they touch, so measuring
    # x=1 / x=nx-2 would charge the boundary condition to the pressure drop.
    pad_x = max(1, nx // 10)
    x_in = pad_x
    x_out = nx - 1 - pad_x
    if x_out <= x_in:
        x_in, x_out = 1 if nx > 3 else 0, (nx - 2 if nx > 3 else nx - 1)
    inlet_plane = ~solid[x_in]
    outlet_plane = ~solid[x_out]
    q_lat = float(ux[x_in][inlet_plane].sum()) if inlet_plane.any() else 0.0
    rho_in = float(rho[x_in][inlet_plane].mean()) if inlet_plane.any() else 1.0
    rho_out = float(rho[x_out][outlet_plane].mean()) if outlet_plane.any() else 1.0
    dp_lat = (1.0 / 3.0) * (rho_in - rho_out)
    q_m3s = q_lat * dx_m * dx_m * c_ref
    n_inlet = int(inlet_plane.sum()) if inlet_plane.any() else 0
    u_mean_lat = q_lat / n_inlet if n_inlet else 0.0
    re_actual = u_mean_lat * (length_m / dx_m) / nu if nu > 0 else 0.0
    u_lat_max = float(np.sqrt(ux * ux + u[1] * u[1] + u[2] * u[2]).max())
    hydraulic_mm = _hydraulic_diameter_mm(solid, nx, ny, nz, dx_mm)
    # --- momentum-exchange force on the solids (G0-3) ---------------------
    # Measured on one more post-collision state, then checked against the
    # control-volume balance F = dp*A + flux_in - flux_out (no external data).
    _step_collide(f, f_post)
    fx_lat, fy_lat, fz_lat = _wall_force(f_post, solid, nx, ny, nz, bool(slip_lateral))
    flux_in = _momentum_flux_x(f, solid, nx, ny, nz, 0)
    flux_out = _momentum_flux_x(f, solid, nx, ny, nz, nx - 1)
    in_face = ~solid[0]
    out_face = ~solid[nx - 1]
    p_in_face = float(rho[0][in_face].mean()) if in_face.any() else 1.0
    p_out_face = float(rho[nx - 1][out_face].mean()) if out_face.any() else 1.0
    area_lat = float(in_face.sum())
    dp_face_lat = (p_in_face - p_out_face) / 3.0
    # Pi_xx already carries the static pressure (p = rho/3), so the balance is
    # just the flux difference; adding dp*A again double-counts it (it did, by
    # 2.2x, before this was fixed).
    f_balance = flux_in - flux_out
    force_scale = float(fluid_props["density"]) * dx_m ** 4 / (dt_s ** 2)
    frontal_cells = int(solid.any(axis=0).sum())
    frontal_m2 = frontal_cells * (dx_m * dx_m)
    dyn_pressure = 0.5 * float(fluid_props["density"]) * u_phys * u_phys
    drag_coefficient = (fx_lat * force_scale) / (dyn_pressure * frontal_m2) if frontal_m2 > 0 and dyn_pressure > 0 else None
    lift_coefficient = (fy_lat * force_scale) / (dyn_pressure * frontal_m2) if frontal_m2 > 0 and dyn_pressure > 0 else None

    box = np.array([
        [float(origin_mm[0]) + a * nx * float(dx_mm),
         float(origin_mm[1]) + b * ny * float(dx_mm),
         float(origin_mm[2]) + c * nz * float(dx_mm)]
        for a in (0.0, 1.0) for b in (0.0, 1.0) for c in (0.0, 1.0)
    ])
    box_world = to_world(box, rotation)
    bounds_mm = {
        "min": [round(float(v), 6) for v in box_world.min(axis=0)],
        "max": [round(float(v), 6) for v in box_world.max(axis=0)],
    }
    physical = {
        "units": "si",
        "fluid": fluid_props,
        "voxelSizeMm": float(dx_mm),
        "characteristicLengthMm": round(length_m * 1000.0, 6),
        "characteristicLengthBasis": length_basis,
        "hydraulicDiameterMm": None if hydraulic_mm is None else round(hydraulic_mm, 6),
        "reynolds": re,
        "inletVelocityMmPerSec": round(u_phys * 1000.0, 9),
        "velocityScaleMmPerSec": round(c_ref * 1000.0, 9),
        "timeStepSec": dt_s,
        "totalTimeSec": dt_s * steps,
        "pressureScalePaPerLattice": p_scale,
        "pressureDropPa": round(dp_lat * p_scale, 12),
        "pressureDropSpanMm": round((x_out - x_in) * float(dx_mm), 6),
        "flowRateLPerMin": round(q_m3s * 60000.0, 12),
        "massFlowKgPerSec": round(q_m3s * float(fluid_props["density"]), 12),
        "peakVelocityMmPerSec": round(float(peak) * c_ref * 1000.0, 9),
        "meanVelocityMmPerSec": round(u_mean_lat * c_ref * 1000.0, 9),
        "reynoldsActual": round(re_actual, 6),
        "maxLatticeVelocity": round(u_lat_max, 6),
        "dragN": round(fx_lat * force_scale, 12),
        "forceYN": round(fy_lat * force_scale, 12),
        "forceZN": round(fz_lat * force_scale, 12),
        "frontalAreaMm2": round(frontal_m2 * 1e6, 6),
        "dragCoefficient": None if drag_coefficient is None else round(drag_coefficient, 6),
        "liftCoefficient": None if lift_coefficient is None else round(lift_coefficient, 6),
        "note": "incompressible LBM; SI is derived from Re, dx and the fluid preset, not measured",
    }
    return {
        "engine": "native",
        "backend": "native",
        "source": source,
        "grid": [nx, ny, nz],
        "dxMm": float(dx_mm),
        "originMm": [float(v) for v in origin_mm],
        "boundsMm": bounds_mm,
        "snapshots": snapshots,
        "snapshotVmax": round(snap_vmax, 6),
        "frameStyle": frame_style,
        "fields": field_exports,
        "flowFeatures": flow_features,
        "reynolds": re,
        "latticeVelocity": u_in,
        "drive": drive,
        "deltaPPa": None if delta_p_pa is None else float(delta_p_pa),
        "les": use_les,
        "smagorinsky": float(smagorinsky) if use_les else None,
        "regularized": use_regularized,
        "interpolatedBoundary": use_ibb,
        "slipLateral": bool(slip_lateral),
        "openings": None if opening_codes is None else [_OPENING_NAMES[int(c)] for c in opening_codes],
        "openingFlux": opening_flux or None,
        "openingBalanceRelative": None if opening_balance_relative is None else round(opening_balance_relative, 6),
        "wallForce": {
            "lattice": [round(fx_lat, 9), round(fy_lat, 9), round(fz_lat, 9)],
            "balanceLattice": round(f_balance, 9),
            "balanceError": round(abs(fx_lat - f_balance) / max(abs(f_balance), 1e-12), 6),
            "dpLattice": round(dp_face_lat, 9),
            "areaLattice": round(area_lat, 6),
            "fluxIn": round(flux_in, 9),
            "fluxOut": round(flux_out, 9),
            "method": "momentum-exchange over bounce-back links; x-normal open faces excluded",
        },
        "frame": {
            "flowAxis": "custom" if rotation is not None else "x",
            "rotated": rotation is not None,
            "rotation": None if rotation is None else [[float(v) for v in row] for row in np.asarray(rotation)],
        },
        "rhoInlet": float(rho_in),
        "physical": physical,
        "tau": round(tau, 6),
        "steps": int(steps),
        "stable": bool(stable),
        "maxUx": float(np.abs(ux).max()),
        "inletUx": float(ux[1, ny // 2, mid_z]),
        "centerline": [round(v, 6) for v in profile],
        "sampleX": sample_x,
        "peakUx": float(peak),
        "mirrorError": float(mirror_err),
        "massError": float(abs(mass1 - mass0) / (abs(mass0) or 1.0)),
        "inletMass": round(inlet_mass, 6),
        "outletMass": round(outlet_mass, 6),
        "massBalanceResidual": round(mass_balance_residual, 9),
        "massBalanceRelative": round(mass_balance_relative, 6),
        "maxRSS_MB": round(max_rss_mb, 1),
        "msPerStep": round(wall / timed_steps * 1000.0, 3),
        "wallSeconds": round(wall, 2),
        "compileSeconds": round(compile_seconds, 2),
        "inlet": inlet,
        "outlet": outlet,
    }


def run_stl(
    stl_path,
    dx_mm=1.0,
    lattice_velocity=0.05,
    reynolds=100.0,
    steps=2000,
    *,
    pad=0.0,
    seal_outside=True,
    inlet="zouhe",
    fluid=None,
    length_mm=None,
    drive="velocity",
    delta_p_pa=None,
    flow_axis=None,
    openings=None,
    external=False,
    outlet=None,
    ibb=False,
    les=False,
    smagorinsky=0.16,
    regularized=False,
    snapshot_dir=None,
    snapshot_count=8,
    field_dir=None,
    tracers=False,
    tracer_count=8,
    progress=None,
):
    """Voxelize a solid STL and run the native LBM through its void.

    The STL is the SOLID (pipe wall/valve body); the void inside is fluid.  The
    mesh must be open along +x for the inlet/outlet faces to have fluid cells.
    """
    if external:
        # External box: freestream around the body.  The corners must stay fluid
        # and the lateral faces must not be no-slip walls.
        seal_outside = False
    if outlet is None:
        outlet = "nee" if external else "pressure"
    solid, origin, cells, stats, phi = voxelize_stl(
        stl_path, dx_mm=dx_mm, pad=pad, seal_outside=seal_outside, flow_dir=flow_axis
    )
    if not ibb:
        phi = None
    rotation = stats.get("rotation")
    rotation = None if rotation is None else np.asarray(rotation, dtype=np.float64)
    result = run_channel(
        grid_shape=cells,
        lattice_velocity=lattice_velocity,
        reynolds=reynolds,
        steps=steps,
        solid_mask=solid,
        dx_mm=dx_mm,
        origin_mm=origin,
        source="stl",
        snapshot_dir=snapshot_dir,
        snapshot_count=snapshot_count,
        field_dir=field_dir,
        tracers=tracers,
        tracer_count=tracer_count,
        progress=progress,
        inlet=inlet,
        fluid=fluid,
        length_mm=length_mm,
        drive=drive,
        delta_p_pa=delta_p_pa,
        rotation=rotation,
        phi=phi,
        openings=openings,
        slip_lateral=external,
        outlet=outlet,
        les=les,
        smagorinsky=smagorinsky,
        regularized=regularized,
    )
    result.update(stats)
    result["flowAxis"] = str(flow_axis or "x")
    result["solidFraction"] = round(stats["solidCells"] / max(1, stats["solidCells"] + stats["fluidCells"]), 4)
    return result


def _json_safe(value):
    """NaN/Inf -> None, recursively.

    Python's json.dumps writes bare `NaN`, which is not valid JSON and makes
    any JS consumer's JSON.parse throw — a diverged run then looks like a
    crashed tool instead of a diverged run.
    """
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {k: _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(v) for v in value]
    return value


def main(argv=None):
    parser = argparse.ArgumentParser(description="Native D3Q19 BGK LBM channel")
    parser.add_argument("--grid", nargs=3, type=int, default=[48, 24, 24])
    parser.add_argument("--u", type=float, default=0.05)
    parser.add_argument("--re", type=float, default=100.0)
    parser.add_argument("--steps", type=int, default=20000)
    parser.add_argument("--stl", default=None, help="solid STL to voxelize; flow through its void (+x)")
    parser.add_argument("--dx", type=float, default=1.0, help="STL voxel size in mm (with --stl)")
    parser.add_argument("--external", action="store_true", help="external flow: pad the box, free-slip lateral faces, report Cd/Cl")
    parser.add_argument("--pad", type=float, default=0.0, help="padding around the body, in voxels (with --external)")
    parser.add_argument("--outlet", choices=["pressure", "donothing", "nee"], default=None,
                        help="outlet BC; 'nee' = non-equilibrium extrapolation (G0-6a step 1)")
    parser.add_argument("--sample-x", type=int, default=None)
    parser.add_argument("--fluid", default="water", help="fluid preset: water | air")
    parser.add_argument("--rho", type=float, default=None, help="density kg/m3 (overrides the preset)")
    parser.add_argument("--nu", type=float, default=None, help="kinematic viscosity m2/s (overrides the preset)")
    parser.add_argument("--length-mm", type=float, default=None, help="characteristic length in mm (default: (ny-1) cells)")
    parser.add_argument("--drive", choices=["velocity", "delta_p"], default="velocity", help="velocity inlet or prescribed delta_p")
    parser.add_argument("--dp", type=float, default=None, help="pressure drop in Pa (with --drive delta_p)")
    parser.add_argument("--axis", default=None, help="flow direction in the part: x|-x|y|-y|z|-z (default +x)")
    parser.add_argument("--les", action="store_true", help="Smagorinsky sub-grid model (high Re)")
    parser.add_argument("--cs", type=float, default=0.16, help="Smagorinsky constant (with --les)")
    parser.add_argument("--regularized", action="store_true", help="regularized BGK (stable as tau->0.5)")
    parser.add_argument("--openings", default=None, help="comma-separated pressure outlets on box faces, e.g. +x,+z (default: +x only)")
    parser.add_argument("--ibb", action="store_true", help="interpolated bounce-back on curved walls (EXPERIMENTAL: shifts dP ~5%%, convergence not yet demonstrated)")
    parser.add_argument("--field-dir", default=None, help="write slice CSV / VTK here")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    fluid = resolve_fluid(args.fluid)
    if args.rho is not None:
        fluid["density"] = float(args.rho)
    if args.nu is not None:
        fluid["kinematicViscosity"] = float(args.nu)
    if args.stl:
        result = run_stl(args.stl, args.dx, args.u, args.re, args.steps, fluid=fluid, length_mm=args.length_mm,
                         drive=args.drive, delta_p_pa=args.dp, flow_axis=args.axis,
                         field_dir=args.field_dir, les=args.les, smagorinsky=args.cs,
                         regularized=args.regularized, ibb=args.ibb,
                         external=args.external, pad=args.pad, outlet=args.outlet,
                         openings=None if not args.openings else [v for v in args.openings.split(",") if v])
    else:
        result = run_channel(args.grid, args.u, args.re, args.steps, outlet=args.outlet or "pressure",
                             openings=None if not args.openings else [v for v in args.openings.split(",") if v],
                             sample_x=args.sample_x, fluid=fluid, length_mm=args.length_mm,
                             drive=args.drive, delta_p_pa=args.dp,
                             les=args.les, smagorinsky=args.cs, regularized=args.regularized)
    if args.json:
        print(json.dumps(_json_safe(result), ensure_ascii=False))
    else:
        print(f"native LBM {args.grid} Re={args.re} u={args.u} steps={args.steps}")
        print(f"stable={result['stable']} peak={result['peakUx']:.4f} "
              f"inlet={result['inletUx']:.4f} mirror={result['mirrorError']:.4f} "
              f"{result['msPerStep']:.3f} ms/step")
        p = result["physical"]
        print(f"physical: U={p['inletVelocityMmPerSec']:.6g} mm/s  Q={p['flowRateLPerMin']:.6g} L/min  "
              f"dP={p['pressureDropPa']:.6g} Pa  dt={p['timeStepSec']:.6g} s  D_h={p['hydraulicDiameterMm']} mm")
        print("centerline:", " ".join(f"{v:.4f}" for v in result["centerline"]))
    return 0 if result["stable"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
