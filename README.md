<div align="center">

# 营造 · Yingzao

**Agent 负责生成，插件负责闭环。**

dsh 的机械 CAD 插件：Agent 写参数化代码做设计，插件用一组 CAD 工具查配合、运动与可制造性，报告和版本历史在 DSH Web 侧边栏的「模型与验证」里给你看——最终判断留给你。

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)](docs/user/install.md)
[![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey.svg)](docs/user/limits.md)
[![npm](https://img.shields.io/npm/v/dsh-cad-harness?label=npm)](https://www.npmjs.com/package/dsh-cad-harness)
[![Status](https://img.shields.io/badge/status-0.2.2--preview.1-orange.svg)](docs/dev/RELEASE-NOTES-0.2.2-preview.1.md)

[English](README.en.md) · [快速开始](#快速开始) · [验证](#验证) · [文档](#文档)

</div>

| 分件 | 整机 | 契约和装配 | 运动回放 |
|---|---|---|---|
| ![320 mm 遥控快艇船体艉段 v237](docs/images/readme/boat-320-hull-rear-v237.png) | ![320 mm 遥控快艇整机，35 件装配](docs/images/readme/boat-320-machine.png) | ![装配台：35 个零件的装配清单检查](docs/images/readme/boat-320-contract-bench-r308.png) | ![转向机构回放 r323](docs/images/readme/boat-320-rudder-playback-r323.gif) |
| 船体艉段 v237：座舱 / 电池舱 / 齿轮井 | 35 件、**595 对 0 干涉**（r297） | **38/38 接口通过**，0 硬冲突（r308） | **24/24 位姿**，0 干涉（r323） |

> 四张图取自同一个项目：**320 mm 遥控快艇**（59 个零件记录、42 个活跃，237 个版本）。本项目的建模与检查在 **DeepSeek-V4.1-Flash-1214**（2026-12-14 权重）的营造模式会话中完成；图片为 2026-12-31 的面板截屏。

```bash
dsh plugin --profile <你的 profile> add dsh-cad-harness
```

## 目录

- [适合谁用，不适合谁用](#适合谁用不适合谁用)
- [关于本项目](#关于本项目)
- [快速开始](#快速开始)
- [示例](#示例)
- [技术栈](#技术栈)
- [已知边界](#已知边界)
- [本版变化](#本版变化022-preview1)
- [文档](#文档)
- [参与贡献](#参与贡献)
- [许可证](#许可证)

## 适合谁用，不适合谁用

营造的定位是为 Agent 提供场地：以规范、稳定的方式产出机械构件，并保留回看、复算与交付的通道。它不承担提升 Agent 3D 能力的职责。几何能力取决于模型本身，这不是单个插件能够承担的工作。

### 适合

- 你已有明确的设计意图和验收标准，愿意用文字描述需求，并接受 Agent 以参数化代码建模，而非拖拽特征。
- 你需要的是可制造、可装配、功能可实现的零件或装配体，而不只是视觉上成立的渲染图。
- 你主要做装配体，且复杂度处于 Agent 能力范围之内。复杂度越高，收益通常越明显：收益不在于让原本无法设计的对象变得可设计，而在于对“能够设计、却无法制造、无法装配或功能无法实现”的部分进行纠偏，并尽量在交付前发现。
- 你愿意依据证据判断：版本、数值报告、干涉与行程检查；同时接受最终判断仍由人作出。
- 你看重下限：减少 Agent 表现最差的情况，而不是依赖偶发的高水平输出。

### 不适合

- 希望获得“一句话出图”的演示效果，或将 3D 生成能力本身作为卖点。
- 需要原生 CAD 的交互方式：草图约束、特征树、拖拽编辑。
- 需要认证级精度：工业公差、工程图、精确 FEA/CFD、量产 BOM。这里提供趋势判断和边界内的数值，不提供认证。
- 期待插件降低 token 消耗。

以上是使用预期，不是准入条件。需求若属于后者，专业工具通常更合适。

## 关于本项目

几何生成已经不是瓶颈，**确认结果是否正确**才是。能生成但无法验证的系统，只能产出“看起来对”的结果。

营造把「生成 → 验证 → 迭代 → 交付」做成闭环：

- **生成**：Agent 编写参数化代码（OpenSCAD 或 CadQuery），编译成不可变版本；
- **验证**：尺寸、体积、壁厚、间隙、干涉、运动行程、流体趋势由引擎给出数值，而不是由语言模型“目测”；
- **迭代**：每一版都能浏览、钉住、对比；旧版本和旧运行不会被覆盖；
- **交付**：导出单个版本，或整个项目（每个零件的 STL + 装配清单 + 说明）；也可按装配位姿合并成整机。外购件需在本项目获得用户许可，历史只作为参考菜单。

它面向的不是聊天框里“画一个零件”的演示。**多模态大模型**负责读写 SCAD/Python、查看渲染图并决定下一步；**DSH 插件**提供 CAD 工具、不可变版本、数值验证和交付门。它不追求全自动建模：重复的生成和检查交给 Agent，设计判断留给你。

## 快速开始

### 安装（推荐：npm）

```bash
dsh plugin --profile <你的 profile> add dsh-cad-harness
npx dsh-cad-setup                   # 预设 + Python 运行时 + OpenSCAD
npx dsh-cad-doctor                  # kind=ok，或有解释的 degraded
```

重启 dsh。离线 tarball、源码 checkout、内核选择和 `CAD_OPENSCAD_MIRROR` / `CAD_OPENSCAD_ARCHIVE` 等镜像配置见 [安装与首次准备](docs/user/install.md) 与 [配置](docs/user/configuration.md)。

### 使用

1. 新建会话时选择预设 **「营造模式」**。
2. 在右侧打开 **模型与验证** 标签页（没有就先重启 dsh，再新建一个营造模式会话）。
3. 直接描述需求，例如：

> 做一个 60×40×8 的安装板，四角 M3 沉头孔，中心一个 20 mm 通孔。

更复杂的项目（例如手摇发电机）：[先讨论设计方案，形成高质量提示词再开工](docs/user/workflow.md#complex-projects)，通常更省时间和 token。

面板会显示版本、渲染图和检查结果。一次典型对话：

1. 你描述需求、约束和验收标准。
2. Agent 生成参数化代码，登记为 `v001`。
3. 引擎运行尺寸、壁厚、间隙、打印性、装配等检查，并写成报告。
4. Agent 读渲染图和报告，发现问题后生成 `v002`。
5. 你确认后导出单版本或整机。

版本不可变：`v002` 不会改写 `v001`；检查报告只对应它实际检查的版本。多零件项目的设计约定与完整流程见 [从描述到交付](docs/user/workflow.md)；输入框里用 `@` 引用零件和装配体的说明见 [面板与视口](docs/user/panel.md)；装不上或升级后异常见 [故障排查](docs/user/troubleshooting.md)。

### 验证

生成模型时，右侧面板的「证据」页会给出尺寸、壁厚、间隙、干涉、运动和打印性等检查结果。报告用「被排除 / 困难 / 未排除 / 未评估」表示结论，**没评估不是通过**。

交付前还可以在终端做一次只读的证据检查：

```bash
npx dsh-cad-verify /path/to/project --advisory
```

它检查 `requirements / model / fit / make / review / delivery` 六行证据是否缺失或过期；不重跑 CAD、不写 run、不判设计。退出码、claim、自定义判据（`npx dsh-cad-check-register`）见 [verify 命令](docs/llm/verify.md) 和 [验证能力](docs/user/verification.md)。

## 示例

### 320 mm 遥控快艇：一艘能装、能动的整机

![320 mm 遥控快艇整机，35 件装配](docs/images/readme/boat-320-machine.png)

一艘 320 mm 单 8520 遥控快艇：船体艉段 / 艏段、座舱盖与电子舱盖、推进轴系、8520 电机、8T→40T 齿轮、2 叶桨、9g 舵机 + 连杆转向、舵架 / 舵片、电池与电装包络，以及 M3 紧固件；打印件、外购件和库内标准件混在同一份装配清单里。当前整机 **35 件**（31 个版本）。

| 检查项 | 结果 |
|---|---|
| 项目规模 | 59 个零件记录（42 个活跃），**237 个版本** |
| 整机装配 | 35 件 / 31 个版本，**595 对**静态间隙（r297） |
| 静态干涉 | **0 干涉、0 过紧**（r297） |
| 装配契约 | **38/38 接口通过**，0 硬冲突（r308） |
| 验证边界 | 几何 / 运动学筛查；水密、浮态、推力、强度、续航未验证 |

下面四张图都取自这一个项目（项目数据未随仓库分发）。建模与检查在 **DeepSeek-V4.1-Flash-1214**（2026-12-14 权重）的营造模式会话中完成，图片为 2026-12-31 的面板截屏。

#### 分件：船体艉段 v237

![320 mm 遥控快艇船体艉段 v237](docs/images/readme/boat-320-hull-rear-v237.png)

船体艉段在同一个零件里做进了座舱开口、电池舱、齿轮井、艉板轴管孔和带顶部开槽的连杆孔；v237 补齐座舱盖 6×M2 螺钉孔，并恢复相应的螺母座 datum。

| 检查项 | 结果 |
|---|---|
| 打印性（FDM/PETG 几何筛查） | `not-excluded`，最小壁 **1.079 mm**（r296） |
| 视觉复核 | top + iso（`review_visual`） |
| 装配关系 | 与艏段拼接、座舱盖、舵机托盘、轴管、电池、电机底座、舵架等接口在 r308 中通过 |

#### 装配契约与装配台：r308

![装配台：35 个零件的装配清单检查](docs/images/readme/boat-320-contract-bench-r308.png)

装配台把当前装配清单摊开：每个零件一张铭牌，装配台与零件排布区同场。检查同时给出接口判定和可装入路径，覆盖静态干涉看不到的装入问题。

| 检查项 | 结果 |
|---|---|
| 契约 | revision 60，38 个接口 |
| 接口判定 | **38/38 通过**，0 硬冲突 |
| 未声明邻接 | 26 对，单列（不计为冲突） |
| 装入路径 | 4 自由 / 11 需换序 / **0 堵死** / 20 随组 |

#### 运动回放：转向机构 r323

![转向机构回放 r323：35 件整机在场](docs/images/readme/boat-320-rudder-playback-r323.gif)

35 件整机都在场时回放转向链：摇臂经连杆、销、舵柄带动舵轴和舵片摆动。回放的每一帧都来自真实几何采样，不是手动摆位。

| 检查项 | 结果 |
|---|---|
| 场景 | 35 件整机在场（31 个版本） |
| 驱动 | 摇臂；舵柄、连杆、销、舵轴与舵片随动 |
| 采样 | **24/24** |
| 干涉 | **0** |

> 这些结果只说明几何与运动学；r308 尚有 26 对未声明邻接，水密、浮态、推力、续航与结构强度都未验证。
>
> 更早的三个基础示例（M8 螺栓与螺母、64:1 减速器、DN100 球阀）的源码与图片仍保留在 [docs/readme-models/](docs/readme-models/)、[docs/images/readme/](docs/images/readme/) 与 [examples/README.md](examples/README.md)。

## 技术栈

| 层 | 使用 |
|---|---|
| 几何内核 | **OpenSCAD** + **Manifold** 后端；可选 **CadQuery**（B-rep，单独 pack）；BOSL2 是可选 **OpenSCAD 建模库**（螺纹/齿轮/螺丝），不是标准件目录 |
| 标准件目录 | **99 specs / 14 families** 随包分发，预生成 STEP/STL（fit/visual）；**0.2.1-preview.1 起**通过 `cad_part` (`action: "library"`) 的 `list`/`get`/`import` 使用，见 [library/README](dsh-cad-harness/library/README.md) |
| 数值检查 | Python、trimesh、manifold3d、numpy、shapely、Pillow |
| 宿主 | **DeepSeek Harness** 插件；Node.js ≥ 20、TypeScript |
| 面板 | React + WebGL 视口，随 DSH Web GUI 运行 |
| 证据 | 不可变版本、JSON 报告、六类证据、claims / policy / delivery audit |

## 已知边界

- **不是原生 CAD**：没有特征树、草图约束和拖拽编辑，几何源头是代码；STEP 能进，也能按件导出（往返与完整审计仍待补）。
- **起点是个人自用**：效果超出预期后才补文档和验收，早期提交历史比较乱。
- **题库没有正式基线**：`examples/bench` 只有旧版本插件上的一轮 N=1 探索运行，当前版本尚未按 N≥3 重跑；它不是可比较的 benchmark，见 [examples/bench/README.md](examples/bench/README.md)。
- **工具成熟度不齐**：打印性检查 / 装配检查相对成熟，CNC、EDM、钣金、车削、压铸等仍是 `partial`，动态仿真受求解器限制。
- **流体仿真在测试阶段**：内流（任意几何/流向、Δp 驱动、多出口、力）可用；**外流、旋转机械、自由液面做不了**，也没有外部真值可依——趋势可引，绝对值不可引。能做什么、缺什么、为什么冻结、重开顺序见[流体仿真总结](docs/dev/FLUID-SUMMARY-2026-12-09.md)。
- **长任务**：后台 job 覆盖 OpenSCAD 编译任务和面板发起的流体长跑（带进度与取消）；渲染、运动/物理/应力仿真仍同步。
- **英文是机器翻译**：英文用户文档、`HARNESS.en.md` 与英文 Agent 参考（`docs/llm`）未经人工润色；客户端 UI 已英文化，模型侧输出仍可能为中文。
- **复杂项目成本较高**：长任务的上下文成本是真实成本。

## 本版变化（0.2.2-preview.1）

> **0.2.2-preview.1 已发布（2026-12-31）**，npm `latest` 就是它。tarball 文件名以发布页为准。
>
> 这是预览版，不是 0.2.2 稳定版；0.2.x 稳定版继续推后。17 项稳定门禁中 Q1 token A/B 未签收、Q4/Q5 待签收、Q6 未开工。
>
> 详细说明与证据见 [0.2.2-preview.1 发布说明](docs/dev/RELEASE-NOTES-0.2.2-preview.1.md)。

> 0.2.0 的 17 项门禁中，13 项功能门禁 **12 项收口**；Q1 token A/B 仍是「已实现 · 未签收」，其余项的判定见 [发布计划](docs/dev/RELEASE-0.2.0.md)。

- **DSH 兼容**：支持范围推进到 `>=0.2.1-rc.2 <0.4.0`，覆盖 26 个已发布版本（25 PASS + 1 上游阻塞），并补上 tarball 安装路径验证。
- **Evidence Core 与交付**：义务/见证/resolver、交付闭包、结构化 waiver 与只读 `cad_deliver evidence`；交付前先看缺什么、哪些证据已过期。
- **装配路径与层级**：子装配内局部路径、`plan_paths` 批量候选、两段 retract、旋锁、弹性卡扣、`attachedTo` 成组；每个零件都要有路径或人签豁免。
- **流体**：默认 native LBM，支持任意流向、Δp 驱动、多出口和壁面力，切片/流线可看；`simulate_fluid`（MPM）已弃用，替代为 `simulate_fluid_lbm`（`lbm-fluid`），最早 0.3.0 删除。
- **设计约定与整机验证**：多零件项目先写 `agreement.json`（空间、装配、范围与验收）；整机验证不能用预览或 defer 冒充。
- **面板与视口**：零件台、契约台和装配台统一布局与固定顶视；装配演示支持逐件成组、铭牌跟随和爆炸缓动；截图可直接进入会话输入框；剖切支持局部聚焦与精确平面。
- **运行环境**：默认 Python 运行时补回 Pillow 13.0.0；项目工艺条目新增 PETG、五轴与 stock。

## 文档

| 文档 | 讲什么 |
|---|---|
| [docs/user/](docs/user/) | 用户指南：安装、流程、验证、边界、排错 |
| [docs/llm/](docs/llm/) | Agent 参考（英文单语）：引擎边界、陷阱、交付纪律 |
| [docs/dev/](docs/dev/) | 维护者入口：架构、设计、决策、计划、审计 |
| [docs/dev/DSH-MATRIX.md](docs/dev/DSH-MATRIX.md) | DSH 版本支持范围与逐版本兼容矩阵 |
| [examples/README.md](examples/README.md) | 样例索引：当前 / 历史 / 夹具 / 题库 / 沙箱 |
| [HARNESS.md](HARNESS.md) | 它是什么、不是什么、边界与取舍原则 |
| [DESIGN.md](DESIGN.md) | 当前设计：架构、模块、接口、环境变量与诊断开关（主要项见 §32，其余散见各节） |
| [docs/README.md](docs/README.md) | 文档地图与“同一事实一个权威”的规则 |

## 参与贡献

- 完整规则见 [CONTRIBUTING.md](CONTRIBUTING.md)：每次提交都要 `git commit -s` 签名（DCO 1.1）；DCO 不是 CLA。
- 提交信息按 [AGENTS.md](AGENTS.md) 写 `Why` / `Verified` / `Risk`（有方向取舍时加 `Decision`）；`Verified` 必须能指名一个可证伪的观察。
- 方向性决策写进 [docs/DECISION-LOG.md](docs/DECISION-LOG.md)（append-only）。
- 题库里的第三方素材一律物化使用、不入库（见 [examples/bench/ATTRIBUTION.md](examples/bench/ATTRIBUTION.md)）。

## 许可证

Apache License 2.0。全文见 [LICENSE](LICENSE)，第三方声明见 [NOTICE](NOTICE)，审计明细见 [docs/THIRD-PARTY-AUDIT.md](docs/THIRD-PARTY-AUDIT.md)。

允许商业使用、修改、闭源再分发与售卖；条件是随分发附上许可证副本、保留版权与 NOTICE 声明，并在修改过的文件中标注改动。另含显式专利授权与专利报复条款。

BOSL2（BSD-2-Clause）**不随仓库分发**：自行下载放到 `lib/BOSL2/`（已 gitignore）。
