# 流体后端与可视化工作报告（2026-12-07）

> **2026-12-08 冻结（用户定）**：流体推进暂停，等方案想清楚再开。本文记录到冻结为止的
> 完成项、缺口与证据；**不要把它读成“继续做下去就行”**——外流开放边界是设计问题，
> 四种出口与 NEE 入口全部失败，机理已写在
> [FLUID-OPEN-BOUNDARY-DESIGN.md](FLUID-OPEN-BOUNDARY-DESIGN.md)。一份看完的**冻结总结**见
> [FLUID-SUMMARY-2026-12-09.md](FLUID-SUMMARY-2026-12-09.md)。

**范围：** 从“XLB channel + MPM”推进到 **native 默认、XLB test-only、capability profile、solver manifest、project-scoped LBM 回放与裁决卡**。
**结论：** 功能筛查链路已打通，native 通道/直管与 XLB 的 cross-engine 已对齐；**阀/泵几何、物理精度、真正的独立 solver 插件仍未完成**。V1 回放/裁决、V2 切片/场导出/高级面板、V3 流线/死区/射流、N15 LBM 进度/取消已落。
**入口：** 设计见 [FLUID-BACKENDS.md](FLUID-BACKENDS.md)；决策见 [DECISION-LOG.md](../DECISION-LOG.md) 2026-12-06/07；本报告是完成/缺口的汇总。

---

## 1. 起点与目标

起点有两条流体车道：

- `simulate_fluid` = MPM，任意几何，但固定边界、弱可压、无压力出口；适合自由液面/定性，不适合 Δp/Cv。
- `simulate_lbm` = XLB Stage-A channel，只有矩形通道，**没有 STL/嵌入固体/压力出口**；泵/阀接不上。

用户要求：默认安装轻；功能筛查（“大概率能用”）；复杂流体再装；**安装必须用户同意**；初级用户要“裁决仪式感”，高级用户能看数据。
据此确定：

1. **native + numba** 为默认；XLB/lettuce 是独立 DSH solver 插件，不进默认锁。
2. **B 双入口**：`simulate_lbm`（global 快速，只返回指标）与 `simulate_fluid_lbm`（project，run + 回放 + 裁决卡）。
3. 质量守恒用**进出口通量平衡**，不再把 start/end 的 `massError` 当守恒。
4. 缺 backend 返回 `capability-missing`，不静默 fallback、不自行安装。

---

## 2. 已完成

### 2.1 native LBM 内核（F3/F4）

- D3Q19 BGK，numba，float64；Zou-He 速度入口（默认）、压力出口 / DoNothing 可选。
- STL 体素化：x 射线 + 中截面 flood-fill 封外部，支持直圆管/直方管；`run_stl()` + CLI。
- 指标：峰值、centerline、镜像误差、域内质量变化、**进出口通量平衡**、ms/step、RSS、JIT 编译时间。
- worker op `lbm_native_channel`；`simulate_lbm` 的 `backend: "native"`；默认已切 native。
- `accept-lbm-native`：**26/26 PASS**。

关键数字：

| 项 | 结果 |
|---|---|
| 通道 32×16×16 / 8k 步 | peak/1.5U **1.033**；通量平衡 **0.38%**；1.7–2.2 ms/step |
| 直圆管 Ø20×Ø12×40 / dx1 | stable；solid 11,520 / fluid 4,480；峰值 **0.0959**；通量平衡 **0.70%** |
| 网格收敛（16→64） | 1.202 / 1.064 / 1.033 / 1.020 / 1.015（随网格趋近 1） |
| Re 范围 | 100–200 可信；500 稳定但欠分辨；800 发散 |
| u 范围 | ≤0.1；0.15 通量漂移 4.2%；0.20 不稳定 |

### 2.2 native 默认 + XLB 出默认锁（F5.0）

- `simulate_lbm` 默认 `backend: "native"`；XLB 显式指定且测试环境有 xlb 时才可用。
- 默认锁去掉 `xlb/warp-lang/jax/jaxlib/ml_dtypes/opt_einsum`，默认安装少约 **749 MB**。
- XLB 改为 **test-only**：`scripts/requirements-xlb-test.txt`；`accept-lbm-channel` 无 xlb 时 SKIP。
- 反向依赖审计：`pip show jax` → `Required-by: xlb`；没有其他包依赖 JAX/Warp。

### 2.3 cross-engine 对齐

之前的 48×24×24/Re100 结果是 XLB **0.753** vs native **1.020**。根因不是 native 错：

- XLB 原模板只有 y 壁（z 周期），且用 halfway 壁（流体宽度 `ny`）；
- native 是四壁方管（流体宽度 `ny-2`）。

修正 XLB 为四壁 **fullway** + 压力出口 + 同 `sample_x` 后：

| 48×24×24/Re100，x=20 | peak/1.5U |
|---|---:|
| native | **0.980** |
| XLB | **0.980** |
| 差值 | **0.001** |
| centerline RMS | **0.08%** |

`accept-lbm-cross`：**PASS**；XLB `accept-lbm-channel`：**ALL PASS**。

### 2.4 capability registry + 通量平衡（F5 部分）

- worker `fluid_backends`：native core / xlb test-only / lettuce optional，带 `installed/kind/license/sizeMB/GPU/proposal`。
- `simulate_lbm` 缺 backend/被 profile 禁用 → `capability-missing` + `requestedBackend/fluidProfile/sizeMB/license/proposal/fallback`。
- native 新增 `inletMass/outletMass/massBalanceResidual/massBalanceRelative`；`massError` 降级为“域内库存变化”。
- DoNothing 出口的旧 `massError` 17%、通量不平衡 98.8%——证明旧口径不能当守恒。

### 2.5 `--fluid` profile + 同意/审计 + solver manifest（F5）

- `dsh-cad-setup --fluid=off|native|xlb-test|lettuce` 写 `$DSH_HOME/cad/fluid.json`：
  `schema/profile/allowed/consent/updatedAt`。
- 重后端（xlb-test 746 MB、lettuce 250 MB）必须 `--fluid-consent`；否则拒绝并打印 size/license。
- setup **只记录同意，不下载**；运行时按 profile 门禁；`--fluid=off` 连 native 一起禁用。
- `schemas/fluid-solver.schema.json` + `schemas/examples/xlb.fluid-solver.json`：
  id/version/capabilities/entrypoint/reportContract/license/sizeMB/gpu/testOnly/dependencies/consent/visual。
- XLB/lettuce 明确为 **DSH 独立 solver 插件**，核心只保留 geometry/BC/report/validation。

### 2.6 V1：project-scoped 回放 + 裁决卡

- 新工具 `simulate_fluid_lbm`（`cad_simulate` action **`lbm-fluid`**）：
  `versionId`/`pipeScad` → STL 体素 → run + wall STL + 8 帧 + `fluid-manifest.json` + `report.json`。
- native 新增 `snapshot_dir/snapshot_count`；帧格式复用 MPM 的 `Float32 pos[3N] ++ speed[N]`。
- 面板 `FluidPlaybackView` 增加裁决卡（`data-fluid-verdict`）：
  **能流 / 存疑 / 会堵 / 发散** + 置信度 + 理由 + “筛查不是认证”。
- 图例按 `units: "lattice"` 显示，不再假装 mm/s。
- `accept-fluid-lbm`：**32/32 PASS**（V2 切片/VTK/字段/profile/license；V3 流线帧 + `flowFeatures`；N15 进度帧）。

### 2.7 V2：切片/场导出 + 高级数据面板

- native 新增 `field_dir`：写 `field/slice_z.csv`、`field/slice_y.csv`、`field/volume.vtk`（结构化点 + velocity/speed；solid 置零；CSV 标 `units=lattice`）。
- worker `lbm_native_fluid` 接 `fieldDir`；tool 在 run 下写 `field/`，report/manifest 带 `fields`。
- 新增 `/api/cad/run/field?id&name=` 下载路由。
- 面板加「数据」开关：backend/profile/license、grid、Re/u、steps、peak、通量不平衡、mirror、ms/step、centerline sparkline、字段下载。
- 边界：UI 组件/build 已过，**没有真实浏览器截图验收**；V3 流线/死区/射流仍未做。

### 2.8 V3：流线/示踪粒子 + 死区/回流/射流

- native 从最终稳态场积分质量less示踪粒子：入口播种、前向 Euler、每帧同相位采样；写 8 个 `stream_*.bin`，格式仍是 `pos[3N] ++ speed[N]`。
- `flowFeatures`：`dead`（低速区）、`backflow`（负 ux）、`jet`（峰值/入口比），带 `count/centroidMm/severity`。
- 面板：数据面板列出 feature 行；3D 场景在 centroid 放半透明球标记（dead 黄 / backflow 红 / jet 蓝），`depthTest:false` 保证看得见。
- 仍是定性特征，不是 LES/涡识别；裁决口径不变。
- 未做真实浏览器截图验收，只到组件/build + acceptance 级。

### 2.9 N15：LBM 进度/取消

- native `run_channel`/`run_stl` 增加 `progress` 回调；worker `lbm_native_fluid` 用 `_progress` 发 5% 步进帧。
- `runLbmFluidJob` 接 `onProgress`，worker request 转发；`/api/cad/fluid/job` 支持 `engine:"lbm"`，共用 `FluidJobRegistry`；取消复用 `resetPythonWorker()`（杀进程）。
- 面板在 MPM 流体按钮旁加 **LBM · …** 按钮，共用 `fluidBusy`/进度/取消；默认不改变 MPM 路径。
- 验证：worker 进度到 200/200 且单调；`accept-fluid-jobs` 仍 PASS；未做真实浏览器点击走查（V4）。

### 2.10 V4：真实浏览器 UI 走查（partial）

用 `sandbox/preview/server.mjs` + `shot.mjs` 在 Firefox/Xvfb 里打开夹具 run `r001`（LBM 直管，8 帧）：

- **已看到**：run 标题 `r001 · LBM 流体 · 内联 SCAD`；右上裁决卡 `能流`、`置信度 low`、理由与
  `Stage-A 通道/直管筛查，不是工业级 CFD`；底部「数据」按钮、播放/进度、lattice 图例。
- **发现 1（已修）**：裁决卡右侧被裁切，长理由/尺寸溢出。已加 `box-sizing:border-box`、
  `max-width:calc(100%-28px)`、`overflow-wrap:anywhere`。
- **发现 2（未修）**：3D 视口在沙箱里是空白（墙/点未显示），但 triad/scale 和数据条在；
  需区分 headless WebGL 与 playback 代码，未定位。
- **发现 3（阻塞复拍）**：修完卡片后重跑 sandbox build，页面抛
  `ReferenceError: lineRefs is not defined`（`src/client/overlay.ts` 的并发改动），
  与本次 fluid 改动无关；V4 复拍/最终签收暂被它挡住。

结论：V4 **partial**，不能标 done；卡片裁切已修，3D 空白与最终截图待并发 overlay 修复后继续。

---

## 3. 验收证据

| 检查 | 结果 |
|---|---|
| `accept-lbm-native` | **26/26 PASS** |
| `accept-lbm-cross` | **PASS**（0.980/0.980，RMS 0.08%） |
| `accept-lbm-channel` | **ALL PASS**（XLB test env） |
| `accept-setup-fluid` | **11/11 PASS** |
| `accept-fluid-manifest` | **23/23 PASS** |
| `accept-fluid-lbm` | **32/32 PASS** |
| `accept-docs-consistency` | **93/0** |
| `accept-tool-contracts` / `accept-tool-surface` | **PASS** |
| `typecheck` / `build` | **PASS** |

已知的**非本次**失败：

- `accept-tool-groups`：`revert_part_version`、`check_retention` 未分组（工作区并发改动）。
- `accept-tool-boundary`：`cad_deliver.invite` 路由到 `raise_attention`、surface 52 vs 50（并发 attention/UI 改动）。
- `gen-python-lock --check` 本次因 GitHub 连接超时失败；上一次通过，锁文件已生成。
- `accept-python` 未跑（需要重建 runtime，耗时/网络）。
- 当前本地 runtime 仍是旧装（XLB 仍在）；新安装才会按新锁。

---

## 4. 缺口

### 4.1 求解能力

- **几何**：native 只支持**沿 +x 开口的直管/直方管**；阀体、泵体、弯头、斜置管、复杂内腔未支持。
- **边界/物理**：无压力入口、质量流、周期边界、运动壁面/动网格、IBM、LES/壁模型、自由液面、多相、空化、传热。
- **量化**：无 Δp、流量、Cv、物理单位换算、收敛判据；当前只给 lattice 单位趋势。
- **适用范围**：截面 ≥24 格、长度 ≥32 格、Re 100–200 可信、u ≤0.1；Re 500 欠分辨、800 发散。
- **结论边界**：能回答“这个直通件大概率能流/会堵/会发散”，**不能回答“这个阀/泵能不能用”**。

### 4.2 可视化

- V1 是**格点中心点云**，不是流线；方向感弱。
- V2 已加 `field/slice_z.csv`、`field/slice_y.csv`、`field/volume.vtk`，面板有「数据」开关 + centerline sparkline + 字段下载；但**没有真实浏览器截图验收**。
- V3 已加 `flowFeatures` + 3D 标记；N15 已加 LBM 进度/取消；但没有真实浏览器截图/点击验收，标记位置/遮挡、按钮/进度条仍需 V4 走查。
- 裁决卡组件与 build 已过，但**没有真实浏览器截图验收**；字号/位置/遮挡仍需 UI 走查。
- 示踪粒子/流线是可视化采样，不是物理水分子；裁决卡保留“存疑”档。

### 4.3 插件化与发布

- XLB/lettuce **还不是独立 DSH 包**；目前只有 manifest schema/示例 + test-only 环境，实际安装/卸载/registry 未实现。
- `--fluid` 只记录 profile/consent，不安装重后端；独立 solver 插件的安装命令/版本兼容/许可证展示仍未做。
- 默认锁已去 XLB，但当前本地 runtime 未重建；干净安装未验证。
- XLB/lettuce 的 cross-engine 目前只在测试环境跑；默认 CI 只跑 native。

### 4.4 工程/验收

- `simulate_fluid_lbm` 只支持 +x；没有进度/取消（N15 仍在）。
- `fluidProfile`/`backendLicense` 已进 report/manifest，但 consent 的完整审计（谁在何时同意）只在 `$DSH_HOME/cad/fluid.json`，还未复制进 run。
- `massError` 仍保留为域内库存；尚未完全从所有旧报告口径中移除。
- 工作区仍有 unrelated lighting/panel/playback/i18n 改动；`TOOL-CONTRACTS`/`playback` 只提交了本次 hunks。

---

## 5. 提交记录

| 提交 | 内容 |
|---|---|
| `fc5b813` | native numba LBM + Zou-He + STL 体素 + worker/tool |
| `dbb63f0` | native 默认 + XLB/JAX/Warp 出默认锁；cross-engine 对齐 |
| `6c43c63` | capability registry + 通量平衡 |
| `87dbbb2` | `--fluid` profile + solver manifest + B 双入口设计 |
| `17d81ba` | V1 `simulate_fluid_lbm` + playback + 裁决卡 |
| `158a374` | V2 切片/VTK + 高级数据面板 |
| `1e5bceb` | V3 流线 + 死区/回流/射流标记 |
| `2b5802c` | N15 LBM 进度/取消（job engine=lbm + 面板按钮） |

（本报告/TODO 的整理提交 `0e372a9` 在 V2 之前；V1/V2/V3/N15 证据分别对应 `17d81ba`/`158a374`/`1e5bceb`/`2b5802c`。）

---

## 6. 文件索引

- 设计/决策：[FLUID-BACKENDS.md](FLUID-BACKENDS.md)、[DECISION-LOG.md](../DECISION-LOG.md)、[DESIGN.md](../../DESIGN.md) §29。
- 内核：[lbm_native.py](../../dsh-cad-harness/python/cad_worker/lbm_native.py)、[lbm_xlb.py](../../dsh-cad-harness/python/cad_worker/lbm_xlb.py)、[worker.py](../../dsh-cad-harness/python/cad_worker/worker.py)。
- 工具/面板：[tools.ts](../../dsh-cad-harness/src/host/tools.ts)、[playback.ts](../../dsh-cad-harness/src/client/playback.ts)、[fluid-profile.ts](../../dsh-cad-harness/src/host/fluid-profile.ts)。
- 契约：[fluid-solver.schema.json](../../dsh-cad-harness/schemas/fluid-solver.schema.json)、[xlb.fluid-solver.json](../../dsh-cad-harness/schemas/examples/xlb.fluid-solver.json)。
- 验收：[accept-lbm-native.mjs](../../dsh-cad-harness/scripts/accept-lbm-native.mjs)、[accept-lbm-cross.mjs](../../dsh-cad-harness/scripts/accept-lbm-cross.mjs)、[accept-fluid-lbm.mjs](../../dsh-cad-harness/scripts/accept-fluid-lbm.mjs)、[accept-setup-fluid.mjs](../../dsh-cad-harness/scripts/accept-setup-fluid.mjs)、[accept-fluid-manifest.mjs](../../dsh-cad-harness/scripts/accept-fluid-manifest.mjs)。

---

## 7. 下一步

1. **V4**：真实浏览器 UI 走查（裁决卡/数据页/3D 标记/LBM 按钮进度/取消）。
2. **V4 复拍**：等 `overlay.ts` 并发改动修好后，确认 3D 视口/数据页/标记不遮挡；当前只到 partial。
3. **独立 solver 插件**：等后面抽手再做；当前保持 manifest/test-only。
3. **XLB/lettuce 独立 DSH 插件**：manifest → 包 → 安装/卸载/registry；XLB 先 test-only；默认锁保持无 JAX/Warp。
4. **native 几何扩展**：非 +x 流道、复杂进出口识别、阀/泵体素；先做趋势，不承诺 Δp/Cv。
5. **质量/审计**：run 元数据记录 `fluidProfile/consent/backend version`；把 `massError` 从验收口径彻底替换为通量平衡。
6. **环境**：重建干净 runtime，跑 `accept-python` + 默认安装体积/启动验证。

---

## 8. 复现命令

```bash
cd dsh-cad-harness

npm run accept:lbm-native        # 26/26
node scripts/accept-lbm-cross.mjs  # test-only XLB
node scripts/accept-lbm-channel.mjs
npm run accept:setup-fluid       # 11/11
npm run accept:fluid-manifest    # 23/23
npm run accept:fluid-lbm         # 32/32
node scripts/accept-docs-consistency.mjs
npm run typecheck
npm run build
```

XLB 测试环境：按 `scripts/requirements-xlb-test.txt` 建独立 runtime，`--runtime <dir>` 指过去；
默认安装**不要**把 xlb/jax/warp 加回 `requirements.lock`。

---

## G0-1 单位层（2026-12-07 晚，已落）

**背景**：用户拍板转向“通用 + 低精度”，G0→G1。第一个增量是单位层——没有它，
扬程/流量/Δp 全是格子数，设计工具没法读。

**做了什么**

- `lbm_native.py`：`FLUID_PRESETS`（water@20C / air@20C）、`resolve_fluid()`、
  `run_channel(fluid=, length_mm=)`、`physical` 块、CLI `--fluid/--rho/--nu/--length-mm`。
- `worker.py`：两个 LBM op 透传 `fluid` / `lengthMm`。
- `tools.ts`：`simulate_lbm` 与 `simulate_fluid_lbm` 增加 `fluid`/`lengthMm`；
  manifest 带 `physical` + `velocityScaleMmPerSec` + `unitsNote`；裁决理由带 `Q (L/min)`、`Δp (Pa)`。

**换算（一步都不独立选）**

```text
L  = lengthMm/1000（默认 (ny-1)·dx）
U  = Re·ν/L
dt = dx/(U/u_lat)
p  = p_lat·ρ·(U/u_lat)²
Q  = Σux·dx²·(U/u_lat)
D_h = 4A/P（最大流体横截面）
```

Δp 在两端各内缩 `nx/10` 的平面上取——Zou-He 入口与压力出口都会扰动所贴平面的密度，
在 x=1/nx-2 取会把 BC 的伪压降记成物理压降（实测差值 42% vs 21%）。

**实测（32×16×16，Re=100，u=0.05，dx=1mm，water）**

| 量 | 值 |
|---|---|
| U | 6.693 mm/s |
| 速度尺度 | 133.87 mm/s（每格点单位） |
| dt | 7.470 ms |
| D_h | 14 mm |
| Q | 0.0791 L/min |
| Δp | 0.0401 Pa（25 mm 跨度） |
| 峰值 | 10.37 mm/s（= 0.0775 × 133.87） |

**证据**

- `accept:lbm-native` **37/37**（新增 11 项：`U=Re·ν/L`、`dt=dx/(U/u_lat)`、峰值同尺度、
  `D_h=14`、Δp>0、Q>0、basis 字段，以及“换 air 预设格点场逐位不变”）。
- `accept-fluid-lbm` **37/37**（新增 6 项：report/manifest 带 `physical`、速度尺度一致、裁决理由含 L/min）。
- `typecheck`、`build` 通过。

**已知缺口**

- 帧仍是格点速度；图例改 mm/s 是显示改动（manifest 已有换算因子），未做。
- Δp 在短通道（32 格）含入口发展段，对 Darcy–Weisbach 偏高 ~1.7×；长通道 128 格回落到 ~1.2×。
  这不是单位错误，是入口效应，验收只用自洽性 + 正值，不卡解析带。
- MPM 冻结只记录了决定，工具面未动（G0-0）。

---

## G0-2a Δp 驱动（2026-12-08，已落）

**要回答的**：阀的工况是“给定压差，看流量”，不是“给定入口速度”。

**做了什么**：新增 Zou-He 压力入口（ρ 给定、u 解出），出口沿用 ρ=1 的压力出口：

```text
ρ_in = 1 + 3·Δp_pa/p_scale
u    = 1 − (K + neg)/ρ_in
```

`drive="velocity"|"delta_p"`，CLI `--drive delta_p --dp <Pa>`，工具面 `deltaPPa`（`simulate_lbm` /
`simulate_fluid_lbm` 都支持，native only）。压力驱动的初值用线性密度斜坡，省掉“先把整柱压起来”的瞬态。

**往返验证**：速度入口跑出 Δp（按探针跨度换算到全长）→ 以该 Δp 作压力入口重跑：

| | Q (L/min) |
|---|---:|
| 速度入口 | 0.079078 |
| Δp 入口 | 0.078775 |
| 比值 | **0.9962** |

**语义**：Δp 模式下 `reynolds` 只是速度尺度锚，实际 Re 是输出（`physical.reynoldsActual`）；
`maxLatticeVelocity` 进 `physical`，这组实测 0.0998，已到 0.1 的上限，Δp 再大就要提示降尺度。

**证据**：`accept:lbm-native` **40/40 PASS**（新增 4 项：Δp 稳定、模式/入口密度、Q 比值 ≤10%、
通量平衡 ≤2%）；`accept-tool-contracts` / `accept-tool-surface` / `accept-compat` /
`accept-docs-consistency`（93/0）/ `accept-docs-parity` / `accept-setup-fluid` 全过；
`typecheck`、`build` 通过。

**缺口**：仍是 +x 单一流向；任意流向 + 任意开口是 G0-2b。

---

## G0-2b 任意流向（2026-12-08，已落）

**做法**：求解器保持 +x，把实体旋到 +x（Rodrigues），跑完把帧 / bounds / 特征质心 / 切片 CSV
映回零件坐标；`flowAxis` 支持 `x|-x|y|-y|z|-z`。

**验收：同一根管子沿 x 与沿 z 各跑一次**

| | grid | peak | Q (L/min) | bounds 跨度 |
|---|---|---|---:|---|
| pipe_x | 40×20×20 | 0.095912 | 0.035824 | 40×20×20 |
| pipe_z | 40×20×20 | 0.095912 | 0.035824 | 20×20×40 |

峰值与流量逐位相同，只有 bounds 按零件方向翻转——90° 旋转是整置换，回映射无损。

**证据**：`accept:lbm-native` **46/46**（新增 6 项：z 案 JSON/稳定/帧标记/网格不变/峰值不变/
流量不变/bounds 回映射）；`accept-tool-contracts`、`accept-tool-surface`、`accept-compat`、
`accept-docs-consistency`（93/0）通过；`typecheck`、`build` 通过。

**取舍**：旋转后不写 `volume.vtk`（STRUCTURED_POINTS 无法表达旋转网格），只写切片 CSV，
且 CSV 坐标已映回世界坐标——宁可不给，也不给错标注的场。

**缺口**：开口仍只在流向两端面（G0-2c）。

---

## G0-3 壁面力（MEM，2026-12-08，已落）

**做了什么**：反弹链接的 `2·c_i·f_i` 累加成固体受力（动量交换法）；x 法向开口面排除；
`wallForce`（格点 + 平衡校验）与 `physical.dragN / forceYN / forceZN`（牛顿）进结果。

**自洽验证（不需要外部数据）**：控制体上 `F = Π_xx(in) − Π_xx(out)`，`Π_xx = p + ρu²`。

| 32×16×16，Re100 | 值 |
|---|---:|
| MEM F_x | 0.80577 |
| 控制体平衡 | 0.83929 |
| 偏差 | 3.99% |
| F_y / F_z | 0 / 0 |
| 阻力 | 1.441×10⁻⁵ N |

8000 与 16000 步数值完全相同 → 收敛后的系统差，不是未定常残留。直管 STL 偏差 4.03%。

**踩到的坑**：第一版把 `Δp·A` 加在 `Π_xx` 差值上，等于把静压算了两遍，结果偏大 2.2 倍；
`Π_xx` 本身已含 `p`。

**证据**：`accept:lbm-native` **51/51**（新增 5 项）；contracts / surface / docs(93/0) / typecheck / build 通过。

**缺口**：无扭矩（G1 需要）；读末态而非时间平均；4% 是自洽性残差，不是实验精度。

---

## G0-4a 碰撞选项与稳定包线（2026-12-08，部分完成）

**加了两个 opt-in 选项**：`les`（Smagorinsky，Cs=0.16）与 `regularized`（非平衡部分投影到
二阶 Hermite 张量）。默认仍是 BGK，所以既有结果不变。

**包线实测**（同网格变 Re）：

| 网格 | Re | τ | BGK | 仅 reg | 仅 LES | reg+LES |
|---|---:|---:|---|---|---|---|
| 16² 截面 | 1000 | 0.5023 | ❌ | ❌ | — | — |
| 32² 截面 | 1000 | 0.5047 | ✅ | ✅ | — | — |
| 32³ | 8000 | 0.5006 | ❌ | ❌ | ✅ | ✅ |
| 48³ | 20000 | 0.5004 | ❌ | — | — | ✅ |
| 48³ | 100000 | 0.50007 | — | — | — | ✅ |

**修正了之前的判断**：`τ→0.5` 不是唯一的墙。低 Re 侧失效是**分辨率**（Re=1000 在 16² 炸、
32² 好），高 Re 侧真正起作用的是**涡黏**（仅 regularized 仍发散，LES 单独就能过）。

**正确性**：Re=100 层流基准上，LES 峰值比 1.059、regularized 1.043、BGK 1.033——都在 8% 内，
但都偏高，所以这两个开关不能用于“和层流剖面对齐”。

**顺带修复**：CLI `--json` 输出裸 `NaN` 导致 JS `JSON.parse` 抛错（发散运行看起来像工具崩溃），
现在 NaN/Inf → `null`。

**证据**：`accept:lbm-native` **57/57**（新增 6 项）；contracts / surface / compat / docs(93/0) /
`accept-fluid-lbm` 通过；typecheck、build 通过。

**缺口**：插值反弹（曲壁）未做 → G0-4b；“稳定”不等于“物理”，Re 1e5/48³ 只是有界。

---

## G0-4b 插值反弹（2026-12-08，已实现·未采用）

**实现**：Bouzidi 两点插值，`q = φ_f/(φ_f − φ_s)`；φ 的符号取自网格、模取自 trimesh
`on_surface`（避开慢的 ray-cast 符号判定）；`q=0.5` 自动退化成普通反弹，一个 kernel 覆盖直墙/曲壁。
`--ibb` 开启，默认关闭，工具面不暴露。

**为什么没采用**（Ø20/Ø12×40 直管，L=20mm，Re100）：

| dx | 阶梯 Δp | IBB Δp |
|---:|---:|---:|
| 1.0 | 0.048936 | 0.051576 |
| 0.5 | 0.048239 | 0.049103 |

IBB 把 Δp 推高约 5%，且 dx 1→0.5 的变化（5%）比阶梯（0.7%）更大——与“插值边界收敛更快”
的预期相反，说明实现里可能还有系统偏差。

**结论**：缺一个能判定对错的曲壁基准。在直管上入口段效应盖住了曲壁效应，圆柱 Cd 又需要
外流场景（G0-6）。所以保持默认关闭，验收只断言“能跑 + 流量不跑偏 >10%”，并把两个 Δp
打印出来。**不把未验证的边界包装成改进。**

**证据**：`accept:lbm-native` **60/60**；contracts / surface / docs(93/0) / typecheck / build 通过。

---

## G0-6 外流：尝试后回退（2026-12-08）

**做了什么**：`_stream_slip`（自由滑移侧壁，镜面反射）+ MEM 跳过侧向链接 + 迎风面积 →
`dragCoefficient`，用「box + 现有进出口」跑球体。

**结果（球 D=10，60³，Re=100，3000 步）**：Cd **2.78**（文献 ≈1.09）；MEM 力 0.278（格点）
vs 控制体平衡 53.49，**差约 190 倍**。

**判断**：不是精度问题，是动量不守恒。自由滑移侧壁不吸流向动量，球只拿走 0.278，进出口平面
之间却少了 53.49——差额来自边界：把整面 `ρ=1` 的压力出口用在开放箱体上，会强行改写压力/速度，
进出口不再是闭合控制体。

**处置**：**代码已回退，不发布**。G0-6 阻塞在"远场/无反射出口 BC"，不是把内流进出口搬到箱体上。

**教训**：控制体平衡又一次先于"看起来对不对"抓到问题（上一次是 G0-3 把静压算了两遍）。
这两次都是守恒/量纲层面的错，肉眼完全看不出来。

---

## G0-6a 开放边界：三种出口都试过，全败（2026-12-08）

球 D=10 格、Re=100、`--external`、自由滑移侧壁：

| 出口 BC | 步数 | Cd | MEM 力 | 控制体平衡 | 质量漂移 |
|---|---:|---:|---:|---:|---:|
| 压力（整面 ρ=1） | 4000 | 3.18 | 0.318 | 202 | 6.6% |
| 压力 | 15000 | 4.37 | 0.437 | 57 | 2.8% |
| do-nothing | 4000 | 1.48 | 0.148 | 472 | 16.3% |
| 一阶对流松弛 | 8000 | −63 | −6.3 | 61792 | 7.8 万% |

**读法**：压力出口下 Cd 随步数**上升**（3.18→4.37），不是收敛而是箱体被持续加压——入口密度比
出口高 4.7%，远超 Ma≈0.09 应有的 0.7%。do-nothing 过不去流量（16% 累积）。对流松弛直接发散，
因为那个写法没有区分出流/入流方向。

**结论**：开放边界必须成对设计（特征边界 / 海绵层 + 质量修正），换 `outlet` 枚举解决不了。
代码已回退。**这是设计任务，不是试错任务**——每轮试错 3–5 分钟，性价比极低。

**留下的判据**（给下一次）：球 Cd ∈ 1.09±25% **且** 控制体平衡与 MEM 差 <5%，两条同时成立才算过。

### 补测（第四轮）：入流-only 出口

假设：`_apply_outlet_pressure` 用平衡态重写全部 19 个分布函数（19 个约束，物理只允许约 4 个），
在开放边界上会钉死动量与质量。改成只替换 5 个入流方向（`_zouhe_outlet_pressure`）后：

| 场景 | 稳定 | 峰值比 / Cd | 质量漂移 |
|---|---|---:|---:|
| 内流直通道 32×16×16，4000 步 | ✅ | 1.030（原 1.033） | 1.35%（原 0.21%） |
| 外流球体 60³，6000 步 | **❌** | — | — |

**结论**：假设部分成立——入流-only 出口在内流里是对的，但外流箱体仍然发散。所以开放边界不是
唯一缺陷：自由滑移箱体 + 全脸强制速度入口 + 体内物体这个组合本身也不稳。G0-6a 的阻塞条件因此
扩写为“出入口都要重新设计”，代码再次回退。

---

## G0-2c 任意开口（2026-12-08，已落）

`openings=["+x","+z"]` 把任意箱体面声明为压力出口；轴向面保留全平衡态出口，侧向面用入流-only
Zou-He（混用是刻意的：全平衡态钉死侧向动量，入流-only 在轴向缓慢漂移）。

**验收（40×16×16 + 8×6 侧支，Re100，8000 步）**：`+x` 8.992、`+z` 0.709（7.3%）、
平衡 **2.39%**、质量漂移 0.19%；10000 步三个数完全不变 → 收敛值。

**三条规矩**（都是踩出来的）：流量在面内一格测（边界面上能读出 20% 偏差）；棱/角格子只让一个面
接管（两个 Zou-He 写同一格会发散）；开口平衡是 `Σ开口 + 入口 ≈ 0`（入口读数为负）。

**证据**：`accept:lbm-native` **66/66**（新增 6 项）；contracts / surface / compat / docs(93/0) /
`accept-fluid-lbm` 通过；typecheck、build 通过。

**缺口**：开口只能落在箱体六个面上，不能落在内部曲面（例如阀体侧壁的斜孔）；侧向**进口**没有做
（只有 `-x` 速度入口）；分支流量的物理正确性没有外部基准。

---

## G0-5 响应一致套件（2026-12-08，已落）

`npm run accept:fluid-response`，11 项。测四件事：有响应、方向对、尺度自洽、几何响应。

| 探针 | 结果 |
|---|---|
| Q(dp) 0.03/0.045/0.06 | 0.0146 → 0.0222 → 0.0295 L/min（严格递增） |
| Δp(Re) 60/100/200（固定 u_lat） | 0.0384 → 0.0721 → 0.1719 Pa（严格递增） |
| Δp +2% | Q +1.997%（有响应、无跳变） |
| 侧支宽度 6/8/10 | 分流 7.31% → 9.78% → 11.25%（严格递增） |

**一处要澄清的**：第 3 条不是物理趋势，是 **SI 尺度不变量**——固定格点速度下提 Re，物理速度
尺度涨得比格点压降掉得快，所以 Δp_Pa 上升。“Re 高=压降小”只在固定物理速度下成立。

**它抓不到什么**：绝对精度、跨工况外推、以及“两个都错但同向”的系统偏差。响应一致是必要不充分
条件。

**证据**：`accept-fluid-response` 11/11；已进 `accept:preview`；`accept:lbm-native` 66/66、
contracts / surface / docs(93/0) 通过。

---

## G0 汇总（2026-12-08）

内流这条线**功能上完整**了。逐项：

| 项 | 内容 | 状态 |
|---|---|---|
| G0-1 | 单位层：lattice→SI（U/Q/Δp/D_h/dt） | ✅ |
| G0-2a | Δp 驱动（给定压差算流量） | ✅ |
| G0-2b | 任意流向（±x/±y/±z，输出映回零件坐标） | ✅ |
| G0-2c | 任意开口（箱体面多出口、分流与平衡） | ✅ |
| G0-3 | 壁面力（MEM，控制体平衡自证） | ✅ |
| G0-4a | LES + 正则化 BGK（附实测稳定包线） | ✅ |
| G0-4b | 插值反弹（曲壁） | ⚠️ 已实现未采用（缺曲壁基准） |
| G0-5 | 响应一致套件（有响应/方向/尺度/几何） | ✅ |
| G0-6a | 外流开放边界 | ⛔ 阻塞（四种出口全败） |
| G0-6b | 外流场景 | ⏸ 在 6a 之后 |
| G0-7 | 收口：工具描述/裁决/agent 文档对齐能力 | ✅ |

**验收**：`accept:lbm-native` 66/66、`accept-fluid-response` 11/11、`accept-fluid-lbm` 39 项、
`accept-tool-contracts`/`surface`/`compat`/`docs-consistency`(93/0)/`docs-parity` 全过。

**能力边界（对外表述已对齐）**：稳态、不可压、单相、内流；任意几何/流向/箱体面开口；
不支持自由液面、多相、空化、可压缩、瞬态运动边界、侧向进口、内部曲面开孔、外流。

**唯一卡住整条外流线的问题**：开放边界（出入口要成对设计），四种出口尝试全部失败，
每次都能得到“稳定但错”的结果——所以它必须先设计再动手。

---

## G0-6a 第 1 步：NEE 出口（2026-12-08，已过）

按设计稿做第 1 步：非平衡外推出口，只替换入流方向。

```text
f_i(b) = feq_i(ρ_target, u_n) + [ f_i(n) − feq_i(ρ_n, u_n) ]
```

关键在方括号：非平衡部分从内部取，边界不引入新约束——这正是全 19 平衡态出口在开放边界上
做错的事（19 个约束 vs 物理允许的约 4 个）。

**实测（32×16×16，Re100，8000 步，只换出口）**

| 出口 | 峰值比 | Δp (Pa) | 通量平衡 | 质量漂移 |
|---|---:|---:|---:|---:|
| `pressure` | 1.0331 | 0.040070 | 0.376% | 0.212% |
| `nee` | 1.0328 | 0.040802 | **0.0064%** | **0.032%** |

峰值比差 0.03%、Δp 差 1.83%（门槛 2%）→ 内流没被打扰；通量平衡好 59×、质量漂移好 6.6×。

**一个要记住的差异**：NEE 收敛更慢（Δp 4000→8000 步仍在从 0.041763 往 0.040802 走，
压力出口同期早已平）。后面按「漂移」判收敛时，步数预算要按 NEE 给。

**证据**：`accept:lbm-native` 70/70（新增 4 项 NEE 回归）；默认仍是 `pressure`，既有行为不变。

---

## G0-6a 第 2 步：NEE 入口失败——自指回路（2026-12-08）

把 NEE 直接施加在 `x=0` 这一层（只改入流方向）：

| 取样点 | 结果 |
|---|---|
| `x=1` | 200 步峰值 0.069 仍在长，1000 步内发散 |
| `x=2` | 500 步内发散 |

**原因**：入流方向在 `x=1` 的分布，上一时刻正是由 `x=0` 流入的——而我们正用 `x=1` 的非平衡
去构造 `x=0` 的入流。增益为 1 的自指回路，扰动自己放大自己。

**为什么出口没事**：出口的入流方向在 `x=nx-2` 的分布来自 `x=nx-3`，不依赖出口面。同一套公式，
一端正一端反。

**结论**：NEE 入口需要**幽灵层**（在 `x=-1` 重构分布，让 `x=0` 由 streaming 得到入流），
是结构性改动，不是公式微调。代码已回退，`outlet: "nee"`（第 1 步）保留且仍全绿。

---

## G0-6a：外流脚手架 + NEE 出口（2026-12-08，仍失败但定位到第二个病）

把自由滑移侧壁 + pad + Cd 加回来，用 NEE 出口 + 现有 Zou-He 入口跑球体（D=10，60³，下游 2.5D）：

| 步数 | Cd | 控制体平衡 |
|---:|---:|---:|
| 4000 | 2.04 | −78 |
| 8000 | 6.80 | +78 |

**关键不是数值大小，是平衡在变号**——流动在来回晃。下游只有 2.5D，尾流直接打在出口上。

所以第 2 步（NEE 入口自激）不是唯一的病：**域太短是独立的第二个病**。设计稿里"下游 ≥15D"
不是后备选项，是必需。

**下一步**：`voxelize_stl` 加非对称 padding（上游/下游/侧向分开），球 D=10 需要下游 ~150 格、
侧向 ~40 格，约 1M 格、12000 步约 5–6 分钟/次。

**代码状态**：外流脚手架（`--external`/`--pad`/Cd）已入库，但**只在 CLI，工具面不暴露**，
因为它现在给出的是错的 Cd。`accept:lbm-native` 70/70、`accept-fluid-response` 11/11 仍绿。
