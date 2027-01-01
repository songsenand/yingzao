# Engine boundaries: what they model, what they cannot answer

[中文](../../llm/engines.md) | English

Five engines, five scopes of trust. **Motion/physics do not report force or torque; fluid (MPM) reports no fluid–structure force; LBM reports only an end-state fluid drag `physical.dragN`, not drive torque, power or efficiency; stress reports reactions and section forces, but that is not a safety factor, drive torque or power. None replaces certification.** Axial spring/snap statics are not in these five engines; they live in `spring-behaviour` on `cad_assembly` (`action: "check"`) / `snap-fit` static contract checks. That is not dynamics, contact or fatigue.

## Playback: how motion is shown

Every simulation run writes `runs/<id>/trajectory.json` (fluid: `frames.json` + frame
binaries) into its run directory, and the viewport opened for rNNN reads exactly those files
(the navigator's **Simulation** section or the machine page's **Functional simulation**
selector both lead there): pause, scrub, event markers, chart. The reply carries `runId`
and `playback`; quote `playback` instead of describing the navigation.

**A "0 penetration" in a gear run is not evidence about the teeth.** With a `gear` joint the pair's contact is DISABLED (the ratio is prescribed), so the zero is by construction; `metrics.gearContactsDisabled` lists those pairs and the report carries a dedicated note. To show the teeth do not interfere, run the same parts WITHOUT the gear joint (contact mode), or use `cad_assembly` (`action: "validate"`). `solverIterations` (default 4) and `ccdSubsteps` (default 1) are available and echoed in `metrics.solver` — but for thin teeth with a 0.03mm backlash the knobs may not help, and the verdict must say so.

**A trajectory computed by an external script enters through `dsh-cad-import-run`** (`--trajectory`, optional `--stl-dir`): it writes through the same RunWriter, lock and index as the tools, and lands as `check` (the venue did not witness the computation). So when the tool cannot do the simulation, the correct move is **compute with a script and import it**, never edit the plugin source.

**An image is a snapshot; motion is playback.** Generating a GIF or a frame sequence
yourself invents a second channel that the panel cannot pause, annotate or line up with
the report. When the existing channel cannot express what you mean, say so and name
what is missing — do not build another one.

## Motion (`cad_simulate` action `motion`)

- **Kinematics + exact interference timeline**, no gravity. Answers “with this drive, will parts collide, is the stroke enough?”.
- **Rotates about the pivot, not the world origin.** Corpus parts are in world coordinates; sim bodies start at (0,0,0). The tool rebases geometry to the pivot (default: the first joint anchor naming it, otherwise the geometry centre), so a gear at z=265 does not swing on a 265 mm arm. `pivots` reports the actual pivot.
- **Measure joint anchors before stepping.** Every joint's anchor gap is measured before the first step; above 2 mm the run is refused with both anchor positions. `initialJointGaps` / `jointToleranceMm` are in the reply. A refusal means your anchors or placements disagree — **do not widen the tolerance**.
- **Joints between differently oriented parts need per-body axes.** `axis` means “both bodies use the same local vector” and is only correct when their frames are parallel; for rotated parts use `axisA` + `axisB`, or `axisWorld` (converted to each local frame). r001's 105 mm drift was “file frame treated as world + single axis”; after the fix the same STLs show 0 mm.
- **Interference coverage is part of the verdict.** Each run samples at least 24 poses, always including the final pose; `interferenceChecks` / `samplingSatisfied` / `maxSampleGapDeg` report coverage. **0 checks is not 0 collisions.** When travel is too small for 24 poses the result is `check`, not pass.
- **The default reply is trimmed (2026-12-01).** Above 8 rows, the facade keeps the first 8 `interferenceEvents` + `interferenceSummary` (unique pairs, first/last time, worst event) and caps the `gears` / `jointExemptions` / `initialJointGaps` / `geometrySuspects` detail lists; `includeEvents: true` returns every list, and `maxEvents` changes the cap (1–50); a shorter reply is returned unchanged. The full timeline is still in the run's `report.json`.
- **Revolute-jointed pairs are excluded by default** (a bearing is designed to overlap). Turn on `scanJointPairs: true` to put them in the timeline: overlap inside a declared `overlapEnvelope` + `fit` is listed as a fit and `jointFitsUnresolved` gates the run; overlap outside is interference. Every event carries `overlapBboxMm` (min/max XYZ), so a swept clash can be located without replaying the run.
- **`cycles` accepts fractions.** A lever at ±14° sweeps 0.078 of a turn; a whole turn turns it into a windmill and it collides with everything.
- **`drive` is kinematic: it prescribes a crank angle and resolves no contact force.** It answers "does the linkage collide / how far does it travel", never "can a motor carry this load" — that is `cad_simulate` (`action: "physics"`) with `motor`.
- **A crank is optional.** `drive` is optional: when every moving part is in `oscillators` (a guided part/valve with a prescribed trajectory), the time base is the oscillation period; the reply has `hasCrank: false`. Only “no drive and no oscillators” is refused — that means nothing moves.
- **Motion also supports `gear` joints.** `type: "gear"` + `ratio` + per-body `axisA`/`axisB`, no anchors needed. As in physics, the ratio is prescribed (the driven body's pose is projected each step) and transfers no torque; `metrics.gears` reports `turnsA` / `turnsB` / `measuredRatio` / `agrees`, and a run with a gear that never turned cannot pass. The collision scope differs: a physics gear pair is `contactsDisabled`, while a motion gear pair **stays in the interference timeline** to answer "do the teeth collide at this ratio".
- **A closed loop is a fact, not a verdict.** `closedLoop` / `loopJoints` come from union-find on the joint graph: a tree is false / []; the Roberval balance (5 parts, 6 joints) is true / 2 closing edges. A closed loop can pass — it just saves the reader from re-deriving connectivity.
- **Geometry sanity is a fact, not a verdict.** For each part, gap to the nearest part ÷ its own bbox diagonal > 5 → `outlier`; ≤ 24 triangles → `simple box`. Neither changes pass/fail, but when `geometrySuspects` is non-empty, “0 interferences” may prove nothing: fructose r013's two fake parts sat 500 mm away and the report still passed. The rule is returned in `geometrySuspectRule`.

## Physics (`cad_simulate` action `physics`)

- **Rigid bodies + gravity**; answers “will it topple, will it settle?”.
- **Use `tiltDeg`, do not hand-compute a gravity vector.** `tiltDeg: 5` tilts gravity 5° about `[0,1,0]`; pass `gravity` explicitly only when tiltDeg cannot express the direction.
- **“Will the slider slide under gravity?” is answered by `staticFriction`, not the solver.** Give a prismatic joint `staticFriction: μ`; the report adds a quasi-static hold analysis (μ·m·|g⊥| vs m·|g∥|) and labels it analytic. Without it the joint is a pure constraint, the slider always falls, and that says nothing about the design.
- **A prismatic joint only checks drift perpendicular to its axis**; sliding along it is the joint working, not drift.
- **Colliders split by convexity.** Convex parts use hull, concave parts (fork openings, tray cavities, multi-shell research bodies) use exact trimesh. A single hull fills a cavity: Roberval r002's tray/edge bars truly overlap 0 mm³ at t=0, but the hull overlapped 12,140 mm³ at each upper hinge and 3,937 mm³ at each lower hinge — the solver treated it as deep penetration and threw the pan out of the fork. `colliders` reports what each part actually used.
- **Joint endpoints do not collide by default.** A bearing is a designed overlap, not a modelling error; `contactsDisabled` lists the disabled pairs. Only when a hard stop really must collide on that pair pass `jointContacts: true`.
- **t=0 assembly gate.** A joint anchor gap > 2 mm is refused, listing every joint and both world coordinates (`initialJointGaps` / `jointToleranceMm`); do not widen the tolerance. Same rule as motion.
- **A closed loop is a fact, not a verdict.** `closedLoop` / `loopJoints` come from the joint graph; a closed loop can pass; the report just states connectivity.
- **Joints between differently oriented parts need per-body axes** (as in motion).
- **Toppling is measured relative to the authored pose, not world up.** A beam authored at 90° is not “fallen at t=0”; 30° marks an event, 60° sets `fellOver`.
- **If it is supposed to RUN, it needs a `motor`.** Without one the only motion input is `initialAngularVelocity` — an impulse, not a drive: in the reducer session the worm was given 30 rad/s, travelled 7.5°, spent the 0.056 mm backlash, hit the first tooth face and stopped; six keyframes showed one pose. That is not “it slips”, it is “nothing drove it”. Put `motor: { targetVelocityRadPerSec, maxTorqueNm }` on a revolute joint and it keeps driving; `metrics.motors` reports commanded vs measured (`measuredRadPerSec` / `turnedDeg` / `reachedTarget`), and a stall is also written to `notes`.
- **A gear ratio is a CONSTRAINT, not a contact result.** `joints: [{ type: 'gear', bodyA, bodyB, ratio, axisA, axisB }]` prescribes turns of B per turn of A (signed; external mesh = −z_A/z_B, a 12:1 worm = −1/12). It is exact and timestep-independent because it is prescribed, not solved — `metrics.gears` prints the ratio the run produced, and it equals the one you asked for. Two boundaries: it transfers no torque (a slipping mesh is out of scope), and the pair does not collide (hence it appears in `contactsDisabled`). "Do the teeth actually drive it" is a contact run WITHOUT the gear joint; "do they collide at this ratio" is the interference timeline of `cad_simulate` (`action: "motion"`).
- **Declare `friction` — the default 0.5 is a number nobody chose.** It is per part, and the value actually used is echoed in `metrics.frictions`. A single-start worm (lead 7.1°) at μ=0.5 has a 26.6° friction angle and is deep in self-locking (η≈19%); POM-on-POM μ≈0.15 is a different machine (η≈40%). Without a declared μ, "it stalls" is a claim about rapier's default, not about your design.
- **`timestepSec` is an input, and 1/60 is only safe for slow contact.** A surface moving v mm/s advances v·dt per step; when that is comparable to the clearance (0.03–0.15 mm backlash) the solver resolves teeth as interpenetration. Keep v·dt ≤ clearance/10 — a 20 rad/s shaft on a 4 mm pitch radius needs ~1/2000. Steps (and runtime) scale linearly; `stepsRun` says what you got.
- **`maxTorqueNm` is a hard cap, and the reason a stall can be a conclusion.** Units are N·m (internally ×1e6 into the mm/mN world); below the load the drive loses and `reachedTarget:false`. The marginal band is real: a 3 rad/s drive capped at 5e-4 N·m on a 5.3e-4 N·m pendulum reaches only 1.87 rad/s. A cap of 0, or none at all, is refused — an uncapped motor is not a model of anything.
- **A motor at target 0 is a brake, not a clamp.** It is a force-capped velocity servo and still creeps under a constant load; for “will it stay put?” use `staticFriction` / `cad_assembly` (`action: "check"`).
- **No force/torque output.** A motor is an INPUT, not a measurement: the report does not tell you the torque, power or efficiency that went through it.
- **The same geometry sanity check runs here.** Gap to nearest ÷ diagonal > 5 → `outlier`; ≤ 24 faces → `simple box`; non-empty `geometrySuspects` means “steady penetration 0” may only mean it fell in an empty field. Does not change pass/fail.

## Fluid (`cad_simulate` action `fluid`) — **DEPRECATED (G0-0, 2026-12-08)**

- **Frozen**: MPM has no place in internal flow (no free surface, noisy pressure, and its only real case r023 was unusable). Use `simulate_fluid_lbm` (action `lbm-fluid`) for every new question; this entry is kept callable for one minor and returns `metrics.deprecated` — do not present its numbers as the current fluid capability.
- **Fixed-boundary MPM**: fluid flows inside part boundaries; answers flow direction, dead zones and pressure-drop trends.
- **No fluid–structure coupling**: fluid does not push parts, and parts do not deform from fluid. Split into “rigid check + fluid check”, or state the limit.
- **Not industrial CFD**: do not use it as acceptance data.

## LBM (`cad_simulate` action `lbm` / `lbm-fluid`)

- **Two entries with different reach.** `simulate_lbm` (action `lbm`) is the **channel template**: box walls only, no STL, metrics JSON only. `simulate_fluid_lbm` (action `lbm-fluid`) is the **part entry**: voxelises the STL solid and runs inside its void, writing a run/playback/verdict card. "Flow around my part" means the latter — never fake it with the former.
- **Backends: `backend: "native"` (default, numba/CPU, no JAX/Warp/torch) or `"xlb"` (test-only, available only where the test env installed it); `"lettuce"` is an uninstalled separate plugin and returns `capability-missing`. **Do not install on your own** — hand the proposal and size to the user.**
- **Any flow direction.** `flowAxis: x|-x|y|-y|z|-z`. The geometry is rotated onto +x and every output (frames, bounds, feature centroids, slice CSV) is mapped back to part coordinates; the same pipe along x and along z gives bit-identical numbers, so do not doubt the solver because the axis changed.
- **Two drives.** Velocity inlet (default) or `deltaPPa` (given pressure difference, flow rate is the output). In Δp mode `reynolds` is only the velocity-scale anchor — the achieved value is `physical.reynoldsActual`; a large Δp pushes `physical.maxLatticeVelocity` toward 0.1, and beyond that you must rescale.
- **Multiple openings.** `openings: ["+x","+z"]` declares box faces as pressure outlets (tees, manifolds); the result carries per-face `openingFlux` and `openingBalanceRelative`. `-x` is the inlet and cannot be an opening. **Lateral inlets and holes on internal curved surfaces are not supported yet.**
- **Units are derived, not measured.** The `physical` block (U, Q, Δp, D_h, dt, dragN) is converted from Re, dx and the fluid preset; call it "derived", never "measured". The lattice field itself is still `lattice`.
- **Forces are end-state values.** `physical.dragN` uses the momentum-exchange method and reads the last frame only; oscillatory cases will be off. Use `les: true` above Re ~2000, but it adds eddy viscosity — **do not** use it to match a laminar profile.
- **What you may and may not claim.** May: does it flow, where the dead zones/recirculation are, the order of magnitude and trend of Δp and Q, which way a dimension change moves the answer. May not: absolute accuracy, certification, free surface/multiphase/cavitation, compressibility, transient moving boundaries, external flow (the open boundary is not solved yet).
- **`overallStatus: capability-missing` means "not installed / not wired / disabled by the fluid profile", not a failed run.** Read `metrics.requestedBackend / fluidProfile / kind / license / sizeMB / proposal / fallback`; do not install on your own and do not present a profile block as a physics failure — give the proposal and size to the user for approval.
- **`overallStatus: diverged` is divergence, not a partial answer.** Do not say "roughly fine".

## Stress (`cad_simulate` action `stress`)

- **Linear elastic, isotropic.** It does not know FDM layer direction — usually the first failure path — so a peak is not a safety factor.
- **Do not ask for “maximum element stress”**: there is no such field. At curvature/notch boundaries it grows without bound under refinement (measured 1.002 → 1.184; fill-ratio weighting did not fix it).
- **Quote the value at `criticalDistanceMm`** (a declared distance inward from the surface; the actual distance is returned as `effectiveSampleDistanceMm`), i.e. `stats.peakAtDeclaredDistanceMPa`. `surfaceExtrapolatedMPa` is a higher estimate and may be quoted only when both its own fit check and the cross-resolution check (`extrapolationCrossResolutionPct`) pass — good R² is not enough: on a fillet R² 0.90 still differed 17% between two meshes. `runConvergence: false` makes every region untrustworthy: the stability check is part of the peak claim.
- **Declare the load case first** (supports + loads; `includeSelfWeight` defaults true, `loads` may be omitted; `supports:[{ground:true}]` holds the lowest z face — a held face, not friction/unilateral contact). `loadCase` reports `gravity` / `service` / `combined`; `selfWeight.totalWeightN` is ρVg, not stress. An unsupported load is a rigid-body mode and is refused, not papered over. Quotable integrals: reactions, section `axialForceN` / `shearN` / `momentNmm`, `areaMm2`, `secondMomentMm4`, and `checks.equilibriumErrorPct` / `energyBalancePct` (machine precision, independent of whether the answer is right).
- **`trustworthy` / `whyUntrustworthy` decide whether a number may be quoted.** Do not quote positions or values from an untrustworthy region; refine `dxMm`. Features thinner than a voxel are smeared thicker and read stiffer/safer; then the verdict is `check`, zero trustworthy regions, `meshIndependence: drifting` — refine, or quote integrals only.
- **`excludeFromReport` removes support/load patches** (a clamp is not a knife edge); `method.excludedCells` reports excluded cells. Cut the section away from supports: cutting through a support swallows the reaction and computes the wrong moment (measured 22.1 vs 62.8 N·mm); at mid-span, `M = F·L` is correct.
- **Delivery looks at `delivery`, not `verdict`.** A missing number is not a pass; geometry-suspect points in `attention` are **probes** (where to look), not delivery evidence.
- **Never silent**: when no region can be certified, still return the `geometry-suspects` layer (concave corners from the geometry scan), labelled geometry, not stress.

## Gravity hot-spot scan (`cad_simulate` action `hotspots`, 2026-11-25)

Run six linear-elastic solves in the ±axis 1g directions on a saved version, then cluster the peaks that recur. **This is detection, not a verdict**: the reply has no verdict/delivery field — “where to look” is not “is it strong enough”.

- 1g is enough: the field is linear in the load, so a hot spot's **location** does not move with magnitude; high g only scales the number.
- Default `dxMm` is coarse (thinnest bbox span / 8, clamped to 0.8–2.0 mm); thin features (a 0.8 mm hub ring, a D-flat edge) need an explicit finer `dxMm`.
- It does not model contact/Hertz, preload, fatigue/creep or layer-direction failure; gravity is a **body force**, so a pure torque path needs an explicit service load + `stress`.
- Use it to pick coordinates, then run `cad_simulate` action `stress` with a declared case before judging.

## What none of them can answer

- Drive/output torque, power, lifetime (stress gives reactions and section forces, not a safety factor);
- fluid–structure coupling, aerodynamics, flexible bodies;
- certified accuracy, safety factors;
- “which process/material is better” (a business decision, not a geometric fact).
