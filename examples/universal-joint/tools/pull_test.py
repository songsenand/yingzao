"""万向节"会不会散掉"的接触物理筛查（rapier3d，毫米-千克-秒）。

为什么不用 simulate_physics 的 joint：joint 是**约束**，只要声明了转动副，
十字轴在数学上就被拴住，"拉不开"是构造出来的，不是几何的结论。这里把零件都当
**自由刚体 + 精确三角网碰撞体**，只靠接触，才能回答"结合力够不够"。

单位：mm、kg、s。力的单位是 kg·mm/s²，1 N = 1000。PLA 密度 1.24e-6 kg/mm³。

三套几何：
  old     v005/v006/v007   十字轴带一体销 + C 形卡口（单向闸门）—— 会被拉散
  loose   v008/v009/v014 + 4×v012  闭合耳孔 + 独立销（**未压配**，销在盲孔里能摆）—— 会滑
  press   v008/v009/v015   销已压配进十字轴（等效合并体）—— 锁定
用法（在项目目录 examples/universal-joint 下）：
  cad_python({ action: "run", args: { script: "tools/pull_test.py" } })
"""
import numpy as np
import rapier3d as R

ROOT = "cad-data/versions"
DENS = 1.24e-6
MU = 0.4
G = (0.0, 0.0, -9810.0)
DT = 1 / 20000.0

# name -> (version, rotate degrees [rx,ry,rz])
SINGLE = {
    "old": {"yoke_left": ("v005", None), "yoke_right": ("v006", None), "cross": ("v007", None)},
    "loose": {
        "yoke_left": ("v008", None), "yoke_right": ("v009", None), "cross": ("v014", None),
        "pin_py": ("v012", None), "pin_ny": ("v012", (180, 0, 0)),
        "pin_pz": ("v012", (90, 0, 0)), "pin_nz": ("v012", (-90, 0, 0)),
    },
    "press": {"yoke_left": ("v008", None), "yoke_right": ("v009", None), "body": ("v015", None)},
}
MODES = {
    "old": {"yoke_left": "fixed", "yoke_right": "dynamic", "cross": "dynamic"},
    "loose": {"yoke_left": "fixed", "yoke_right": "dynamic", "cross": "dynamic",
              "pin_py": "dynamic", "pin_ny": "dynamic", "pin_pz": "dynamic", "pin_nz": "dynamic"},
    "press": {"yoke_left": "fixed", "yoke_right": "dynamic", "body": "dynamic"},
}


def load_stl(vid):
    data = open(f"{ROOT}/{vid}/model.stl", "rb").read()
    n = int.from_bytes(data[80:84], "little")
    dtype = np.dtype([("n", "<3f4"), ("v", "<9f4"), ("a", "<u2")])
    tri = np.frombuffer(data, dtype=dtype, count=n, offset=84)
    verts = tri["v"].reshape(-1, 3).astype(np.float64)
    uniq, inv = np.unique(np.round(verts, 4), axis=0, return_inverse=True)
    return uniq.astype(np.float32), np.asarray(inv, dtype=np.uint32).reshape(-1, 3)


def rot(deg):
    if not deg:
        return np.eye(3)
    rx, ry, rz = np.radians(deg)
    Rx = np.array([[1, 0, 0], [0, np.cos(rx), -np.sin(rx)], [0, np.sin(rx), np.cos(rx)]])
    Ry = np.array([[np.cos(ry), 0, np.sin(ry)], [0, 1, 0], [-np.sin(ry), 0, np.cos(ry)]])
    Rz = np.array([[np.cos(rz), -np.sin(rz), 0], [np.sin(rz), np.cos(rz), 0], [0, 0, 1]])
    return Rz @ Ry @ Rx  # 与装配清单的 R = Rz·Ry·Rx 一致


CACHE = {}


def mesh(design):
    if design not in CACHE:
        CACHE[design] = {k: load_stl(v[0]) for k, v in SINGLE[design].items()}
    return CACHE[design]


def pull(design, force_n, dur=0.2, axis="x", label=""):
    world = R.PhysicsWorld(G)
    world.integration_parameters.dt = DT
    bodies = {}
    for key, (verts, faces) in mesh(design).items():
        mode = MODES[design][key]
        if mode == "fixed":
            h = world.add_body(R.RigidBody.fixed())
        else:
            h = world.add_body(R.RigidBody.dynamic().can_sleep(False).ccd_enabled(True))
        r = SINGLE[design][key][1]
        if r:
            verts = (verts.astype(np.float64) @ rot(r).T).astype(np.float32)
        world.add_collider(R.Collider.trimesh(verts, faces).density(DENS).friction(MU), h)
        bodies[key] = h
    target = "yoke_right"
    p0 = None
    vec = {"x": (1, 0, 0), "y": (0, 1, 0), "z": (0, 0, 1)}[axis]
    for step in range(int(dur / DT)):
        body = world.rigid_bodies[bodies[target]]
        body.reset_forces()
        body.add_force(tuple(force_n * c * 1000.0 for c in vec), True)
        world.step()
        if step == 0:
            p0 = np.array(list(world.rigid_bodies[bodies[target]].translation))
    pn = np.array(list(world.rigid_bodies[bodies[target]].translation))
    d = pn - p0
    print(f"  {label:30s} F={force_n:4.2f}N {dur}s: |Δ右叉| = {float(np.linalg.norm(d)):8.2f} mm")
    return float(np.linalg.norm(d))


print("质量：左/右叉各 11.8 g、十字轴 2.5 g、销 0.21 g ×4（PLA 1.24 g/cm³）")
print()
print("[1] 0.2 N（20 gf）沿 +X 拉 0.2 s（左叉固定、重力在场）——拉轴头就是拉开万向节的受力方式")
pull("old", 0.20, label="old  v005/v006/v007")
pull("loose", 0.20, label="loose v008/v009/v014 + 销")
pull("press", 0.20, label="press v008/v009/v015")
print()
print("[2] 逐级加载，看什么时候开始跑掉（0.2 s）")
for f in (0.05, 0.2, 0.5, 2.0):
    pull("old", f, label=f"old   +X")
    pull("press", f, label=f"press +X")
    print()
print("[3] press 版：其它方向（0.5 N，0.2 s）")
for ax in ("y", "z"):
    pull("press", 0.5, axis=ax, label=f"press +{ax.upper()}")
