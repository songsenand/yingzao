# 流体后端分层（2026-12-06 用户拍板）

**状态：** 决策已定；Phase 1 + F4（native 通道/STL/worker/tool）+ F5（`--fluid` profile/同意/注册表）已完成（2026-12-07）。
**来源：** 2026-12-06 会话讨论；DECISION-LOG 同日条目。
**本轮总报告：** [FLUID-REPORT-2026-12-07.md](FLUID-REPORT-2026-12-07.md)（完成/缺口/证据/复现）。
**路线（2026-12-08 定稿）：** [FLUID-ROADMAP-2026-12-08.md](FLUID-ROADMAP-2026-12-08.md)
（托底/产品分割、G0a/G0b/G1/G2、M0–M4、判定与措辞）。
**相关：** TODO §2.2（F6/F7/V2/V3）、[engines.md](../llm/engines.md)、
`dsh-cad-harness/python/cad_worker/lbm_native.py`、`lbm_xlb.py`、
`dsh-cad-harness/src/host/tools.ts` 的 `simulate_lbm` / `simulate_fluid`。

## 0. 一句话

**一个 solver 契约 + 两条入口 + 共用前端；默认 native；XLB/lettuce 是独立 DSH solver 插件；
安装和按需安装都必须经过用户同意；XLB 当前 test-only。**

## 1. 背景：为什么现在要定

当前有两条流体车道，但都不是“通用 3D 内流”：

- `simulate_fluid` = **MPM**：支持任意几何（SDF），但固定边界、弱可压、无压力出口；
  适合自由液面/定性，不适合流量/Cv/压降；泵/阀的 run 走的是这条。
- `simulate_lbm` = **XLB Stage A**：只有 `run_channel`（矩形通道、ZouHe 入口、
  DoNothing 出口、halfway bounce-back），**没有嵌入固体、STL、压力出口**；
  所以泵/阀的几何接不上。

XLB 原先在默认运行时锁里（`xlb==0.3.1` + `warp==1.12.1` + `jax==0.11.2`），
但 JAX 只是 XLB 的传递依赖，不是 CAD 核心需要；这组依赖约 **746 MB**
（warp 360 + jaxlib 353 + jax 32 + xlb 1.3）。**2026-12-06 已把它移出默认锁**：
默认安装不再装 xlb/jax/warp；XLB 改为 **test-only 独立 solver 插件**，
测试环境见 `scripts/requirements-xlb-test.txt`。

泵的 r023 问题（8.29× 堆叠、56% 出域、33% 入壁、8 帧回放）是 **MPM 的种子/边界/快照问题**，
XLB 在依赖里也不会自动解决；XLB 当前只是 channel 模板，接不上泵/阀。

用户的需求是 **功能筛查**：确认“大概率能用”，不追求精确值；默认安装要轻；
遇到复杂流体再装；**安装必须用户同意**。

## 2. 决策

| ID | 决策 | 理由 |
|---|---|---|
| **D1** | **一个 solver 契约 + 共用 geometry/BC/report/validation**；工具入口分两条：`simulate_lbm`（global 快速通道）与 `simulate_fluid_lbm`（project-scoped 可视/裁决/场导出，V1+V2 已落）。adapter 只做 solver + BC 映射 | 避免三套脚本/报告/验证各写各的；又不把 global 快速通道硬改成半个 project 工具 |
| **D2** | **默认 native**；`lettuce`/`xlb` 是 **DSH 独立 solver 插件**（不是本插件内部 adapter）；**不按 backend 建 venv** | native 零重依赖；第三方 solver 的 release burden 归各自插件 |
| **D3** | **安装时选择 + 运行时按需**；运行时返回 `capability-missing`，用户同意后才 provision | 不阻塞工具、不绕过同意、不静默安装 |
| **D4** | **XLB/JAX/Warp 已移出默认锁**（2026-12-06）；XLB 先做测试环境 | JAX 只服务 XLB；不是 CAD 核心；默认包少约 746 MB |
| **D5** | **Tier 1 = native；Tier 2 = 一个可选后端；另一个 experimental** | 不做三个一等公民；CI/triage 可控 |
| **D6** | **能力矩阵 + 显式失败**；缺 backend/不支持就报错，不静默 fallback | 防止“跑了个假答案” |
| **D7** | **版本 pin + run 元数据 + 卸载** | 可复现、可回滚、可解释 |
| **D8** | **快速通道与项目裁决分开**：`simulate_lbm` 不写 run；`simulate_fluid_lbm` 写 project run + 回放/裁决 | 保留 global 工具的轻量契约；可视化/裁决需要 project/version/run |

### 2.1 XLB / lettuce 是独立 DSH 插件（2026-12-06 用户指定）

**不是本插件内部的 adapter，也不是“先内部做、以后再拆”。** 从设计阶段就按独立 DSH 仿真插件做：

- 独立包/版本/依赖 lock/测试环境；XLB 当前先做 **test-only**，默认安装不含 xlb/jax/warp。
- 独立 manifest：`id` / `version` / `capabilities` / `entrypoint` / `license` / `deps` / GPU / 安装大小。
- 通过 DSH service/registry 注册 backend；核心只认 manifest 和统一的 geometry/BC/report/validation 契约。
- 核心不复制 solver 的 report/几何代码；solver plugin 也不复制核心契约。
- 默认只装 **native + numba**；XLB/lettuce 的发版负担归各自插件。

### 2.2 两条入口（B 方案，2026-12-07 用户同意）

| 入口 | 作用域 | 输出 | 用途 |
|---|---|---|---|
| `simulate_lbm` | global | 指标 JSON + `centerline` | 快速通道筛查、agent 迭代、无项目上下文 |
| `simulate_fluid_lbm`（V1+V2 已落） | project / version | run 目录 + wall STL + 8 帧 + `fluid-manifest.json` + 裁决卡 + `field/` CSV/VTK | 用户回放、裁决、可复现证据、高级数据 |

两条入口共用 native/XLB adapter、BC、单位、报告 schema；**不共用工具入口**。
`simulate_lbm` 保持 `accept-project-scope` 的 global 约束；`simulate_fluid_lbm` 显式读 project/version 并写 run。

### 2.3 Solver plugin manifest（DSH 独立插件契约）

XLB/lettuce 不是本插件内部 adapter。它们各自是一个 **DSH solver 插件**，通过 manifest 声明能力；
核心只认 manifest 和统一报告契约。Schema：`dsh-cad-harness/schemas/fluid-solver.schema.json`；
示例：`schemas/examples/xlb.fluid-solver.json`。

```json
{
  "schema": 1,
  "id": "xlb",
  "version": "0.3.1",
  "kind": "solver-plugin",
  "capabilities": ["lbm.channel", "lbm.stl_voxel"],
  "entrypoint": { "tool": "simulate_lbm", "backend": "xlb", "pythonModule": "cad_worker.lbm_xlb" },
  "reportContract": "fluid/v1",
  "license": "Apache-2.0",
  "sizeMB": 746,
  "gpu": "recommended",
  "testOnly": true,
  "dependencies": { "python": ["xlb==0.3.1"], "lock": "scripts/requirements-xlb-test.txt" },
  "consent": { "sizeMB": 746, "license": "Apache-2.0" },
  "visual": { "fieldFrames": true, "wallStl": true, "playback": true }
}
```

规则：manifest 必须带 `license/sizeMB/consent`；核心不复制 solver 的 geometry/report 代码；
solver 不复制核心契约；`testOnly` 的插件默认不安装；安装前必须把大小/许可证交给用户确认。

## 3. 能力矩阵（目标，不是现状）

| 能力 | native（Phase 1） | native（Phase 2） | lettuce | xlb（当前 lane） | xlb（3D 扩展后） |
|---|---|---|---|---|---|
| 3D 通道 | ✅ | ✅ | ✅ | ✅ | ✅ |
| STL/复杂几何 | ⚠️ 直管/直方管体素 | ✅（复杂 mask + 进出口识别） | ⚠️ 自己补 mask | ❌ | ✅（voxel/IBM） |
| 压力出口 | ✅ 简化 | ✅ | ✅ | ⚠️ DoNothing | ✅ |
| 阀门 Δp 趋势 | ❌ | ⚠️ | ✅ | ❌ | ✅ |
| 运动边界 | ❌ | ❌ | ❌（需 IBM） | ❌ | ⚠️ IBM |
| 自由液面 | ❌ | ❌ | ❌ | ❌ | ❌（MPM 负责） |
| CPU | ✅ | ✅ | ✅ | ⚠️ JAX CPU 慢 | ⚠️ |
| GPU | ❌ | ❌ | ⚠️ | ✅ | ✅ |

> native 的 Phase 1 只做通道；F4 已加直管 STL 体素 + Zou-He + worker/tool；Phase 2 才做复杂 mask/进出口识别/LES。
> lettuce/XLB 的“✅”是库能力，不是已接好的工具能力。

## 4. 安装 profile 与同意流程

```bash
# 安装时（默认 native；只记录 profile，不下载）
dsh-cad-setup --fluid=off|native|xlb-test|lettuce
# 重后端必须同时给同意；否则拒绝并打印大小/许可证
dsh-cad-setup --fluid=xlb-test --fluid-consent
dsh-cad-setup --fluid=lettuce --fluid-consent
```

| profile | 新增 | 大小 | 适用 |
|---|---|---:|---|
| `off` | 无流体 | 0 | 不做流体 |
| `native`（默认） | numba 已有 | ~0 | 通道/定性/功能筛查 |
| `lettuce` | torch + h5py + matplotlib | ~250 MB | CPU 3D |
| `xlb-test` | xlb + warp + jax + jaxlib | ~746 MB | 测试环境/GPU；不默认安装；需 `--fluid-consent` |

运行时的 `capability-missing` 返回至少包含：

```json
{
  "overallStatus": "capability-missing",
  "metrics": {
    "requestedBackend": "xlb",
    "fluidProfile": "native",
    "installed": false,
    "kind": "test-only",
    "sizeMB": 746,
    "license": "Apache-2.0",
    "proposal": "run dsh-cad-setup --fluid=xlb-test --fluid-consent, then install the solver plugin",
    "fallback": "native (Stage-A channel/straight-pipe only)"
  }
}
```

规则：

- agent **不得**自行 `pip install` / provision；
- 用户拒绝 → 不自动 fallback；返回的 `fallback` 只是信息，由用户决定是否换 native；
- 安装/同意记录在 `$DSH_HOME/cad/fluid.json`（profile/allowed/consent/updatedAt），
  V1 run 元数据再记录 `backend` / 版本 / profile 来源。

## 5. venv 策略

**核心 venv：** CAD + MPM + native（numba）。永远在。

**XLB 测试环境：** 单独 venv/lock（`scripts/requirements-xlb-test.txt`），只用于
`accept-lbm-channel` / `accept-lbm-cross`；默认安装不含它。

**可选 CFD venv（未来 solver 插件）：** 同一时间只装一个 solver 插件；切换时重建。
只有需要同时保留/对比两个 solver 时，才开第二个。

**值得独立 venv 的条件（满足任一）：**

1. 依赖冲突/不同 pin；
2. 重依赖（>200 MB）且少数用户才用；
3. GPU/CUDA 专用 wheel；
4. 上游不稳定、需要单独回滚；
5. 实验性/不受信代码。

**不值得：** 纯 Python 小依赖、版本兼容、同一 family 互斥使用（一个 venv 切换即可）。

**两个“不是”：** venv 不是许可证边界（GPL 不会因为放进 venv 消失）；
venv 不是安全沙箱（权限/沙箱是另一层）。

## 6. native LBM Phase 1（已开工）

文件：`dsh-cad-harness/python/cad_worker/lbm_native.py`
验收：`dsh-cad-harness/scripts/accept-lbm-native.mjs`（`npm run accept:lbm-native`）

已实现：

- D3Q19 BGK，numpy + numba，CPU；
- halfway bounce-back 壁面；
- **Zou-He 速度入口（默认）**，平衡态入口保留为回归选项；压力出口（rho=1、零梯度速度）；
- **STL 体素化**：`voxelize_stl` 沿 x 射线取实心区间；`seal_outside` 把中截面外部的流体封成壁，避免“管子外面还有一条无壁管道”；
- **worker op `lbm_native_channel`** 与 **`simulate_lbm` 的 `backend: "native"`（默认）**；
- 通道/管道中心线、峰值、镜像误差、质量漂移、ms/step、网格/实心占比；
- 输出字段与 XLB channel 模板对齐（`engine`/`grid`/`peakUx`/`mirrorError`/…）。

实测（2026-12-06，插件 runtime Python 3.13）：

| 网格 / 几何 | steps | 峰值/1.5U | 镜像误差 | 质量漂移 | ms/step |
|---|---:|---:|---:|---:|---:|
| 32×16×16 通道（Zou-He） | 8,000 | **1.033** | 5e-15 | 0.21% | 1.7 |
| 48×24×24 通道（Zou-He） | 6,000 | **1.020** | 5e-15 | 0.21% | 7.3 |
| Ø20×Ø12 圆管 STL，dx1 | 2,000 | **1.279**（圆管 2U 参考） | 5e-15 | 0.90% | 0.5 |

**还没做：**

- 任意阀门/泵体几何（当前 STL 体素只验证了直圆管；复杂内腔需要 mask + 进出口面识别）；
- 压力入口/质量流/周期边界/运动边界/IBM；
- LES/Smagorinsky、压力收敛判据、Δp/流量/Cv；
- 物理单位换算与全场导出（当前只给中心线指标）。

## 7. 工作量与顺序

| 阶段 | 内容 | 估时 |
|---|---|---:|
| P1（本次） | native 通道 + 验收 | 3–5 人日 |
| P2（F4 已完成） | 直管 STL 体素 + Zou-He + worker op + tool `backend` | — |
| P3（F5 完成） | capability registry + `--fluid` profile + 同意/审计 + solver manifest | — |
| P4 | lettuce **独立 DSH 插件**（可选） | 5–8 人日 |
| P5 | XLB **独立 DSH 插件** + 3D 扩展（STL/IBM/压力 BC） | 10–15 人日（通道/STL MVP 口径；完整 v1 见 [XLB-PLUGIN-ASSESSMENT.md](XLB-PLUGIN-ASSESSMENT.md)，30–40 人日） |
| P6 | 共用验证套件 + CI 分级 | 5–10 人日 |
| P7（V1 完成） | `simulate_fluid_lbm` project run + playback + 裁决卡 | — |
| P8（V2 完成 / V3） | 切片/场导出/高级面板（完成）；流线/死区/射流（待做） | 3–5 人日 |

## 8. 未决问题

1. “native”是否同时包含 MPM，还是 MPM 单独一条车道？（本文件按“native = 自研 LBM”写。）
2. lettuce 和 XLB 都作为独立 solver 插件保留；核心只保留 native，谁都不进默认锁。
3. STL→体素 mask 放共用前端还是各 adapter 自己实现？（建议共用。）
4. 阀门 Δp 的验收阈值：和公开 Cv/Δp 比，还是只看跨后端趋势？
5. GPU 机器是否作为 CI 的常驻 runner？没有 GPU 时 XLB 只做 CPU 冒烟。

## 9. 能力边界实测（native Phase 1，2026-12-06）

> 口径：`peak ratio = peakUx / (1.5U)`；mass = `massError`；除注明外 32×16×16、u=0.05、Re=100、6,000 步。
> 复跑：`npm run probe:lbm-native -- --full`。

### 9.1 它能做什么

- **矩形截面直通道/方管**，流向 +x；四侧无滑移 bounce-back；Zou-He 速度入口 + 压力出口。
- **由 STL 体素化的直圆管/直方管**（开口在 +x）；`seal_outside` 把中截面外部封成壁，避免管外再跑一条无壁通道。
- 单相、等温、低 Mach、低 Re 的**稳态/发展流**。
- 输出：中心线速度、峰值、镜像误差、质量漂移、稳定性、ms/step、RSS、实心/流体格数。
- 适合：后端一致性/回归、通道/方管/直管通流、入口发展、低 Re 趋势；**不是零件级求解器**。

### 9.2 边界（实测数字，Zou-He 默认）

| 维度 | 实测 | 结论 |
|---|---|---|
| 截面网格 | 16×8×8 → 1.202；24×12×12 → 1.064；32×16×16 → 1.033；48×24×24 → 1.020；64×32×32 → 1.015 | 截面 **≥24 格**；16 格明显偏粗；8 格不可用 |
| 长度 | 16×32×32 → 0.815；32×16×16 → 1.033；64×16×16 → 1.219 | 长度 **≥32 格**（且截面要够）；16 格入口未发展 |
| Re | 5 → 1.488 / mass 5.83%；10 → 1.437 / 2.75%；25 → 1.341 / 1.02%；50 → 1.198 / 0.48%；100 → 1.033 / 0.21%；200 → 0.916 / 0.08%；300 → 0.867；350 → 0.862；400 → 0.859；500 → 0.851；800 → **unstable** | 可信区间约 **100–200**；50–500 可看趋势但绝对值别引；**800 发散**；低 Re 的“峰值偏高”是入口/参考值限制，不是精确解 |
| u（格点速度） | .01 → 1.034 / mass .01%；.03 → 1.030 / .04%；.05 → 1.033 / .21%；.08 → 1.045 / .76%；.10 → 1.057 / 1.36%；.15 → 1.103 / 4.21%；.20 → **unstable** | 建议 **≤0.10**；>0.15 可压缩/质量误差明显 |
| 质量漂移（旧口径） | 常规 0.01–1.36%；30k 步 0.50% | 只是域内库存变化，不作为守恒证据 |
| **通量平衡**（新） | 通道 **0.38%**；直管 **0.70%**（占入口通量） | `ΔM - (M_in - M_out)`；出口 DoNothing 会到 ~99%，证明旧口径无用 |
| 确定性 | 两次相同输入逐位一致（无 RNG） | 可做回归 |

> `peak/1.5U` 是通道参考；三维方管/圆管的真实中心线峰值不是严格的 1.5U（圆管更接近 2U）。
> 用这个比值判断“发展/未发展”，不要把它当精确解析误差。

**性能（serial，插件 runtime，Python 3.13）**

| 网格 | ms/step | 约 MLUPS | RSS |
|---|---:|---:|---:|
| 32×16×16 | 1.7–1.9 | 4.2 | 159 MB |
| 48×24×24 | 7.3 | 3.8 | 169 MB |
| 64×24×24 | 9.7 | 3.8 | — |
| 64×32×32 | 55.8 | 1.2（异常，疑缓存/频率） | 187 MB |
| 96×48×48 | 107 | 2.1 | 263 MB |
| 128×64×64 | 731 | 0.7 | 410 MB |

> 64×32×32 明显偏离线性，按数量级看；不要用它做性能承诺。128×64×64 的 200 步只用于内存/时间，profile 未发展。

**STL 直圆管（Ø20×Ø12×40 mm，dx1，2,000 步）**：solid 11,520 / fluid 4,480 格，壁占比 0.72；stable；峰值 0.0959（圆管 2U≈0.1 的 0.96）；质量漂移 0.90%；0.5 ms/step。

**Cross-engine（2026-12-06，XLB 为 test-only）**：48×24×24、Re=100、u=0.05、x=20、压力出口。
native **0.980** vs XLB **0.980**（peak/1.5U），centerline RMS **0.08%**，两者 mirror 0.00%；`accept:lbm-cross` PASS。
之前的 0.753 vs 1.020 是**比较对象不一致**：XLB 只建了 y 壁（z 周期）且用 halfway 壁（流体宽度 ny），native 是四壁方管（流体宽度 ny-2）。XLB 改成四壁 fullway + 压力出口后两者对齐。

### 9.3 能力注册表与 capability-missing（F5 部分）

worker op `fluid_backends` 返回：

```json
{
  "default": "native",
  "backends": {
    "native":  {"installed": true,  "kind": "core",      "license": "Apache-2.0", "sizeMB": 0},
    "xlb":     {"installed": false, "kind": "test-only", "license": "Apache-2.0", "sizeMB": 746, "gpu": "recommended"},
    "lettuce": {"installed": false, "kind": "optional",  "license": "MIT",        "sizeMB": 250, "gpu": "optional"}
  }
}
```

`simulate_lbm({backend:"lettuce"})` 现在返回 `overallStatus: "capability-missing"`：
带 `requestedBackend` / `installed` / `kind` / `license` / `sizeMB` / `proposal` / `fallback`，
**不安装、不 fallback、不报假结果**。默认 `native` 不受影响。
`--fluid` profile、同意/审计、solver manifest 已在 F5 落地；XLB/lettuce 的独立插件安装仍是 F6/F7。

### 9.4 明确不能做（缺口）

- **任意复杂几何**：STL 体素目前只验证了“沿 +x 开口的直管/直方管”；阀体、泵体、弯头、障碍物、斜置管都还没有进出口面识别和验证。
- **压力入口/质量流/周期边界/运动壁面/动网格**：只有 Zou-He 速度入口 + 压力出口。
- **高 Re / 湍流**：无 LES/壁模型；Re 500 仍稳定但欠分辨，800 发散。
- **自由液面/多相/空化/传热**：没有这些模型。
- **Δp / 流量 / Cv / 全场导出 / 收敛判据 / 物理单位换算**：当前只给中心线、峰值、稳定性指标。
- **回放**：`simulate_lbm` 有 `backend: native`，但只返回 JSON 指标，没有 3D 回放；MPM 才是回放车道。

### 9.5 结论

Phase 1 + F4 是**通道/直管验证内核**，用来证明“后端管线 + 数值基线 + STL 体素 + worker/tool 转发”成立；
它能做通道/方管/直圆管的低 Re 定性筛查，**不能回答“这个阀/泵能不能用”**。F5 已完成 capability
registry / `--fluid` profile / 同意/审计 / solver manifest；V1 可视化+裁决已落（`simulate_fluid_lbm`），
V1–V3 + N15 已落；F7 才是 XLB 3D 扩展（独立插件包等后面抽手再做），V4 是真实浏览器 UI 走查。

## 10. 验收入口

```bash
cd dsh-cad-harness
npm run accept:lbm-native      # 26/26 PASS
npm run accept:setup-fluid     # 11/11 PASS（profile/consent/只读）
npm run accept:fluid-manifest  # schema + XLB 示例
npm run probe:lbm-native       # quick；--full 复跑 §9 矩阵
node scripts/accept-lbm-cross.mjs   # test-only XLB；无 xlb 时 SKIP
```

当前结果：**26/26 PASS**（通道 + 通量平衡 + Zou-He + STL 直管 + worker/tool + capability-missing）；
`accept:lbm-cross` **PASS**（native vs XLB 0.980/0.980，RMS 0.08%）。


## 11. 可视化与裁决（B 方案，V1+V2+V3 已落）

**结论：LBM 不是“不适合可视化”，而是之前没做。** LBM 输出完整欧拉场（`rho, ux, uy, uz`），
比 MPM 的粒子快照更适合切片、流线、示踪粒子和速度云图。当前 `simulate_lbm` 只返回
`centerline/metrics`；场在 `run_channel` 内被丢弃，也没有 run/playback。

**两条入口（B）：**

- `simulate_lbm`：global 快速通道，只返回指标；不写 run。
- `simulate_fluid_lbm`（V1+V2+V3）：project-scoped，写 `run`、墙 STL、8 帧流线、`fluid-manifest.json`、`field/` CSV/VTK 和 `flowFeatures`；带 progress/cancel（job route `engine:"lbm"`）；
  复用 MPM 的 `Float32 pos[3N] ++ speed[N]` 帧格式与 `playback.ts`，不新写渲染器。

**初级用户（裁决仪式感）：**

- 3D 透明管/阀体 + 流线/示踪粒子，速度着色；
- 大裁决章：**能流 / 存疑 / 会堵 / 会冲 / 会炸**；
- 一句理由 + 置信度 + “筛查，不是认证”；
- 动画只解释裁决，裁决由指标（通量平衡、峰值、回流/死区、稳定性）推导。

**高级用户（同一 run 展开）：**

- X/Y/Z 切片、速度云图、centerline 曲线；
- 通量平衡、Re/分辨率/Mach/后端/许可证；
- 探针、CSV/VTK 导出、native/XLB 对照。

**分阶段：**

| 阶段 | 内容 | 验收 |
|---|---|---|
| **V1（已落）** | project-scoped `simulate_fluid_lbm`：run + wall STL + 8 帧 + manifest + playback + 裁决卡 | V1 段 16/16：同 version 出 run；8 帧可读；`report.verdict` 一致；wall STL 存在 |
| **V2（已落）** | 切片/场导出 + 高级数据面板 | `accept-fluid-lbm` 25/25：`slice_z.csv`/`slice_y.csv`/`volume.vtk`；report/manifest 带 profile/license；面板有「数据」开关、centerline sparkline、字段下载 |
| **V3（已落）** | 流线/示踪粒子、死区/回流/射流检测 + 3D 标记 | `accept-fluid-lbm` 29/29：8 帧 `stream_*`；`flowFeatures` 带 kind/count/centroid/severity；面板数据行 + 3D 球标记；裁决口径未改 |

**科学诚实：** 示踪粒子/流线是可视化采样，不是物理水分子；裁决卡必须给“存疑”档，
不能在网格不足/Re 过高/两引擎不一致时假装“能流”。

---

## 12. 场景层与 G0–G2（2026-12-07 用户拍板）

> 触发：用户明确“不要为单个任务特化，要泛用性”，且船舶/固定翼飞行器已在测试清单里；
> 目标是**定性 + 半定量**，单点精度可以低，**趋势必须对**。G1（旋转）是目标但不是当期，
> 顺序 **G0 → G1**。

### 12.1 通用性来自抽象，不来自精度

一条容易混淆的判断：**降低精度不能把“泵专用”变成“通用”**。

- **通用性** ← 抽象层次：任意几何、任意流向、任意开口、任意驱动、任意旋转区域；
- **趋势可信** ← 分辨率 + 一致离散 + 收敛。

两者正交，但代价耦合：通用求解器不能用领域捷径（单叶道、欧拉扬程、解析蜗壳损失），
只能靠算力，而算力是精度的函数。所以可行解是 **“通用 + 低精度”**，不是“通用 + 高精度”。

因此：泵专用件（欧拉扬程、滑移因子、单叶道、解析蜗壳损失）**不进产品**，
只进测试标尺与 oracle 对照。

### 12.2 两个轴

|  | 静止 | 旋转 |
|---|---|---|
| **内流** | 阀、管、歧管、滤网、散热器 | 泵、风机、搅拌 |
| **外流** | 潜体、翼型、车身 | 螺旋桨、旋翼 |

船舶 = 外流静止（船体）+ 外流旋转（螺旋桨）；固定翼 = 外流静止（机翼）+ 外流旋转（螺旋桨/旋翼）。
所以它们要的是**外流场景 + 旋转**，两个轴都要。

### 12.3 路线

```text
G0a  内流通用    任意方向/开口/Δp·Q 驱动      阀、管、歧管
G0b  外流通用    远场 + 自由流 + Cd/Cl         潜体、翼型、车身
G1   旋转        区域标记 + 参考系 + 界面      泵、螺旋桨、风机
G2   自由液面    fill-fraction                水面船舶、波浪
```

**架构：场景层，不按行业分模块。** 核心（几何体素 / 单位 / LES / 插值反弹 / 力与通量 / 报告）
一行不改；场景只决定**域构造 + BC 组合 + 报告口径**：

```text
core  ←  geometry · units · collision · LES · IBB · forces/flux · report
  ↑
scenario  internal | external | rotating | freeSurface
```

### 12.4 “趋势对”的可测量定义：响应一致

通用工具不宣称绝对精度，只宣称**响应一致**——四条都能在用户自己的几何上自动测，不需要 oracle：

| # | 性质 | 判据 |
|---|---|---|
| 1 | 有响应 | 参数变 → 结果变（灵敏度非零，`|Δ| > 噪声`） |
| 2 | 方向对 | 符号正确（`dH/dQ<0`、`dH/dN>0`…） |
| 3 | 连续 | 小参数变化 → 小结果变化，无跳变 |
| 4 | 可比 | 同一套网格/BC 下 A/B 可比较 |

第 5 条（排序）降到 `Kendall τ ≥ 0.5`，不再要求灵敏度比 ∈ [0.5, 2]。

**降不掉的一条**：参数变化必须在体素里被表示出来。`β₂ +2°` 若没让任何格子翻面，
灵敏度就是 0——这不是精度问题，是表示问题，必须变成断言。

### 12.5 单位层（G0-1，已落）

LBM 内部仍是格点；`physical` 块把结果换算成 SI：

```text
L   = lengthMm/1000（默认 (ny-1)·dx，即旧 Re 口径）
U   = Re · ν / L
dt  = dx / (U/u_lat)
p   = p_lat · ρ · (U/u_lat)²
Q   = Σ ux · dx² · (U/u_lat)
```

- 流体预设 `water@20C`（ρ=998.2, ν=1.004e-6）/ `air@20C`；可用显式 `density`/`kinematicViscosity` 覆盖。
- 预设**不进入求解器**：同一输入换预设，格点场逐位相同（验收断言）。
- `Δp` 在两端各内缩 `nx/10` 的平面上取，避免把 Zou-He 入口/压力出口的密度扰动记成压降。
- 水力学直径 `D_h = 4A/P` 由最大流体横截面算出（16×16 方管 = 14 格）。
- 帧仍是格点速度；`fluid-manifest.json` 带 `velocityScaleMmPerSec` 与 `unitsNote`，
  图例改成 mm/s 是显示决定，不需要重跑。

### 12.6 对照物分工（都不进产品）

| 角色 | 谁 | 用途 |
|---|---|---|
| 同方法回归 | XLB（test-only） | 通道/直管：抓实现 bug |
| 异方法量级 | OpenFOAM（离线跑一次，冻结 golden） | 旋转/蜗壳/泵：抓物理方向 |
| 实验 | 公开基准 / 台架 | 唯一能叫“正确”的来源 |

**oracle 是冻结的数据集，不是运行时依赖**：`golden.json` 进仓库，CI 只读它；
重新生成才需要装 OpenFOAM。

诚实边界：两码一致 ≠ 真值（可能同错）；RANS 与 LES 在泵上本有 5–15% 系统差，
容差按物理差异定（设计点扬程 ±20%），定更紧就是假精度。

### 12.7 明确不做（产品边界）

> **稳态、不可压、单相、牛顿、等温的内流/外流筛查；支持任意几何、任意流向、任意开口、任意旋转体。**
> **不支持**：自由液面（G2）、多相、空化、可压缩、瞬态运动边界。

MPM 保持冻结：自由液面（储箱晃动/飞溅润滑）与泵内单相满水都不是它的场景；
船的自由液面将来走 fill-fraction LBM，不回 MPM。

**G0-0 执行（2026-12-08）：只做“弃用”，不做删除。** `COMPATIBILITY.md` §2.1 规定
surface/action 只增不删，删除最早要等一个 minor（0.2.x 标弃用 → 0.3.0 才可删）。所以本轮：

- `simulate_fluid` 描述前缀 `DEPRECATED`，指向 `simulate_fluid_lbm`；仍可调用；
- 返回的 `metrics` 带 `deprecated: true` / `replacement` / `deprecationNote`，finalizer 首行提示；
- 面板去掉 MPM 按钮（UI 不受工具面契约约束），只留 `LBM ·`（G0-0b 已于 2026-12-08 落）；
- MPM-only 的 4 个验收（fluid-axis / wall-policy / convergence / constraint）移出 `accept:preview`，
  脚本保留可手动跑；`fluid-jobs` 因与 LBM 共用进度/取消通道而保留；
- `docs/llm/engines.md`（+en）标弃用；`TOOL-CONTRACTS.md` 由工具描述重新生成。

**删除（`--force` + changelog 命名已弃用的发行版）留到 0.3.0。**

### 12.8 G0-2a：Δp 驱动（2026-12-08 已落）

阀的真实工况是“给定压差，看流量”，不是“给定入口速度”。本轮加了压力入口（Zou-He 压力形式，
ρ 给定、u 解出），出口沿用 ρ=1 的压力出口，于是 `p_in − p_out = delta_p_pa`，流量变成**输出**。

```text
ρ_in = 1 + 3·Δp_pa / p_scale        p_scale = ρ·(U/u_lat)²
u    = 1 − (K + neg)/ρ_in           K = 已知分布和，neg = cx<0 的和
f_i  = f_i^eq(ρ_in,u) + (f_opp − f_opp^eq(ρ_in,u))
```

**语义要点**：`reynolds` 在 Δp 模式下只是**速度尺度锚**（它决定 `c_ref` 与 `ν_lat`），不是“目标 Re”。
实际 Re 是输出（`physical.reynoldsActual`）。这不是近似——`(ν_lat, Δρ)` 用的是同一个 `c_ref`，
所以这一对仍然代表真实的 `(ν, Δp)`。

**验收（往返）**：速度入口跑出 Δp → 按探针跨度换算到全长 → 以该 Δp 作压力入口重跑：

| | 流量 Q |
|---|---:|
| 速度入口 | 0.079078 L/min |
| Δp 入口（同一物理压差） | 0.078775 L/min |
| 比值 | **0.9962** |

**边界**：Δp 选大了 `maxLatticeVelocity` 会顶到 0.1（实测这组是 0.0998），必须提示；
`accept:lbm-native` 断言 Q 比值 ≤10%、通量平衡 ≤2%、`maxLatticeVelocity` 进 `physical`。

### 12.9 G0-2b：任意流向（2026-12-08 已落）

求解器只会沿 +x 流；**通用性放在几何侧**：把实体旋到 +x，再跑，再把输出映回零件坐标。

```text
R    : R @ (flow direction) = +x            （Rodrigues；0°/180° 单独处理）
mesh : v_flow = R @ v_world                 体素化前旋转顶点
out  : p_world = p_flow @ R                 帧 / bounds / 特征质心 / 切片 CSV
```

- 入口参数：`flowAxis = x|-x|y|-y|z|-z`（CLI `--axis`，工具面 `flowAxis`）。
- 输出新增 `frame: {flowAxis, rotated, rotation}`；`boundsMm` 一律是**世界坐标**。
- 旋转后 `volume.vtk` 不再写（STRUCTURED_POINTS 表达不了旋转网格），只留 `slice_*.csv`；
  CSV 坐标已映回世界坐标。**宁可不给，也不给错标注的场。**

**验收：同一根管子，沿 x 与沿 z 各跑一次**（Ø20/Ø12×40，dx1，Re100，2000 步）：

| | grid | peak | Q (L/min) | bounds 跨度 |
|---|---|---|---:|---|
| pipe_x | 40×20×20 | 0.095912 | 0.035824 | 40×20×20 |
| pipe_z | 40×20×20 | 0.095912 | 0.035824 | **20×20×40** |

峰值与流量**逐位相同**，只有 bounds 按零件方向翻转——这说明旋转是精确的（90° 是整置换），
回映射没有丢信息。`accept:lbm-native` **46/46**。

**仍未做（G0-2c）**：开口只能在流向的两个端面。侧向进口、多出口、T 型三通还需要
开口识别/显式指定；那一步才真正覆盖“任意开口”。

### 12.10 G0-3：壁面力 / 阻力（动量交换法，2026-12-08 已落）

每个反弹链接把 `2·c_i·f_i` 的动量交给固体，累加就是固体受到的力（动量交换法，MEM）。
x 法向的开口面是入口/出口边界，不是墙，必须排除，否则 BC 会被记成阻力。

**不需要外部数据就能验证**：取进出口平面之间的控制体，稳态动量平衡是

```text
F = Π_xx(in) − Π_xx(out)          Π_xx = Σ f_i c_ix² = p + ρu²
```

（`Π_xx` 里已经含静压。早一版把 `Δp·A` 又加了一次，结果偏大 2.2 倍——这个坑值得记下来。）

**实测（32×16×16，Re100，u=0.05，8000 步）**

| 量 | 值 |
|---|---:|
| MEM 力 F_x | 0.80577（格点） |
| 控制体平衡 | 0.83929 |
| 偏差 | **3.99%** |
| F_y / F_z | 0 / 0（对称性精确） |
| 阻力 | 1.441×10⁻⁵ N |

8000 与 16000 步给出**完全相同**的数，说明这是收敛后的系统差（边界处理），不是未定常残留。

直管 STL 同样过：偏差 4.03%。`accept:lbm-native` **51/51**。

**边界**：只有力，没有扭矩（G1 用）；没有时间平均（读的是末态）；`Δp·A` 与 MEM 的 4%
差异是离散/边界效应，不应被当成物理精度——它是自洽性判据，不是实验验证。

### 12.11 G0-4：碰撞模型与稳定包线（2026-12-08，部分完成）

三个选项，全部 opt-in，默认仍是 BGK：

| 选项 | 作用 | 状态 |
|---|---|---|
| `les=True`（Cs=0.16） | Smagorinsky 涡黏，`τ_eff = τ + 3(Cs²|S|)` | 已落 |
| `regularized=True` | 把 `f^neq` 投影到二阶 Hermite 张量再重建，丢掉未解析模式 | 已落 |
| 插值反弹（曲壁） | — | **未做** |

**实测发现的包线**（同一网格，变 Re）：

| 网格 | Re | τ | BGK | 仅 regularized | 仅 LES | reg+LES |
|---|---:|---:|---|---|---|---|
| 16² 截面 | 600 | 0.5038 | ✅ | ✅ | — | — |
| 16² 截面 | 1000 | 0.5023 | ❌ | ❌ | — | — |
| 32² 截面 | 1000 | 0.5047 | ✅ | ✅ | — | — |
| 32³ | 8000 | 0.5006 | ❌ | ❌ | ✅ | ✅ |
| 48³ | 20000 | 0.5004 | ❌ | ❌ | — | ✅ |
| 48³ | 100000 | 0.50007 | — | — | — | ✅ |

**结论（修正我之前的话）**：`τ→0.5` 不是唯一的墙。

1. **低 Re 侧的失效是分辨率，不是 τ**：Re=1000 在 16² 上炸、在 32² 上好好的，τ 几乎一样。
2. **高 Re 侧真正起作用的是涡黏**：仅 `regularized` 在 τ=0.5006 仍然发散，`LES` 单独就能过；
   两者合起来能顶到 Re=1e5。
3. **稳定 ≠ 可信**：48³ 上 Re=1e5 只是“有界不发散”，流动完全没解析。

**正确性对照**（Re=100 层流基准）：LES 的峰值比 1.059、regularized 1.043、BGK 1.033——
都会被涡黏/正则化轻微推高，但都在 8% 内。所以这两个开关**不能用于“和层流剖面对齐”的场合**。

**顺带修的**：CLI `--json` 之前会输出裸 `NaN`（Python 默认），JS 的 `JSON.parse` 直接抛，
发散运行看起来像工具崩溃。现在递归把 NaN/Inf 转成 `null`。

### 12.12 G0-4b：插值反弹（已实现，**未采用**）

Bouzidi 插值反弹写在 `_stream_ibb` 里：符号距离 `phi` 由网格给符号、trimesh 给模（避开
ray-cast 的符号判定），`q = φ_fluid/(φ_fluid − φ_solid)`；`q=0.5` 时退化为普通反弹，
所以同一个 kernel 覆盖直墙与曲壁。`--ibb` 开启，**默认关闭**。

**为什么不采用**：在 Ø20/Ø12×40 直管上（L=20mm、Re=100、4000 步）测得

| dx | 阶梯反弹 Δp | IBB Δp |
|---:|---:|---:|
| 1.0 | 0.048936 | 0.051576 |
| 0.5 | 0.048239 | 0.049103 |

IBB 把 Δp 推高约 5%，而且**没有显示出更快的收敛**：阶梯 dx 1→0.5 只动 0.7%，IBB 动了 5%。
按“插值边界应当收敛更快”的常识，这更像是实现里还有系统偏差，而不是阶梯碰巧更准。

**结论**：这个 BC 现在缺一个能判定对错的曲壁基准（圆柱绕流 Cd 需要外流场景，直管入口段
又盖住了曲壁效应）。在拿到基准之前，**不允许默认开启**，验收只断言“能跑、流量不跑偏 >10%”，
并把两个 Δp 打印出来留给下一个人。

`accept:lbm-native` **60/60**。

### 12.13 G0-6 外流（尝试后回退，未落）

想用「box + 自由滑移侧壁 + 现有进出口」直接做外流，结果被自己的校验抓了个现行。

**做法**：`_stream_slip`（镜面反射，切向分量保留，侧壁不输运流向动量）+ MEM 跳过侧向链接
+ 迎风面积 → `dragCoefficient`。

**实测（球 D=10 格，60³ box，Re=100，3000 步）**

| 量 | 值 |
|---|---:|
| Cd | **2.78**（文献 ≈1.09） |
| MEM 力 F_x | 0.278（格点） |
| 控制体平衡 Π_in−Π_out | **53.49** |
| 偏差 | **~190×** |

**结论**：不是"精度差"，是**动量不守恒**。自由滑移侧壁不吸流动量，球体只拿走 0.278，
但进出口平面之间少了 53.49——差额只能来自边界条件：把整面 `ρ=1` 的出口约束用在
开放箱体上，会强行改写压力/速度，进出口不再构成一个闭合的控制体。

**处置**：代码已回退，不发布。G0-6 需要真正的远场边界（特征/无反射出口，或把出口推远到
扰动可忽略），不是把内流的进出口照搬到箱体上。

**G0-6a 三种出口都试过，全败**（球 D=10、Re=100、`--external`）：

| 出口 BC | 步数 | Cd | MEM 力 | 控制体平衡 | 域内质量漂移 |
|---|---:|---:|---:|---:|---:|
| 压力（ρ=1 整面） | 4000 | 3.18 | 0.318 | 202 | 6.6% |
| 压力 | 15000 | 4.37 | 0.437 | 57 | 2.8% |
| do-nothing | 4000 | 1.48 | 0.148 | 472 | 16.3% |
| 一阶对流（Orlanski 松弛） | 8000 | **−63** | −6.3 | 61792 | **7.8 万%** |

- 压力出口：Cd 随步数**上升**（3.18→4.37），不是收敛，是箱体在被持续加压；入口密度比出口高 4.7%，
  远超 Ma~0.09 应有的 0.7%。
- do-nothing：质量持续累积（16%），出口根本过不去流量。
- 对流松弛：直接发散——这个写法没有区分出流/入流方向，不是合法的特征边界。

**结论**：开放边界的进出口要成对设计（特征边界或海绵层 + 质量修正），不是换一个 `outlet` 枚举
就能解决的。**这需要设计，不是试错**；每次试错还要 3–5 分钟一轮，性价比极低。

**第四轮补测：把出口改成“只替换入流方向”的 Zou-He（`_zouhe_outlet_pressure`）。**
假设是 `_apply_outlet_pressure` 用平衡态重写全部 19 个分布函数，等于 19 个约束（物理只允许约 4 个）。
改完后：

| 场景 | 稳定 | 峰值比 / Cd | 质量漂移 |
|---|---|---:|---:|
| 内流直通道（32×16×16，4000 步） | ✅ | 1.030（原 1.033） | 1.35%（原 0.21%） |
| 外流球体（60³，6000 步） | **❌ 发散** | — | — |

所以假设**部分成立**：入流-only 的出口在内流里是对的（剖面几乎不变），但**外流箱体仍然散架**。
这排除了“只要换对出口”的简单解释——自由滑移箱体 + 全脸速度入口 + 体内物体这个组合本身
也不稳，开放边界只是问题之一。

**留下的教训**：控制体平衡这条自检又一次先于"看起来对不对"发现了问题——和 G0-3 的
`Δp·A` 重复计数一样，都是量纲/守恒层面的错，肉眼看不出来。

### 12.14 G0-2c：任意开口（2026-12-08 已落）

之前只有 `+x` 一个出口。现在可以把任意箱体面声明为压力出口：

```python
run_channel(..., openings=["+x", "+z"])      # 三通：主流 + 侧支
```

- 面编码 `0..5 = +x,-x,+y,-y,+z,-z`；`-x` 是速度入口，声明成开口会被拒。
- **轴向面仍用原来那套全平衡态出口**（已证稳定）；**侧向面用「只替换入流方向」的 Zou-He**
  （`_outlet_cell`）。两者混用是刻意的：全平衡态在侧向面上会钉死动量，入流-only 在轴向面上
  会缓慢漂移。
- 每个开口的流量 `openingFlux` 与 `openingBalanceRelative` 进结果。

**三条踩出来的规矩**（都写进了代码注释）：

1. **流量必须在面内一格测**。在边界面上量，Zou-He 刚改写过入流方向，直通道也能读出 20% 偏差。
2. **棱/角上的格子只让一个面接管**。两个 Zou-He 同时写同一个格子的入流方向，会给出互相矛盾的
   平衡态，直接发散。
3. **开口平衡要看符号**。`_face_flux_axis` 的正方向是「离开计算域」，所以入口读出来是负的，
   平衡是 `Σ开口 + 入口 ≈ 0`，不是相减。

**验收（40×16×16 直管 + 8×6 侧支，Re100，8000 步）**

| 量 | 值 |
|---|---:|
| `+x` 流量 | 8.992 |
| `+z` 侧支流量 | 0.709（占 7.3%） |
| 入口/出口平衡 | **2.39%** |
| 域内质量漂移 | 0.19% |

同样条件下跑到 10000 步，两个流量与平衡**完全不变**（8.99229 / 0.708719 / 2.39%），是收敛值。
`accept:lbm-native` **66/66**。

### 12.16 G0-7：收口——对外表述跟上能力（2026-12-08 已落）

能力长出来之后，对外表述还停在 Stage-A：工具描述写着「直通 +x、低 Re、格点单位」，
`docs/llm/engines.md` 还写着「Stage A 没有嵌入固体、工具面没有 STL」——**后者是错的**，
`simulate_fluid_lbm` 一直在体素化 STL。这一轮只做对齐，不加能力：

| 位置 | 改了什么 |
|---|---|
| `simulate_fluid_lbm` 描述 | 列出 flowAxis / Δp / openings / LES / drag；边界改成「稳态不可压单相内流筛查」 |
| `simulate_lbm` 描述 | 说明 native 还有 Δp、LES、SI 块；仍是通道模板（无嵌入固体） |
| 裁决 reason | 追加开口分流与阻力；caveat 从「Stage-A 通道/直管」改成「内流筛查（不可压单相、稳态）」 |
| manifest | 带 `openings` / `openingFlux` |
| `docs/llm/engines.md`（+en） | 整节重写：两个入口的能力差异、流向、驱动、开口、单位是推导值、力是末态值、能说/不能说 |

**为什么值得单独一轮**：文档说「没有 STL」，工具却收 `pipeScad`——这种矛盾会让 agent
要么不敢用，要么用了却按旧边界解释结果。能力与表述不一致，本身就是缺陷。

### 12.15 G0-5：响应一致套件（2026-12-08 已落）

`npm run accept:fluid-response`。它测的不是绝对精度，而是**通用工具真正能承诺的那件事**：

| # | 性质 | 探针 | 判据 |
|---|---|---|---|
| 1 | **有响应** | Δp 加 2% | 流量必须变，且不能跳变（>1e-6 且 <5%） |
| 2 | **方向对** | Δp 0.03 / 0.045 / 0.06 | 流量严格递增 |
| 3 | **尺度自洽** | Re 60 / 100 / 200（固定格点驱动） | Δp 严格递增 |
| 4 | **几何响应** | 侧支宽度 6 / 8 / 10 格 | 支路分流占比严格递增 |

实测：

```text
Q(dp):        0.030 -> 0.0146   0.045 -> 0.0222   0.060 -> 0.0295   (L/min)
dP(Re@u_lat): 60 -> 0.0384      100 -> 0.0721      200 -> 0.1719     (Pa)
dQ for dp+2%: 0.02465 -> 0.02514 (+1.997%)
branch share: 6 -> 7.31%   8 -> 9.78%   10 -> 11.25%
```

**关于第 3 条要说明清楚**：它不是物理趋势，而是 **SI 层的尺度不变量**。固定格点速度、
提高 Re 时，物理速度尺度 `U = Re·ν/L` 涨得比格点压降 `Δp_lat ~ 1/Re` 掉得快，所以 `Δp_Pa`
反而上升。“Re 高=流体稀=压降小”只在**固定物理速度**下成立。把这条写成物理趋势会误导人，
写成尺度不变量才能抓出 `c_ref` / `p_scale` 的符号或指数错误。

**第 4 条才是设计工具真正卖的东西**：改一个几何尺寸，答案要往对的方向动。它是这套套件里
唯一“跑在用户几何上”的探针。

**它抓不到什么**：绝对精度（没有真值）、跨工况外推、以及“两个都错但在同一方向”的系统偏差。
响应一致是**必要不充分**条件——这一条要写在任何引用它的地方。
