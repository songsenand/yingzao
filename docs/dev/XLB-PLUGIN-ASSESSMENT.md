# XLB 独立插件：工作量与能力边界评估

**日期：** 2026-12-08
**状态：** 冻结期历史参考（2026-12-08 流体推进暂停）；v1 范围未拍板，本文不是当前执行计划。
**要回答的三个问题：**
1. XLB 接入单独插件需要哪些工作量？
2. 接入后可以对它抱哪些期望？
3. 复杂管道、旋转离心、船舶、飞机，能力边界大致到定性还是半定量？

**结论先行：** 要评估的是 **XLB 0.3.2**（2026-11-10），不是默认锁里的 0.3.1。先纠正一个被项目文档带偏的事实：**0.3.1 源码里已经有 IBM 和 Smagorinsky LES**，只是当前 adapter 只实现了通道模板；0.3.2 的真正增量是 **Hybrid BC（运动壁面/曲线壁）、mesh masker 家族、Neon 多分辨率/多 GPU**。但它仍然是**单相、不可压、低 Mach 的 LBM**：复杂管道/阀、低速外流能做到“定性 + 趋势”，同族标定后可争取“半定量”；旋转离心只有 frozen rotor/MRF 可尝试；**水下螺旋桨不是船舶自由液面**，它是单相旋转，XLB 的 moving IBM 可以做推力/扭矩量级，但属 v2、且没有空化；船体自由液面和跨音速飞机不在 XLB。**一次接入不可能同时覆盖这四个场景。**

---

## 1. 先纠正前提：0.3.1 和 0.3.2 不是一回事

| | 0.3.1（当前锁） | 0.3.2（2026-11-10） |
|---|---|---|
| IBM（浸没边界） | **有**（`IBMStepper`，Warp only；项目 adapter 只用了通道） | 有，配套 mesh masker/mesher |
| 运动壁面 / 曲线壁 | 弱：halfway BB 没有 moving-wall，无 Hybrid | **Hybrid BC**（moving wall + mesh distance + IBB/regularized） |
| 湍流模型 | **有** Smagorinsky LES BGK | 有 |
| 几何前处理 | indices/mesh masker，方法少 | AABB/ray/winding/close + 多分辨率 masker |
| 网格加密 | 无 | **Neon 多分辨率**（Linux x86_64/ARM，源码安装，非 PyPI） |
| Warp 版本 | 钉 1.12.1 + shim | `warp-lang>=1.19,<1.20` |
| 体积（估算） | 746 MB | 约 0.8 GB（不含 CUDA 驱动；带 VTK 再 +0.4–0.6 GB） |

**含义：** 0.3.1 并不是“没有 IBM/LES”；项目文档里“XLB 没有 IBM”指的是**当前 adapter 只实现了通道模板**，不是库能力。0.3.2 的真正增量是 Hybrid BC、mesh masker 家族、Neon 多分辨率/多 GPU。升级仍值得（运动壁面、曲线壁精度、几何前处理、加密），但复杂管道的门槛在 **adapter + 验证**，不在版本；不做旋转/加密的话，0.3.1 也能支撑 v1 的 IBM 内流。

---

## 2. XLB 0.3.2 能力盘点（源码核实，不是宣传页）

| 能力 | 现状 | 对插件的含义 |
|---|---|---|
| 碰撞模型 | BGK、KBC、Smagorinsky LES BGK | 高 Re 内流可用 KBC/LES；不是 RANS |
| 格点 | D2Q9 / D3Q19 / D3Q27 | 3D 内流/外流够用 |
| 边界条件 | Equilibrium、Full/Halfway bounce-back、DoNothing、ZouHe、Regularized、ExtrapolationOutflow、**Hybrid** | 速度入口/压力出口/壁面/远场可拼；无质量流量控制器 |
| 几何 | mesh masker（AABB/ray/winding/close）、STL voxelizer、**IBM** | 任意 STL 可进；IBM 适合曲面/运动物体 |
| IBM | `IBMStepper`（Warp only；JAX 抛 NotImplementedError） | 需要 NVIDIA GPU；`ibm_helper` 的 Voronoi 预处理硬编码 CUDA |
| 运动壁面 | Hybrid BC 支持 `prescribed_value`/`profile`；halfway BB 也有 moving-wall 项 | 旋转圆筒/壁面可做；旋转叶轮不等于“转个壁面” |
| 体积力 | 常向量 `force_vector`（exact difference） | 可做压力梯度驱动；**没有**旋转参考系的 Coriolis/离心源项 |
| 网格加密 | Neon 多分辨率；Linux x86_64/ARM；`neon_gpu` 不在 PyPI | Windows/macOS 没有；插件若承诺跨平台，只能单分辨率 |
| 输出 | VTK/HDF5/XDMF/slice；依赖 pyvista/vtk（可 stub，但 `xlb.utils` 会 eager import） | 场导出可复用项目现有链路，或自己写 Warp→VTK |
| 力/力矩 | IBM 的 Lagrangian 力在 stepper 内部；**没有**现成的力系数报告 | 力系数/力矩要自己求和、自己定符号与参考量 |
| 没有的物理 | 自由液面、多相、空化、传热、可压缩/跨音速、RANS、壁面函数、MRF/滑移网格、共轭传热 | 这些不是“调参”，是换求解器 |

**一句话：** 0.3.2 让 XLB 从“通道模板”变成了“能做复杂几何单相内流/外流的 LBM 库”，但没有把它变成 RANS 求解器，也没有补上自由液面。

---

## 3. 与 native 的分工

| | native（默认） | XLB 插件 |
|---|---|---|
| 硬件 | CPU（numba） | NVIDIA GPU（Warp）；CPU 仅冒烟 |
| 几何 | STL 体素 + 直管/直方管 | STL mask + IBM/IBB，任意内流/外流 |
| 物理 | D3Q19 BGK，单相不可压 | BGK/KBC/Smagorinsky LES，单相不可压 |
| Re | 低–中 | 中–高（KBC/LES），但受分辨率限制 |
| 规模 | 10^5–10^6 格子 | 10^6–10^7 格子（8–24 GB GPU 舒适区） |
| 时间 | 秒–分钟 | 分钟–小时（10^6–10^7 格子、10^4 步量级） |
| 用途 | 设计循环里的默认快速筛查 | 复杂几何/大网格/较高 Re 的“第二意见” |
| 结论 | 定性 + 大致趋势 | 定性 + 趋势；半定量需同族标定 |

**不要把 XLB 当成 native 的“更准版本”**：它是“更大、更复杂、更高 Re”的版本；物理边界并没有变宽。

---

## 4. 场景能力矩阵

> “半定量”定义：同族几何/Re 范围内，用 1–2 个 golden 标定后，关键量（Δp、Q、升阻力）落在 **±20–30%**；不标定只承诺方向与排序。

| 场景 | 能做到（阶段） | 期望等级 | 关键缺口 |
|---|---|---|---|
| 复杂管道/弯头/阀/歧管 | v1：STL mask/IBM，Δp–Q，流线/死区/回流 | 定性 ✅ / 趋势 ✅ / 半定量 ⚠️ | 薄壁与小间隙的分辨率；出口 BC 稳定性；网格收敛 |
| 离心泵/风机/搅拌 | v2：只有 **frozen rotor / MRF** 可尝试 | 定性 ⚠️ / 半定量 ❌ | 无 MRF/滑移网格/AMI；需自研旋转源项或 moving IBM |
| 水下螺旋桨（单相、非空化） | v2：moving IBM 旋转叶片 + 推力/扭矩积分；先做 1–2 个直径 | 定性 ✅ / 量级 ⚠️ / 半定量 ⚠️（标定后） | 无 MRF/滑移网格；无空化；网格/GPU 成本高 |
| 船舶自由液面/兴波 | ❌ | ❌ | 自由液面在 XLB wishlist；需另找 free-surface solver |
| 飞机（低速 UAV） | 外流场、升阻力趋势 | 定性 ✅ / 半定量 ⚠️ | 高 Re 壁面分辨、LES 壁模、验证数据 |
| 飞机（跨音速） | ❌ | ❌ | 低 Mach 不可压 LBM |
| 高 Re 内流（阀/泵） | KBC/LES + 足够分辨率 | 定性 ✅ / 趋势 ⚠️ | 亚格子/壁面模型；网格量 |

**直接回答用户的四个场景：**
- **复杂管道**：可以接，v1 的主力场景。
- **旋转离心**：只能做到 frozen rotor 的定性趋势；半定量要自研旋转源项 + 标定，风险高。
- **船舶**：要分成两件事——**船体自由液面/兴波**不在 XLB；**水下螺旋桨的单相推力**在 XLB 的能力范围内，但属于 v2 的 moving IBM，不是 v1。
- **飞机**：低速外流可以定性；跨音速/高 Re 半定量不在 XLB。

### 4.1 水下螺旋桨：能做到什么程度

**物理上可行：** 深潜螺旋桨不需要自由液面，单相水 + 远场 + 旋转叶片即可。XLB 的 IBM 接受每步的 Lagrangian 顶点和固体速度，理论上可以按 `U = ω × r` 驱动旋转；推力/扭矩用 `s_lagr_forces` 求和（轴向分量/力矩），但**没有现成报告，需要自己写**。

**限制：**
- **没有 MRF/滑移网格/AMI**：只能在惯性系里做瞬态 moving IBM；转子-静子、导管、船体干扰都要完整网格。
- **没有空化模型**：只能算非空化工况；一旦桨叶空化，推力会下降，XLB 给不出。
- **分辨率是硬约束**：叶片厚度通常只有弦长的几个百分点；要让 IBM 稳定表达压力跳，叶片厚度/弦长至少要有若干格。按 `D_lattice = 50–100`、域 `6–10D` 估，10^7–10^9 格子；24 GB GPU 只能做 10^7–10^8 的低分辨率，80 GB 或多卡（Neon，Linux）才舒服。
- **时间**：需要转若干圈到周期稳定；按叶尖 Mach 0.05–0.1 估，每圈上千到数千步，10^4–10^5 步量级，分钟到小时。
- **精度**：趋势/量级可做；绝对推力要同族 open-water 数据标定（±20–30%），不能承诺“算出来就是真值”。

**“多大尺寸最合适”属于产品侧，不是本插件的交付：**
- 定转速、定进流时，`T = K_T ρ n² D⁴`、`Q = K_Q ρ n² D⁵`；直径越大推力和扭矩都涨，最优取决于约束（电机功率/扭矩、最大直径、效率、空化余量、导管/船体间隙）。
- 先明确目标函数（定功率最大推力？定推力最小功率？最高效率？）和约束；这是产品选型问题，插件不发明代价函数、不做排序/推荐。
- 若产品侧需要选型，**BEM/叶素-动量 + 缩放律**是更便宜的工具：10–20 人日扫直径/转速；XLB 只验证 1–2 个候选点。
- 插件只回答“能不能推、量级、方向、趋势”，**不输出“最优直径”**。

**建议的顺序：** 产品侧 BEM 先做选型 → 插件 XLB 验证 2–3 个候选（含安装干扰）→ 需要空化/自由液面时换 solver。**BEM 不进插件。**

---

## 5. 工作量分解（人日，单人）

### 5.1 v1 MVP：内流管道/阀 + 低速外流，单分辨率，GPU

| 工作包 | 内容 | 人日 |
|---|---|---:|
| P0 插件壳 | 独立包/manifest/版本/安装同意/registry/卸载；复用 F5 schema | 3–5 |
| P1 0.3.2 升级 | xlb 0.3.2 + warp 1.19/1.20 + jax 0.8.2；锁闭包裁剪；旧 shim 退休；平台矩阵（IBM/LES 0.3.1 已有，升级主要为 Hybrid/masker/Neon） | 3–5 |
| P2 几何/域/单位 | STL 读入、watertight 检查、bbox、mask/IBM 选择、进出口位置、dx/分辨率、SI↔lattice | 5–7 |
| P3 BC/碰撞/时间循环 | 速度入口、压力出口、壁面/远场、moving wall、BGK/KBC/LES、Ma/τ/Re 稳定性检查、稳态判据 | 6–8 |
| P4 报告/力/场导出 | Δp/Q、IBM 力求和、力系数/力矩、VTK/CSV、进度/取消 | 4–6 |
| P5 验证 | 通道 vs native（0.980/0.980）、管流摩擦、90° 弯、孔板/阀、球绕流、网格收敛、CPU/GPU 一致性 | 6–8 |
| P6 文档/工具面 | skill、tool description、错误文案、capability 声明 | 2–3 |
| **合计** | | **29–42（按 30–40 报）** |

> 现有 F7 的 **10–15 人日**是“XLB test-only 插件 + 通道/STL/压力 BC”的口径，不是“完整 3D 插件 + 验证”的口径；本评估把它拆开后，v1 更接近 **6–8 周**。

### 5.2 v1.1：IBM/曲面壁/外流翼型 + LES

| 工作包 | 人日 |
|---|---:|
| IBM 适配（STL 预处理、Lagrangian 力、曲面壁、运动壁面） | 8–12 |
| 外流远场/攻角/力系数 + 翼型/球验证 | 4–6 |
| LES/稳定性/BC 调参 | 3–5 |
| **合计** | **15–23** |

### 5.3 v2：旋转机械

| 工作包 | 人日 | 风险 |
|---|---:|---|
| MRF/frozen rotor：旋转参考系源项（Coriolis + 离心）或旋转壁面/IBM | 10–15 | 中 |
| 瞬态 moving IBM 转子/螺旋桨（叶片运动、转子-静子接口、力矩） | 20–40 | 高 |
| 螺旋桨推力/扭矩 + open-water 曲线标定 | 5–10 | 中 |
| 与泵/风机试验曲线对比、标定 | 5–10 | 中 |

### 5.4 水下螺旋桨（v2，moving IBM）

- 全三维 moving IBM + 推力/扭矩 + open-water 验证：**25–50 人日**；风险高，主要卡在叶片厚度分辨率、空化缺失和验证数据。
  注意 `TODO.md` G1-1 的 15–25 人日是“旋转区域 + 参考系 + 界面”的口径；螺旋桨 moving IBM 更贵，因为要转叶片、积分推力/扭矩并做 open-water 标定。
- 产品侧快路径（handoff，**不进插件**）：**BEM/叶素-动量 + 缩放律** 做直径/转速选型，**10–20 人日**；XLB 只验证 2–3 个候选点。
- 如果“最合适”是定功率/定推力/最高效率等明确目标，先做 BEM 扫描更划算；不要用 CFD 扫十几个直径。

### 5.5 船舶自由液面

**不在 XLB 内。** 最小可行路径是另立 free-surface solver（OpenFOAM interFoam 离线，或取得商业许可后的 FluidX3D），**2–6 人月**量级；不应塞进 XLB 插件的 v1/v2。
**注意：FluidX3D 不是 MIT**——其 `LICENSE.md` 只允许 public research、education、personal use，**commercial use 不允许**，军事用途不允许；商用插件不能把它当依赖。

---

## 6. 对接入后的期望（三层）

### 可承诺（v1）
- 任意 watertight STL 的单相不可压内流/外流，GPU 加速。
- Δp、Q、流线、死区、回流、射流等定性/趋势量。
- 复杂管道/弯头/阀/歧管的排序与方向；同族标定后的半定量。
- 与 native 的 cross-engine 对照（通道已 0.980/0.980，RMS 0.08%）。

### 可尝试（v1.1/v2）
- IBM 曲面壁、球/翼型阻力、低速外流升阻力趋势。
- frozen rotor 的离心泵/风机定性扬程-流量趋势。
- **水下螺旋桨（单相、非空化）**：推力/扭矩量级、直径趋势；需 v2 moving IBM + open-water 标定。
- 高 Re 内流的 KBC/LES 定性。

### 不要承诺
- 船体自由液面/兴波/阻力（XLB 没有）。
- 空化状态下的螺旋桨推力/效率（XLB 没有空化模型）。
- 跨音速/可压缩/多相/传热（XLB 没有）。
- 无标定的“半定量”绝对值。
- 旋转叶轮/螺旋桨的瞬态半定量（需要 moving IBM + 转子-静子接口 + 试验标定，属 v2 高风险项）。
- 和 OpenFOAM RANS 同级的绝对精度。

---

## 7. 建议的 v1 范围

**做：**
- 单相不可压内流：管道、弯头、歧管、阀、孔板。
- 低速外流：球、方柱、翼型（Re 10^4–10^5）。
- 单分辨率、Warp GPU；CPU 只做冒烟。
- 统一报告：Δp、Q、力系数、流线/切片、收敛/稳定性标记。

**不做：**
- v1 不做旋转机械（含螺旋桨）；螺旋桨/泵/风机放 v2（moving IBM / frozen rotor）。
- 船体自由液面、跨音速、多相、传热；自由液面另立 G2。
- 自动网格加密（Neon 仅 Linux，先不承诺跨平台）。
- 力的绝对精度（先做趋势，标定后再谈）。

**验收判据：**
- 通道 vs native：peak/1.5U 与 centerline RMS 不劣于现有 0.980/0.980、0.08%。
- 管流摩擦系数 vs Moody：趋势与量级。
- 90° 弯/孔板/阀：Δp 随开度/流量单调，排序与 OpenFOAM golden 一致。
- 球绕流：Cd–Re 趋势与 Schiller–Naumann 一致。
- NACA0012：低 Re 升阻趋势与公开数据一致（不承诺绝对值）。
- 确定性：同输入两次运行逐位一致（或 GPU 非确定性有界）。
- 进度/取消：复用 N15 job 通道，长跑可取消、无孤儿进程。

---

## 8. 风险与未验证项

1. **未在本机跑 0.3.2**：本评估基于 PyPI 元数据 + wheel 源码解包；warp 1.19/1.20、jax 0.8.2、Python 3.13 的组合需实测。
2. **IBM 的 GPU 硬约束**：`ibm_helper.calculate_voronoi_areas` 硬编码 `device="cuda"`；没有 NVIDIA GPU 就不能用 IBM。
3. **Neon 多分辨率仅 Linux**：`neon_gpu` 不在 PyPI，需要源码安装 + 自定义 Warp fork；Windows/macOS 用户没有。
4. **`xlb.utils` 仍 eager import pyvista**：0.3.2 的 `xlb/__init__.py` 仍 `import xlb.utils`；旧的 stub 是否仍成立、以及 `from xlb.utils.utils import ...` 是否会触发 `__init__`，需实测。
5. **薄壁/小间隙**：体素化会丢小于 1–2 格的壁厚；IBM 对薄壁也有 marker 分辨率问题。需要前置几何检查与明确报错。
6. **没有 GPU CI**：验收要有 GPU runner 或 opt-in 环境；默认 CI 只能跑 CPU 冒烟。
7. **0.3.2 的元数据把 `ruff` 当运行时依赖**：锁裁剪要显式处理，不能照单全收。
8. **“半定量”没有标定数据**：泵/阀/翼型的 golden 需要 OpenFOAM 离线或公开实验；没有 golden 就只能承诺趋势。

---

## 9. 依据

- XLB 0.3.2 PyPI 元数据与 wheel：`xlb-0.3.2-py3-none-any.whl`（2026-11-10），`requires_dist` 含 `warp-lang>=1.19,<1.20`、`jax>=0.8.2`、`nvtx`、`pyvista`、`trimesh`、`numpy-stl`、`ruff`；`neon_gpu` 为直接 URL，不在 PyPI。
- 0.3.1 wheel 解包同样含 `xlb/operator/stepper/ibm_stepper.py` 与 `xlb/operator/collision/smagorinsky_les_bgk.py`；0.3.2 才新增 `bc_hybrid.py`、`boundary_masker/{aabb,ray,winding,aabb_close}.py`、`grid/{multires_grid,neon_grid}.py`、`helper/simulation_manager.py`、`utils/mesher.py`。
- 源码核实（wheel 解包）：
  - `xlb/operator/stepper/ibm_stepper.py`：IBM 只有 Warp 实现，JAX 抛 `NotImplementedError`。
  - `xlb/helper/ibm_helper.py`：`calculate_voronoi_areas` 使用 `device="cuda"`；`prepare_immersed_boundary` 做 STL 细分与 Voronoi 面积。
  - `xlb/operator/boundary_condition/bc_hybrid.py`：moving wall、`use_mesh_distance`、三种壁面策略；仅 Warp/Neon。
  - `xlb/operator/collision/smagorinsky_les_bgk.py`：Smagorinsky LES。
  - `xlb/operator/collision/forced_collision.py`：只有常向量体积力。
  - `xlb/utils/utils.py`：`import pyvista`、`matplotlib`；`xlb/__init__.py` eager `import xlb.utils`。
  - `xlb/grid/multires_grid.py`、`xlb/helper/simulation_manager.py`：Neon 多分辨率/多 GPU 路径。
- 项目内：`docs/dev/FLUID-BACKENDS.md`、`docs/DECISION-LOG.md` 2026-12-07 流体转向、`dsh-cad-harness/python/cad_worker/lbm_xlb.py`、`scripts/accept-lbm-cross.mjs`。
