# 实验报告：三个 CAD 示例实现的插件问题与下一阶段方向

**日期：** 2026-12-15
**性质：** 阶段性回顾（非受控 A/B）
**对象：** 涡扇剖视图、手摇发电机、行星减速器
**数据截点：** 2026-12-15 20:41（涡扇会话第 6 轮在用户拒绝 `plugin_manager` 的 `danger-full-access` 升级后中断）
**行动项（12-15）：** 本次未改动 [`docs/dev/TODO.md`](../docs/dev/TODO.md)；候选项与对照见 §7，待用户确认后按 TODO §7 更新纪律登记。
**2026-12-16 更新：** 用户已批准 Evidence Core 方向并开始实现；E0 已登记为 TODO E0a–E0c，实施记录见 §11。本报告 §1–§10 保留 12-15 阶段分析的原始口径。

---

## 1. 目标

回答三个问题：

1. 三个示例的几何、装配、运动与交付门结果为什么不同？
2. 从插件角度看，三次实现暴露了哪些问题，哪些是插件缺口，哪些不是？
3. 这些问题中哪些已由 `docs/dev/TODO.md` 覆盖，哪些不在，下一阶段应先做什么？

## 2. 假设

- **H1（几何/内核能力）：** 实现结果差异主要来自建模能力与内核。
- **H2（插件支撑）：** 差异主要来自插件对工艺、装配范围、证据生命周期与交付门收口的支撑。
- **H3（会话/人）：** 差异主要来自用户决策、交互时机与并发环境。

结论：**H1 不是主因**；三者都完成了主体几何并获得独立检查通过。**H2 是主要矛盾**；**H3 影响门禁是否被接受**（只有手摇发电机拿到用户对 difficult 的明确接受）。同时必须保留公平性：发电机最初的 0.01 mm 齿厚是模型角度单位错误（用户指出后修正），不是插件几何问题；涡扇 66 对未声明接触是声明缺口；减速器轴环装不下是真实高度包络问题。

## 3. 方法

### 3.1 数据

- 三条 DSH 会话的事件日志：`~/.dsh/sessions/--home-songsenand-Project-ToyMarker--/session-<id>/session.v4.jsonl.zstd`。
- 三个项目目录的 `claims.json`、`evidence-exceptions.json`、`cad-data/runs/*/run.json`、`assembly/assembly.json`、`README.md`、`renders/`。
- 插件侧相关文档与实现：`docs/dev/TODO.md`、`docs/dev/INSERT-PATH-SPEC.md`、`docs/dev/INSERT-PATH-CLOSEOUT-2026-12-14.md`、`docs/llm/processes.md`、`docs/llm/verify.md`、`docs/llm/engines.md`、`docs/DECISION-LOG.md`、`dsh-cad-harness/src/host/deliver-plan.ts`、`dsh-cad-harness/src/host/process-catalog.ts`。

### 3.2 口径

- **时长**：`会话跨度` = 首末事件时间差；`有效工作` = turn 时长扣除 `ask_user_question` 等待；`模型` = step/start→assistant/message；`工具` = assistant/message→step/end（含 `ask_user_question` 等待，另单列）。三条会话并发，跨度互相重叠，不可相加。
- **token**：使用事件 `usage` 的 `inputTokens` / `outputTokens`；`cacheReadTokens` 单列，`总上下文` = 三者之和。它是处理量，不是费用报价。
- **交付门**：
  - `audit`：最终 `verdict`；`excluded` 为有硬阻断，`difficult` 为无硬阻断但有警告/置信度保留。
  - `plan`：最终 `planVerdict`；`blocked` 与 `excluded` 不同。
  - `preflight`：`judgement` + `notRun` / `attempted-and-failed` / `not covered`。
  - `present`：取得交付回执才算最终交付；`Error` 结果计失败尝试。
  - “干净通过” = 无 blocked / unobserved / unevaluable；“用户接受 difficult”另列。
- 统计脚本与 JSON 产物见 §9。

### 3.3 已验证范围与边界

这是回顾性比较，不是控制变量实验：三个 PROMPT 的目标、工艺、规模与用户介入不同；会话并发且共享环境；用户决策和插件版本随时间变化。所有时间数字用于比较量级与构成，不用于证明因果。

## 4. 结果

### 4.1 规模与产出

| 维度 | 涡扇剖视图 | 手摇发电机 | 行星减速器 |
|---|---|---|---|
| 交付范围 | 55 件 / 56 接口；发动机与支架两组子装配 | 40 件 / 21 接口；紧固件另走 BOM | 核心 21 件 / 39 接口；完整 BOM 56 件 |
| 工艺 | CNC-5axis + FDM-PETG | FDM/PETG，项目本地 0.4 mm profile | FDM/PETG，借 shipped `fdm-pla-0.4` |
| 版本 / run / 退役 | 46 / 32（退役 19） | 64 / 76（退役 38） | 51 / 60（退役 0） |
| 最终 assembly-check | `r031` status=check：56/56 接口、0 blocked、66 个未声明接近接触（0.2 mm 阈值） | `r076` pass：21/21、26 条路径 0 blocked、0 未声明（0.04 mm） | `r044` pass：39/39、21 条路径 0 blocked（仅核心 21 件，0.1 mm） |
| 失败 run 与当前状态 | assembly-check：8 fail（均已退役）；当前 1 check（active） | assembly-check：7 fail（已退役）；当前 3 pass（active） | assembly-check：16 fail（active，未退役）+ 2 check（active）；另 4 pass（active） |
| claims / 例外 / 渲染 | 4 / 3 / 4 | 3 / 1 / 7 | 3 / 3 / 4 |
| 用户消息 / 其中追加 | 5 / 4 | 5 / 4 | 3 / 2 |
| 交付回执 | 无 | 有 | 无 |

来源：项目文件与 run 元数据；统计包含全部有 `run.json` 的 run。

### 4.2 实现时长、工具调用与 token

| 指标 | 涡扇剖视图 | 手摇发电机 | 行星减速器 |
|---|---|---|---|
| 会话跨度 | 9h53m | 10h00m | 5h59m |
| 有效工作（扣除人工问答） | **4h44m** | **4h13m** | **4h12m** |
| 其中模型生成 | 2h58m | 2h31m | 2h11m |
| 其中工具执行（扣除人工等待） | 1h44m | 1h41m | 1h59m |
| 人工问答等待 | 1h58m | 2m | 1h22m |
| 步骤 / 工具调用 | 574 / 623 | 433 / 497 | 398 / 458 |
| bash 调用（占比） | 342（55%） | 249（50%） | 234（51%） |
| 工具错误结果 / LLM 重试 / 上下文压缩 | 20 / 20 / 2 | 9 / 7 / 1 | 7 / 4 / 1 |
| 600 秒工具超时 / preflight 60 秒 assembly 超时 | 5 / 0 | 1 / 1 | 1 / 1 |
| 无缓存输入 / 输出 / input+output | 4.43M / 0.66M / **5.10M** | 2.67M / 0.55M / **3.22M** | 4.78M / 0.51M / **5.29M** |
| 缓存读取 / 总处理上下文 | 186.3M / 191.4M | 150.5M / 153.7M | 129.4M / 134.7M |
| 上下文峰值输入 | 486k | 504k | 534k |
| retire 调用 | 19 | 38 | 0 |

直接观察：

1. **三种实现的有效工作时长几乎一样（4h12m–4h44m）**，但只有发电机以 3.22M token 收口并交付；涡扇和减速器花掉 5.1–5.3M token 仍未交付。差异在门禁回退、工具等待与证据清理，不在步骤数——发电机步骤最少。
2. **约一半工具调用是 bash**，内容大量是读 JSON、查源码、运行 Python/trimesh 诊断和修 README。这不是单纯模型偏好，而是插件可观测性与诊断接口不足的信号。
3. **门禁的行政成本很高**：发电机 55 次 `cad_deliver` 中 38 次是 retire；涡扇 36 次中 19 次是 retire；减速器 0 次 retire，留下 60 个 active run（其中 16 个 active 失败的 assembly-check）。
4. 三例都发生上下文压缩，峰值输入约 0.5M token；长项目的成本主要是重复携带证据上下文。

### 4.3 交付门结果与通过率

| 环节 | 涡扇剖视图 | 手摇发电机 | 行星减速器 |
|---|---|---|---|
| audit 尝试 | 7 次：5 excluded、2 difficult | 5 次：2 excluded、3 difficult | 5 次：3 excluded、2 difficult |
| 最终 audit | **difficult**（1 个警告） | **difficult**（1 个警告） | **difficult**（3 个警告） |
| plan 尝试 | 6 次：2 excluded、4 blocked | 5 次：1 excluded、1 blocked、3 difficult | **0 次** |
| 最终 plan | **blocked**：8 个 P 行 + 1 个 claim 行 unobserved，0 fail | **difficult**：49 pass / 2 warn | 未运行 |
| preflight | 未运行 | **difficult**：assembly 步骤 60 秒超时；34 步已运行、1 步失败、12 步未覆盖 | **difficult**：assembly 步骤 60 秒超时；37 步已运行、1 步失败、13 步未覆盖 |
| present | 未尝试 | **2 成功 / 5 次尝试**；前 3 次分别被 stale-contract、两个 assembly state、present 版本不在当前装配拦住 | 未尝试 |
| 最终交付 | **否** | **是**（用户接受 difficult） | **否** |

**通过率按多个口径拆开：**

- 最终 audit 无 excluded：**3/3**，但全部是 difficult。
- 无任何 blocked / unobserved / unevaluable 的完整门禁：**0/3**。
- 真正取得 present 回执：**1/3 项目**；present 尝试成功率 **2/5**。
- preflight 的 assembly 步骤实际完成评估：**0/2**（两次都 60 秒超时）。

关键结论：**几何检查和下载门禁之间出现了断点。** 涡扇被外部工艺目录卡住；发电机虽然交付，但 preflight 的装配步骤并未评估；减速器核心几何通过，却因预检超时与没有调用 plan 而没有收口。门禁没有成为收口工具。

### 4.4 复杂项目计划与实施质量

| 维度 | 涡扇剖视图 | 手摇发电机 | 行星减速器 |
|---|---|---|---|
| 计划组织 | 设计假设分层 + 子装配切分；7 audit / 6 plan；末轮尝试改工艺目录 | 3 个强制设计选择；5 audit / 5 plan；交付 | 核心 21 件 / 完整 56 件 BOM 归并；0 plan；靠 audit 和 preflight |
| 根因分析 | 19 个 blocked 归因于服务链与拆卸顺序，非碰撞；49 件分组后 0 blocked；未加维修口 | 0.01 mm 齿厚归因于 OpenSCAD 角度单位错误（用户指出）；修复后重跑 motion，干涉 0 | 4 个 blocked 归因于声明侧/顺序（改 `from` 后通过）；轴环装不下归因于高度包络，是真实设计约束 |
| 范围控制 | 分组后只对 6 条根层路径取证；49 件随组，无逐件路径 | 电气仅文字；本地打印 profile 0.4 mm 未标定；用户接受 difficult | 核心 21 件收口；完整 BOM、保持性、preflight 的装配范围未闭合 |
| 主要未验证 | 5 轴 CAM、66 个未声明接触、完整拆装链 | 实体打印/profile 校准、电气全部 | 完整 BOM、轴向保持、胶接保持、预检装配步骤 |

共性：都遵守了 PROMPT 唯一需求输入与分阶段汇报，都留下了 run、测量和渲染，都没有把未实测的电气/性能写成已验证。差别在收口：

- **涡扇**的拆解与诚实性最好，但最后把“交付缺口”升级为“插件源码缺口”；修目录需要重载运行中的服务，形成环境/权限阻塞。
- **发电机**唯一收口，但用户介入最深：用户发现了 0.01 mm 齿厚逻辑错误，也明确接受了 difficult 与未标定的本地 profile；这是“可交付”而非“生产放行”。
- **减速器**对“路径问题 vs 设计高度问题”的判断准确；但 0 次 plan、60 个 active run、16 个 active 失败 check，使最终门禁状态依赖临时清理与用户后续决策。

## 5. 分析：插件暴露的问题

| 插件问题 | 三次实现中的证据 | TODO 对照 |
|---|---|---|
| **工艺目录是封闭集合，项目自定义工艺没有入口** | 涡扇最终 8 个 P 行因 `cnc-5axis`、`fdm-petg`、`stock` 不在目录而 unobserved，plan 被判 blocked；会话直接修改 [`process-catalog.ts`](../dsh-cad-harness/src/host/process-catalog.ts) 并构建。补丁还把 `cnc-5axis` 接到现有打印性/六方向可达，但项目没有配套 `profiles/cnc-5axis.json`；运行中的服务也未重载 | **不在 TODO**；相关背景在 DECISION-LOG 2026-11-12（目录/检索）与 2026-12-10（stock/role 路由） |
| **项目本地 profile 可以静默改变打印性判据** | 发电机把 PETG 壁厚从 shipped 1.2 mm 降到 0.4 mm 单圈，11 个打印件由 excluded 变 not-excluded；减速器借 `fdm-pla-0.4` 评估 PETG；涡扇 [`fdm-petg.json`](../examples-next/turbofan-cutaway/profiles/fdm-petg.json) 亦注明未校准 | **部分相关**：L2（判据供给产品化与标定）、L4（物理验证回路）、L5（检查器标定）；但 profile 来源/校准状态/降门槛审批不在 TODO |
| **装配检查与 preflight 的规模和预算不足** | 发电机、减速器 preflight 的 assembly 步骤都 60 秒超时（notRun），独立 check 已有 pass（r076、r044）；600 秒客户端超时 5/1/1 次；减速器为控制规模把完整 56 件缩成核心 21 件 | **不在 TODO**；U14 只是“一键重跑”（已收口），P2-10 是插入路径本身，均非预检预算/规模问题 |
| **插入路径求解语义和诊断仍不够可读；边缘 bug** | 减速器 4 个 blocked 最终证明是方向/顺序问题（改 `from`）；旋转行星轮触发 `axisWorld` 为 NaN 的输出 schema 错误；发电机 `axis` 声明当时被校验拒绝、只能补 `along` datum；涡扇 19 个 blocked 经 49 件分组降为 0 | **主要能力在 P2-10**（`from`、blocked-until 见证、`attachedTo`、递归子装配等）；NaN/`axis` 回归与摘要可读性不在 TODO |
| **子装配与验证作用域不是同一种东西；BOM-only 与测试变体缺少闭环** | 涡扇 49 件 `attachedTo` 随组，仅 6 条根层路径；减速器核心 21 件与完整 56 件 BOM 分成两个 root；发电机 M4 只做 BOM-only；涡扇/减速器创建第二个 sealed manifest 时报 `sealed contract missing` | **子装配递归已在 P2-10**（2026-12-13）且 `attachedTo` 已实现；BOM-only 文档存在；**验证 scope / 配置 / 临时测试 manifest 不在 TODO** |
| **门禁状态与 run 生命周期依赖人工清理** | 发电机 3 次 present 失败（stale-contract、两个 assembly state、present 版本不在当前装配），38 次 retire；减速器 60 个 active run / 16 个失败 active assembly-check / 0 retire；涡扇 19 次 retire | **不在 TODO**；已有 retire/unretire 功能（0.1.2），不等于自动取代/清理策略 |
| **运动语义、stock 版本集与 claim 边界** | 发电机早期 motion 0 干涉、比 −6 仍为 check（要 `scanJointPairs`）；减速器同样；最终 plan 中发电机 2 条、涡扇 1 条 motion-clearance 警告，报告指向“cites a version that is no longer current”（代码位于 [`deliver-plan.ts`](../dsh-cad-harness/src/host/deliver-plan.ts) 的 motionStale 判断）；gear 是 prescribed coupling，不是接触传扭 | `scanJointPairs` 语义已在 [`engines.md`](../docs/llm/engines.md)；gear 语义已在文档；**stock-aware version set 的误报不在 TODO**，是可复现 bug |
| **插件热重载、只读管理与可观测性** | 涡扇改源码并构建后运行服务仍使用旧目录；`plugin_manager` 仅 `list` 也要求 `danger-full-access`，被拒后该轮中断；三例 bash 占 50%–55%；600 秒超时没有进度 | **不在 TODO**（主要属 DSH core / 插件开发链路） |

### 5.1 不应归咎于插件的部分

- **发电机 0.01 mm 齿厚**：OpenSCAD 三角函数角度单位错误，属于模型实现错误；插件判 excluded 本身是正确拦截。暴露的是自检与诊断：接近退化的薄壁应先怀疑几何逻辑，不能用降低 profile 阈值掩盖。用户指出后修正。
- **涡扇 66 个未声明接触**：接口声明缺口，不是硬冲突；`r031` 是 `check` 而非 `pass`，插件没有谎报通过。
- **减速器 4 个 blocked**：是声明方向/顺序问题，不是零件几何冲突；**轴环装不下**才是真正的高度/叠层约束，不安装（胶接保持未验证）是正确的边界。
- **5 轴与 CAM**：插件没有 5 轴 CAM 验证能力，README/claims 把它列为 handoff 是正确的；新增一个 catalog id 不等于验证 5 轴能力。

### 5.2 插件做对了什么

插件在关键处保持了诚实：

- 0.01 mm 齿厚被拦下，没有被打印 profile 静默放行；
- preflight 的 assembly 超时记为不可评估，没有算作 pass；
- present 强制版本钉住与交付门检查；
- 未知工艺、未声明接口、缺少视觉复核都会产生可见缺口；
- 5 轴 CAM 与电气始终列为 handoff/未测，没有伪造验证。

**问题不是“判定不诚实”，而是“判定代价高、解释性不足、覆盖范围不够项目化”。**

## 6. 与 TODO 对照后的校正

本次核对发现，上表最初草稿中关于“子装配缺失”的说法不准确：`TODO.md` 的 P2-10 已记录 `attachedTo` 成组（2026-12-13）与递归子装配单元，`INSERT-PATH-CLOSEOUT-2026-12-14.md` 也说明契约层已收口，剩余是 43 件 benchmark、交付证据与合并 main。因此：

- **子装配能力已经存在**，本次例子使用的是 `attachedTo` 成组（49 件随组）与个别手工 root 变体；下一阶段不是重做子装配，而是让递归子装配/成组在示例、skill 和验收中可发现、可复用，并补齐 benchmark/交付证据。
- **blocked-until 见证顺序**也在 P2-10 契约内；下一阶段应核对默认回复/摘要是否把见证顺序、阻挡件、距离和失败方向暴露给 agent（现在的报告摘要只给计数），并补回归测试。
- **profile 校准**与 L2/L4/L5 有关，但“未校准 profile 显示、降门槛需用户接受”没有成为 TODO 项。

## 7. TODO 对照与下一阶段方向

### 7.1 已在 TODO 中（不重复立项）

| TODO ID | 当前状态 | 对应关系 | 说明 |
|---|---|---|---|
| P2-10 | partial；契约层已收口（2026-12-14） | 插入路径能力：必选声明、free/blocked-until/blocked/skipped、`from`、twist/unseat/snapFit、`plan_paths`、`attachedTo`、递归子装配 | 本次报告的大部分“插入路径”观察落在这里；剩余 benchmark、交付证据、合并 main。**建议把 NaN/`axis` 回归与摘要诊断作为它的子项，而非另起新项目** |
| L2 / L4 / L5 | L2/L4 长期；L5 长期 | profile/公差从实物标定、物理验证回路、检查器标定 | “profile 未校准”与之相关；“本地 profile 可降门槛”的治理缺口尚未单独列出 |
| Q1 / C1–C5 | Q1 已实现未签收；C1 完成、C2 已实现未签收、C3 签收；C4/C5 planned | 上下文/token/工具面预算 | 本报告的 token 与压缩数据支持已有方向，不新增条目 |
| G1 / G2 / G3 / E1 | G1/G2/G3 planned；E1 partial | 大项目计划、失序归因、计划驱动并行、量化 | 本报告的“计划质量与门禁收口”分析可作为 G2/E1 的样本；不新增条目 |
| U14 | 已收口 | 任一检查一键重跑 | 与现场反复重跑有关，但不解决“自动取代旧 run / 预检预算”问题 |
| `agreement`（2026-12-15 DECISION-LOG，尚未列 TODO） | 已实现代码入口 | 设计约定：`space` / `assembly` / `scope` / `decisions`，含 `scope.inEvidence` / `notPromised` / `profiles` | 提供“证据范围与工艺选择”的上游声明；E0 消费它，不另造 scope。它不是证据检查，也不替代 TODO 项 |

### 7.2 直接方案：Evidence Core v1（交付证据基础结构）— P0 候选

**上一版候选的共同问题：** 工艺声明、预检预算、profile 审批、run 清理、scope 配置，都是“让现有门禁继续各自判断时少出错”的补丁，没有改变一个事实——插件至今没有把“证据”当作第一类对象。

**根因：** `verify`、`deliver-plan`、`delivery-audit`、`preflight`、`present` 各自从 `runs + sourceVersionIds + claims + exceptions` 推导“什么算新鲜、覆盖了什么”。各模块对版本集、scope、process/profile、异常的处理不同，于是出现了：

- motion run 含 stock 版本被判 stale（发电机 2 条、涡扇 1 条）；
- 两个 assembly run 被 `plan.assembly-states` 判冲突，要人工清理；
- 49 件随组、核心 21 件、完整 56 件 BOM 都没有统一的覆盖表示；
- preflight 不信任已有的 assembly pass，自己重跑又在 60 秒超时；
- 38 次 retire 与 60 个 active run 主要是在维护这个隐式推导。

**直接解法：** 把证据显式化，五个门禁只读取同一个派生解析结果。它不是新的状态机或第二真相。

| 原语 | 从哪里来 | 必须携带 | 作用 |
|---|---|---|---|
| **Obligation 证据义务** | manifest 的接口/路径/零件、`claims.json`、`agreement.scope`、制造角色/工艺/profile、review 规则 | 稳定 id、主体（scope、版本集、接口/零件）、判据（process / profile hash、checker 种类/版本）、是否 required | 回答“必须证明什么” |
| **Witness 证据见证** | 每次 run/check 完成时归一化（旧 run 用 legacy adapter） | `proves`（覆盖哪些义务）、`dependsOn`（所需版本、profile hash、checker 版本/哈希、manifest/agreement revision）、结果 | 回答“哪次结果证明了它、在什么输入下有效” |
| **Resolver 覆盖解析器** | 契约 + agreement + claims + 工艺/profile + review + runs | 每个义务的状态 `covered / failed / stale / missing / handoff / waived` + witness + 原因 | 唯一判定处；五门禁只做投影 |
| **Closure 交付闭包** | resolver 的 required obligations | 每项都有合格 witness；handoff 与豁免显式列出 | `present` 只检查闭包；回执记录 snapshot hash + obligation→witness 列表 |

- `agreement.json`（2026-12-15 DECISION-LOG 已落，代码入口 [`agreement.ts`](../dsh-cad-harness/src/host/agreement.ts)）的 `scope.inEvidence / notPromised / profiles` 直接作为义务来源；不再另造 scope。工艺/profile 是义务的判据，不是各门禁的临时查表。
- 覆盖按**义务主体**判断，而不是“run 引用的版本全集必须相等”：motion 可以额外引用当前 stock 版本而不 stale；被验证的版本、profile、checker 实现或判据变化才 stale。多个 witness 由 resolver 按确定规则给出等价集合或优先 witness，不再由 agent 手工 retire 来消除 `assembly-states`。
- `preflight` 只对 `missing` 义务发起检查；已有 fresh assembly witness 直接复用。这是证据层的直接收益，不是单独把 60 秒预算调大。
- `present` 回执记录 evidence snapshot hash、scope 和 required obligation→witness 列表；之后可重放闭合条件，不依赖“当前” run 目录。

**不做什么：** 不是新的状态文件、工作流、数据库或 UI；不是第二个 claim 系统；不替代 agreement/claims/manifest/runs；不把未校准 profile 变成校准，也不让检查器变快。义务和状态都从既有声明与 run 派生。

**建议 TODO 形态：** 新增一条 **E0（P0）**，分三个可独立验收的切片：

| 切片 | 内容 | 可证伪出口 |
|---|---|---|
| **E0a** 统一解析器 | 实现 obligations / witness 归一化与 resolver；audit / plan / verify 先共用；把现有 freshness、scope 判断移入 | 现有三例与既有 accept 上，除已知误报外判定不变；motion 引用当前 stock 版本不再报 stale；plan / audit / verify 对同一义务给同一结论；`r031` / `r076` / `r044` 经 legacy adapter 可回放 |
| **E0b** 义务 / 范围 / 判据 | 从 manifest、claims、agreement.scope、process/profile 派生义务；core/full、BOM-only、handoff；profile/checker 指纹 | 核心 21 / 完整 56 与 BOM-only 显式覆盖；换 profile、检查器实现或判据后证据失效；自定义工艺产生显式 partial/handoff，无需改 harness |
| **E0c** 生命周期与回执 | 由 witness deps 自动 supersede/stale；retire 仅作人工撤回；present 记录闭包快照；preflight 复用 fresh witness | 新版本/新判据后无需手工清旧 run；多个 assembly witness 有唯一解析；preflight 不再重复跑已有 fresh assembly；回执可用同输入重算出同一证据快照 |

验收夹具（`accept-evidence-core` 一类）：stock 版本、profile 更换、两个 assembly witness、core/full scope、BOM-only、handoff、receipt 快照、三例回放。

**实现落点（现行代码）：** run 记录写入在 [`runs.ts`](../dsh-cad-harness/src/host/runs.ts)（`sourceVersionIds` 已在此收口，witness 字段从这里开始记录）；义务派生与 resolver 建议落在独立的 `src/host/evidence/`；投影改造点是 [`deliver-plan.ts`](../dsh-cad-harness/src/host/deliver-plan.ts)、[`delivery-audit.ts`](../dsh-cad-harness/src/host/delivery-audit.ts)、[`preflight.ts`](../dsh-cad-harness/src/host/preflight.ts)、[`deliver-present.ts`](../dsh-cad-harness/src/host/deliver-present.ts) 与 `verify/`；旧 run 的兼容层只做归一化，不再保留一套独立的“当前集相等”判定。

### 7.3 原候选与 E0 的关系

| 上一版的候选 | 与 E0 的关系 |
|---|---|
| **项目级工艺声明与目录扩展** | 降为 E0b 的输入/判据：`agreement.scope.profiles` 已有位置，需补 process → 方法/evaluator/handoff 绑定；不能用 `check_printability` + 六方向可达冒充 5 轴能力 |
| **preflight 预算与装配检查性能** | E0c 复用 fresh witness 后，“重复预检”直接消失；检查器本身在 55–56 件上的速度、内存与异步进度仍是独立性能项，按 E0a 后实测数据决定是否立项 |
| **profile 来源 / 校准 / 降门槛审批** | E0b 的 witness 判据携带 profile hash 和来源，profile 改变即证据失效；校准与政策本身仍属 L2/L4/L5 的标定路线，但证据层不能再让“换本地 profile”无声保持 pass |
| **验证范围 / core vs 完整 BOM / BOM-only / 临时测试 manifest** | scope/BOM-only 并入 E0b；临时测试 manifest 与变体若仍有真实需求，保留为独立小项 |
| **stock version set、自动 supersede / 清理、retire** | 作为 E0a/E0c 的验收场景；不再单独立项 |
| **P2-10 NaN / `axis` / 摘要诊断** | 属于 P2-10 的回归与可发现性补丁，独立于证据层 |
| **插件热重载、只读管理权限、可观测性** | 独立 P2（DSH core），不属于证据层 |

### 7.4 建议的下一阶段顺序

1. **立 E0（P0），先做 E0a。** 不要再只修 stock motion 误报、`plan.assembly-states` 或 retire 噪声；它们应成为 E0a 的首批验收用例。E0a 是唯一能确认“同一输入、五处判定一致”的切片。
2. **E0b 接入已存在的 `agreement.scope` 与 claims/manifest。** 这一步完成后，项目级工艺声明、profile 判据、core/full scope、BOM-only 不再是各自为政的选项，而是同一组义务。
3. **E0c 做生命周期与交付回执。** 自动 supersede/stale、preflight 复用、present 证据闭包快照是直接的交付结果；有真实性能缺口时再补异步进度。
4. **独立旁支并行：** P2-10 的 NaN/`axis` 回归与摘要；插件热重载与只读权限（DSH core）。它们不应阻塞证据层的设计。
5. **发布线保持分离：** E0 不应被塞进 0.2.1 的 17 项发布门禁；当前未闭项仍是 Q1 签收、Q4/Q5 签收、Q6 发布工程。若下一阶段先发版，E0 作为下一版插件基础结构推进；不要把 E0 做成发版前的临时补丁。

## 8. 已遇到的问题与未决

- 三条会话并发，时间数字共享 CPU/模型服务，不能当成单项目独立耗时。
- 涡扇会话最后在 `plugin_manager` 权限请求被拒后中断；其 `process-catalog.ts` 修改与构建仍在工作区，未经测试/重载验证。报告的“最终状态”是该截点状态。
- `TODO.md` 中 P2-10 仍写 partial（契约已收口 2026-12-14，收尾在 closeout 文档）；本次按两个文件共同判断，不修改其状态。
- 本次未把候选事项写入 `docs/dev/TODO.md`，也没有修改插件源码，未重新运行三个示例的检查；工作区里 `dsh-cad-harness/src/host/process-catalog.ts` 的修改来自涡扇会话，仍未提交且未经重载验证。报告中的数字来自已有会话与产物。E0 是收到用户反馈后补入的直接方案候选；尚未作为 TODO 项登记。
- 核对时还发现 `TODO.md` §0 的“顺序”仍列着 U20、U21、U11、U19、F1；这些在 §0.1/§1 已标为已收口。按 TODO §7 的“完成后删除该行”纪律，建议下次维护 TODO 时同步顺序段（本次未改）。

## 9. 产物与复现

**文件：**

- 本报告：`experiments/20261215_three_examples_plugin_stage_report.md`
- 统计脚本：[`experiments/scripts/20261215_three_examples_stats.py`](scripts/20261215_three_examples_stats.py)
- 统计输出：[`experiments/artifacts/20261215_three_examples/summary.json`](artifacts/20261215_three_examples/summary.json)
- 原始会话日志：`~/.dsh/sessions/--home-songsenand-Project-ToyMarker--/session-<sessionId>/session.v4.jsonl.zstd`
  - 涡扇：`747a5985-1535-4e25-85a1-803a903e56df`
  - 发电机：`339292c5-49c6-4735-ba40-ff98cb2c126e`
  - 减速器：`0effb7ae-76af-463f-a8ee-a99fe4e9fced`

**重算命令：**

```bash
cd /home/songsenand/Project/ToyMarker
python3 experiments/scripts/20261215_three_examples_stats.py \
  --out experiments/artifacts/20261215_three_examples/summary.json
```

脚本按文件内的 `cutoffSeq` 冻结会话事件（涡扇 3882、发电机 2968、减速器 2719），因此会话后续继续不会改变本阶段报告数字；需要更新阶段时改 `cutoffSeq` 再跑。脚本只使用 Python 标准库与系统 `zstd`。

**主要证据入口：**

- [涡扇 README](../examples-next/turbofan-cutaway/README.md)（r031、r032、r022、r024 与制造交接）
- [发电机 README](../examples-next/hand-crank-generator/README.md)（r041、r044、r076、本地 profile）
- [减速器 README](../examples-next/planetary-reducer/README.md)（r016、r017、r044、r047、未验证清单）
- [`docs/dev/TODO.md`](../docs/dev/TODO.md)（P2-10、L2/L4/L5、Q1/C1–C5、G1–G3、E1、U14）
- [`docs/dev/INSERT-PATH-CLOSEOUT-2026-12-14.md`](../docs/dev/INSERT-PATH-CLOSEOUT-2026-12-14.md)（P2-10 已收口项与剩余项）
- [`docs/llm/processes.md`](../docs/llm/processes.md)（工艺目录与 handoff）
- [`docs/DECISION-LOG.md`](../docs/DECISION-LOG.md)（2026-11-12 工艺目录、2026-12-10 stock/role 与范围决策）

## 10. 结论

三次实现证明了几何、装配和运动检查能力已经足够完成主体设计，但**插件的下一条主线不是新增几何检查器，而是把工艺、验证范围和证据生命周期变成项目可配置、可解释、可自动收口的流程**。最迫近的两个修复是 stock-aware motion 版本集与 `axisWorld` NaN；最高价值的两个新方向是项目级工艺声明，以及 preflight/装配检查的规模与预算。现有 P2-10 的子装配与见证能力已经具备，下一阶段应把它们用起来、测起来，而不是重做。


## 11. 2026-12-16 实施记录：E0a 第一切片

**状态：** 已实现并验证；未提交、未 push/tag/publish（发布等待另一次会话结束后再确认）。设计决策见 [`docs/DECISION-LOG.md`](../docs/DECISION-LOG.md) 2026-12-16；TODO 见 [`docs/dev/TODO.md`](../docs/dev/TODO.md) E0a–E0c。

### 11.1 已落

1. 新增只读证据核心 [`dsh-cad-harness/src/host/evidence/`](../dsh-cad-harness/src/host/evidence/)：
   - `obligations.ts`：从 `claims.json` 与 manifest interfaces 派生 obligations；manufacturability 暂按声明版本展开，process/profile 判据留到 E0b；
   - `witness.ts`：把 run 归一化为 witness，按版本取代集标记 stale；
   - `resolve.ts`：单一 resolver，claim/interface 共用；interface 读 assembly-check report 的逐接口结果，motion-clearance 带上 cited motion run；
   - `versions.ts` / `load.ts`：共享 superseded 版本计算与只读加载；不带状态文件。
2. 覆盖语义显式化：`all` 要求必选版本被引用、允许额外当前 stock；`exact` 用于显式 `versionIds`；`any` 用于机构演练子集。witness 只因引用真的 superseded/retired 版本而 stale，current stock 不再误伤。
3. 接入：`deliver-plan` 的 claims 与 interfaces、`verify` 的 `checkClaim` 与 interface ledger。audit 的 claims/scope、process/manufacturability、`present` 闭包、`preflight` 复用仍在 E0a 剩余 / E0b–c。
4. 验收：新增 `scripts/accept-evidence-core.mjs`（进 `accept` / `accept:preview`），`accept-interface-ledger` 增补 stock 场景；`package.json` 增加 `accept:evidence-core`。

### 11.2 观测

- `accept-evidence-core` **18/18**；`accept-interface-ledger` **28/28**；`accept-plan-verdict` 14/14；`accept-retired-runs` 16/16；`accept-delivery-audit` 49/49；`accept-verify` 102/102；`tsc --noEmit` 通过。
- 三例真实接口 ledger（修复前全部 `fresh=false`、所有接口 `unproven`）：
  - 手摇发电机：`r076`，fresh，21/21 pass；
  - 涡扇：`r031`，fresh，56/56 pass；
  - 行星减速器：`r060`，fresh，39/39 pass。
- 直接原因：旧 `latestForSet`/interface ledger 将“当前制造件集”与 run 的全部引用做等值/包含判定；三个 assembly-check 都引用了当前 stock 版本。新 resolver 按“义务必选版本 ⊆ witness 版本 + 额外当前版本”解释，且只在引用 superseded 版本时判 stale。
- 另一个由统一 resolver 暴露的既有不一致（不是 stock 误报）：行星减速器的 assembly claim 显式写了 `runId: r044` 和 9 个 `versionIds`，但 r044 实际引用 15 个版本。旧 plan 忽略 claim 的显式 scope，仍显示通过；新 plan 按“显式 versionIds 是精确请求”的既有语义，C:3 变为 `unobserved`。这与 `checkClaim` 的代码语义一致；要恢复通过，应把该 claim 的 versionIds 改成完整 15 版，或去掉显式 scope 让 resolver 按当前制造件范围判定，而不是让 resolver 放宽精确请求。

### 11.3 未做 / 下一步

- E0b：消费 `agreement.scope` 的 core/full、BOM-only、handoff；process/profile/checker 指纹；新 run 写 `proves` / `dependsOn`；旧 run legacy adapter。
- E0c：由 witness 依赖自动 supersede/stale；retire 只作人工撤回；`present` closure snapshot；结构化 waiver；只读 evidence inspection；`preflight` 复用 fresh assembly witness。
- `delivery-audit` 的 claim/scope 迁移还需要先对齐它现有的“任一最新版本 + motion 完整覆盖”的较低层语义，避免把 audit 的 existence 检查直接替换成 plan/verify 的完整覆盖。
- 发布号按 12-16 的 TODO 口径准备 `0.2.2-preview.1`；准生产稳定版继续推后。未执行任何 push、tag、npm publish。

## 12. 2026-12-16 第二轮：交付回执携带 Evidence closure snapshot

**状态：** E0c 的 receipt 快照部分已落；仍未提交、未 push/tag/publish。决策见 [`docs/DECISION-LOG.md`](../docs/DECISION-LOG.md) 2026-12-16「交付回执携带 Evidence closure snapshot」。

### 12.1 已落

- `DeliveryReceipt` 新增 `closure`（可选）：由 `src/host/evidence/closure.ts` 从同一 resolver 派生，记录声明 scope（fabricated / assembly / superseded 版本集与 manifest / contract / claims hash）、`required` obligation → witness 列表、`closed / open / empty` 与 `contextHash` / `snapshotHash`。
- `writeDeliveryReceipt` 在 receipt 的 revision 仍是当前 `deliveryRevision()` 时附带 snapshot；closure 计算失败不影响已经成功的交付动作。旧回执没有该字段仍可读。
- `replayEvidenceClosure` 用同输入重算并比较 snapshot hash，为后续回放/preflight 复用留接口。
- 该快照不改变 `computeDeliveryState` 的 ready/blocked 判定，也不是新的 gate 或第二份状态文件。

### 12.2 观测

- 新增 7 条 `accept-evidence-core` 断言：covered claim 关闭、missing 打开、context/snapshot hash 跨重算稳定、receipt 携带 snapshot、replay 匹配。现在 `accept-evidence-core` **25/25**。
- `accept-delivery-gate` **44/44**、`accept-present-channel` **14/14**、`tsc --noEmit` 通过。
- 空项目 receipt 的 closure 为 `empty`（无 required 义务）；合成 covered/missing 声明分别得到 `closed` / `open`。这些验证的是投影正确性，不是新门禁行为。

### 12.3 未做 / 下一步

- 把 closure 收成 `present` 的硬门或解释型例外，仍待 E0c；`preflight` 复用 fresh assembly witness 仍未做。
- `delivery-audit` 的 claims/scope 迁移、process/manufacturability obligations、agreement.scope 的 core/full、BOM-only/handoff、profile/checker 指纹与 witness provenance 写入仍待 E0a 余项 / E0b。

## 13. 2026-12-16 第三轮：run 提交写入 witness provenance，closure 绑定 witness 前提

**状态：** E0b 的 witness provenance 基础已落；仍未提交、未 push/tag/publish。

### 13.1 已落

- `RunProduct` 增加可选 `witness`：`{ schemaVersion, proves?, dependsOn }`。`dependsOn` 记录 versions、profiles（id/hash/source）、checker（kind/version/hash）、manifest（revision/hash/contractHash）、agreement（revision）、requestHash、options。
- `RunWriter.commit` 接受可选的 provenance 输入，并总是写基础块：versions 默认 `sourceVersionIds`，checker.kind 默认 run kind；调用方可补 profile/checker/manifest/agreement/请求前提。
- 旧 run 没有 `witness` 时由 `toEvidenceWitness` 用 sourceVersionIds + kind 归一化出同形 `dependsOn`；不改历史文件。
- `EvidenceWitness` 中声明式 `proves`（`declaredProves`）与 resolver 派生的 `proves` 分开；resolver 仍是覆盖判断的权威。
- `EvidenceClosure` 增加去重 selected witness 及其 `dependsOn`；`snapshotHash` 使用稳定键序把 witness premise 绑进去，profile dependency 改变会改变台账 hash。

### 13.2 观测

- `accept-evidence-core` 现为 **31/31**：新增 witness provenance 归一化、legacy run 归一化、commit 后 `readRun` 保留 witness、closure 携带 witness/dependsOn、改 profile premise 后 snapshot hash 变化。
- 回归：`accept-run-index`、`accept-products-wire`、`accept-products-store`、`accept-tool-output`、`accept-tool-contracts`、`accept-plan-verdict`、`accept-retired-runs`、`accept-verify`、`accept-interface-ledger`、`accept-delivery-audit`、`accept-delivery-gate`、`accept-present-channel` 全绿；`tsc --noEmit` 通过。
- 三个示例的接口 ledger 结果不变：r076 21/21、r031 56/56、r060 39/39 fresh。

### 13.3 未做 / 下一步

- 还没有工具调用方在 commit 时填 profile/checker/manifest/agreement 前提；因此“换 profile 或检查器后证据失效”尚未在门禁层成立，只在 schema/normalize/snapshot hash 层成立。
- `delivery-audit` claims/scope、`agreement.scope` 的 core/full 与 BOM-only/handoff、process/manufacturability obligations、`present` 把 closure 收成硬门、`preflight` 复用与结构化 waiver 仍待。

## 14. 2026-12-16 第四轮：调用方写入前提，旧 report 补全 witness provenance

**状态：** E0b witness provenance 从 schema 推进到可用的调用方与旧语料回填；仍未提交、未 push/tag/publish。

### 14.1 已落

- `screenVersionJob` 的 printability commit 现在写入 `witness.dependsOn.profiles`（profileId + profileHash）和 `profileSource` options。之后改 profile 文件时，新的 run 与旧 run 的 premise 可以被比较。
- `runAssemblyCheckJob` 的 assembly-check commit 写入 `witness.dependsOn.manifest`（manifest hash、contractRevision、contractHash）；报告指针与 run 内的 witness 使用同一 premise。
- `buildEvidenceIndex` 在选中 witness 后读取其 report，把旧 run 的 report profiles / manifest / contract 信息补进 witness；旧 run 不必改文件。未提供 report reader 或 report 缺失时保持基本版本/kind 默认。
- closure 的去重 witness 与 snapshot hash 使用这些补全后的 premise。`accept-evidence-core` 新增“旧 report premise 补全”断言，现为 **32/32**。

### 14.2 观测

- `accept-evidence-core` **32/32**；同一轮回归：`accept-interface-ledger`、`accept-verify`、`accept-delivery-audit`、`accept-delivery-gate`、`accept-present-channel`、`accept-preflight`、`accept-plan-verdict`、`accept-retired-runs`、`accept-run-index`、`accept-products-wire`、`accept-products-store`、`accept-tool-output`、`accept-tool-contracts` 全绿；`tsc --noEmit` 通过。
- 尚未在真实三例上重新跑 printability/assembly-check 来观察新的 persisted premise；现有三个示例 run 仍是旧文件，由 report adapter 在读取时补全。

### 14.3 未做 / 下一步

- `agreement.scope` 的 core/full、BOM-only/handoff 仍在等待语义落定（领域字符串 vs part 名单）。
- 还没有“当前 profile/checker 前提与 witness 比较后判定旧证据失效”的判据；本步只保证前提被记录与随快照绑定。
- `delivery-audit` claims/scope 迁移、`present` closure 硬门、结构化 waiver、`preflight` 复用仍未做。

## 15. 2026-12-16 第五轮：scope / roles / BOM-only 成为显式读模型

**状态：** E0b 的 stock/role/BOM-only scope 表示已落；agreement.scope 的 core/full 与 handoff 语义、当前 profile 判据仍未做。仍未提交、未 push/tag/publish。

### 15.1 已落

- `EvidenceContext` / `EvidenceClosureScope` 增加 `stockVersionIds` 与 `bomOnlyPartIds`：
  - assembly 节点上 `source=stock` 或 `role=purchased|reference` 的版本进入 stock 集合；`partRoleOf` 非 `printed` 的 parts-store 版本也进入 stock 集合。
  - 没有 version 的 part 节点（BOM-only）只进 `bomOnlyPartIds`，不产生几何义务。
  - fabricated 集合 = 当前 assembly 声明中非 stock 的版本，并排除上述 role-exempt 版本。
- `loadEvidenceIndex` 从 manifest / versions / parts 计算这些集合；closure、snapshot hash 与 receipt 都携带它们。assembly 接口义务仍要求全部 versioned 端点，所以 stock 版本可被接口检查，但不算制件。
- `accept-evidence-core` 新增两个断言：临时 manifest 中 fabricated v1 / stock vs / BOM-only b 的分离，以及 closure 原样携带 scope 且不凭空造出 required 义务。现为 **34/34**。

### 15.2 观测

- `accept-evidence-core` **34/34**；回归：`accept-interface-ledger`、`accept-verify`、`accept-delivery-audit`、`accept-delivery-gate`、`accept-present-channel`、`accept-plan-verdict`、`accept-retired-runs`、`accept-run-index`、`accept-products-wire`、`accept-products-store`、`accept-tool-output`、`accept-tool-contracts`、`accept-preflight` 通过；`tsc --noEmit` 通过。
- 三例真实 closure：发电机 `closed`（24 required，0 open；20 stock 版本、14 BOM-only 节点）；涡扇 `closed`（68 required，0 open；9 stock 版本、0 BOM-only）；减速器 `open`（42 required，1 open；11 stock 版本、0 BOM-only），open 是既有的 claim:3 显式 scope 窄于 r044 的 15 版本。

### 15.3 未做 / 下一步

- `agreement.scope` 本身仍未消费：`inEvidence` / `notPromised` 的文档与例子仍分别暗示 domain 与 part/BOM；需要在这个语义确定后派生 core/full、handoff 与 waiver。
- 已记录的 profile/checker provenance 尚未与当前 profile/checker 判据比对来让旧证据失效；这仍是 E0b 的核心余项。
- `delivery-audit` claims/scope 迁移、`present` closure 硬门、结构化 waiver、`preflight` 复用仍未做。

## 16. 2026-12-16 第六轮：profile 内容哈希成为 witness 的当前判据

**状态：** E0b 的 process-profile criteria 在证据核心/closure 层已成立；尚未接入 plan/audit 的制造行（P 行/claim 投影）。仍未提交、未 push/tag/publish。

### 16.1 已落

- `resolveProcessProfiles` 从 `tools.ts` 抽到共享模块 `src/host/process-profiles.ts`（tools 重新导出，保持测试与调用兼容）；证据层可以在不关闭工具注册循环的情况下解析当前 profile。
- 新增 `src/host/evidence/profiles.ts`：
  - 对 printability witness，旧语料从 report.json 读取 profileId/profileHash，新 run 直接使用 witness.dependsOn.profiles；
  - 按项目 `profiles/`、`cad-data/profiles/` 与内建 `schemas/examples/` 解析当前 profile，重算 `profileHash`；
  - 记录的 hash 与当前不同的 witness 标 `staleProfileIds`，resolver 的 freshness 将其视为 stale，不再作为可选 witness；
  - 解析不到的 inline/已删 profile id 不误判为 stale（缺少可验证前提，不冒充改变）。
- `EvidenceWitness` / `EvidenceClosureWitness` 携带 `staleProfileIds`；closure snapshot hash 随 witness 前提变化而变化。
- `accept-evidence-core` 新增 profile criteria 四条断言（解析内建 profile、改 premise 后 witness/义务 stale、匹配当前 hash 仍 covered），现为 **38/38**。

### 16.2 观测

- `accept-evidence-core` **38/38**；`accept-plugin-issues`（既有 `resolveProcessProfiles` import 兼容）通过；`accept-interface-ledger`、`accept-verify`、`accept-delivery-audit`、`accept-delivery-gate`、`accept-present-channel`、`accept-plan-verdict`、`accept-retired-runs`、`accept-run-index` 通过；`tsc --noEmit` 通过。
- `accept-process-profiles` 仍失败在 `schemas/examples/xlb.fluid-solver.json` 被当作 process profile 校验；该文件由既有提交引入、不属于本次改动，未修改。
- 三例真实 closure 结果不变：generator closed（24 required，20 stock/14 BOM-only 节点）、turbofan closed（68 required，9 stock）、reducer open（42 required，1 个既有 claim:3 scope/payload 不匹配）。当前三例使用的内建/项目 profile hash 与 run report 一致，未被判 stale。

### 16.3 未做 / 下一步

- profile/checker 判据还没有进入 plan 的 P 行、audit 的 claim loop 与 verify 的同步 `checkClaim` 路径；因此“换 profile 后交付门拦得住”尚未在三处成立。
- checker version/hash 前提与 `agreement.scope`（core/full、handoff）仍未定/未消费；`delivery-audit` 的 claims/scope 迁移、`present` closure 硬门、waiver、`preflight` 复用仍未做。

## 17. 2026-12-16 第七轮：profile 判据进入 plan P 行与 audit claim freshness

**状态：** process-profile criteria 已从 Evidence Core 投影到 plan 和 audit 两个门；verify 的 make observer / 同步 `checkClaim` 仍是缺口。仍未提交、未 push/tag/publish。

### 17.1 已落

- 新增 gate adapter `staleProfileRunIds`（`src/host/evidence/profiles.ts`）：对原始 runs 复用同一套 report-profile 补全与当前 profile hash 比较。
- `deliver-plan.ts` 的 printability P 行不再选取 profile hash 已变的 run；若只有旧 premise 的 run，P 行保持 `unobserved`，why 指名 run 和变化的 profile，next 要求按当前 profile 重跑。由 P 行派生的 manufacturability claim 随之为 `unobserved`。
- `delivery-audit.ts` 计算 profile-stale run 集合；freshRuns 排除它们，因此 manufacturing claim 会少掉这部分证据。audit 同时新增 `profile-premise-stale`（warn），列出变化的 run/profile，避免“悄悄不新鲜”。
- 三例当前 profile hash 与 run report 一致，plan/audit 判定不变。

### 17.2 验证

- `accept-evidence-core` 现为 **42/42**：新增临时项目（profile 旧 hash 的 printability run）：plan P 行 unobserved、manufacturability C 行继承 unobserved、audit 报 `profile-premise-stale`、带 manufacturability claim 时 audit 给 blocked `claim-without-evidence`（missing A）。
- 既有回归：`accept-interface-ledger`、`accept-verify`、`accept-delivery-audit`、`accept-delivery-gate`、`accept-present-channel`、`accept-plan-verdict`、`accept-retired-runs`、`accept-plugin-issues`、`accept-run-index` 与 `tsc --noEmit` 通过。`accept-process-profiles` 的既有 `xlb.fluid-solver.json` 失败不变。

### 17.3 未做 / 下一步

- verify 的 make observer 仍只按报告 profileId 选择 run，未比较当前 hash；同步 `checkClaim` 也没有 profile premise（本次只保留了 async 完整索引的判据）。
- `agreement.scope` 的 core/full/handoff 仍未消费；checker version/hash 前提、`delivery-audit` 的整体 claims/scope 迁移、`present` closure 硬门、waiver 与 `preflight` 复用仍待。

## 18. 2026-12-16 第八轮：verify 同步 claim check 也读 profile premise

**状态：** profile criteria 已进入 verify 的显式 claim 路径；make observer 仍未接入。仍未提交、未 push/tag/publish。

### 18.1 已落

- `resolveClaimsEvidence` 接受可选的 `staleProfileRunIds` 映射，在构造 witness 时把 run 标 `staleProfileIds`。这样同步路径可以复用同一 freshness resolver，而不用在 checkClaim 内做异步文件 I/O。
- `checkClaim` 的选项新增 `profileStaleRunIds`；`verify/rows.ts` 在 claim 循环前对 run list 预计算 profile-stale 映射（同一 `staleProfileRunIds` helper），把它传给同步 checkClaim。
- 一个显式 `runId` 的 claim 如果引用的 printability run 的 profile 内容已变化，`checkClaim` 返回 `ok:false / code:claim-run-stale`，verify 的 delivery 行显示“recorded content hash is no longer current”。

### 18.2 验证

- `accept-evidence-core` 现为 **43/43**：新增 verify 端到端断言——profile 旧 hash 的显式 manufacturability run 在 verify 的 delivery 行被拒绝，missing 原因为 `recorded content hash is no longer current`。
- `accept-verify`（102 项）、`accept-plan-verdict`、`accept-interface-ledger`、`accept-delivery-audit`、`accept-delivery-gate`、`accept-present-channel`、`accept-retired-runs` 与 `tsc --noEmit` 通过。

### 18.3 未做 / 下一步

- verify 的 make observer 仍只按 report profileId 选择 printability run，没有比较当前 profile hash；它属于后续 make/ledger 重构范围。
- `agreement.scope` 的 core/full/handoff、checker version/hash 前提、`delivery-audit` 的整体 claims/scope 迁移、`present` closure 硬门、waiver 与 `preflight` 复用仍未做。

## 19. 2026-12-16 第九轮：delivery-audit 的 claim loop 接入同一个 resolver

**状态：** audit 声明 claim 的存在性判断不再使用自己独立的 `freshOfKind` / `freshPassCovered` 决策；verify-scope requirements 尚未迁移。仍未提交、未 push/tag/publish。

### 19.1 已落

- `buildEvidenceIndex` 接受可选的 `obligations`（由调用方提供时替代声明派生集）；obligation 新增 `requiresPass`，resolver 对非显式 witness 过滤 `status !== pass`，显式引用非 PASS 则返回 `claim-run-not-pass`。它们让“run 是否存在”的 audit 语义和“必需 PASS”的 motion 语义交给同一个 resolver。
- `delivery-audit` 在 claim loop 前构造 audit obligations：每个非 manufacturability claim 以全部 newest versions 为 `versionIds`、`versionMode:'any'`；motion claim 加 `requiresPass`。候选 runs 去掉 failed，并按既有的 `motionCoverage` 预过滤 motion-kind runs，coverage 语义不变。
- audit 使用这些 obligations 调 `buildEvidenceIndex`，claim 是否被支撑由 resolution 的 `covered/inconclusive/failed`（非 missing/stale）决定；存在性判断仍不升级为 plan 的全量覆盖，motion 仍要求 PASS+coverage。旧 helper 保留给 verify-scope requirements 使用。
- 因为 `evidence/obligations.ts` 依赖 `delivery-audit.ts` 中的 `CLAIM_EVIDENCE`，audit 对 resolver 采用函数内 dynamic import 以避免模块初始化循环；模块边界在注释中说明。

### 19.2 验证

- `accept-evidence-core` 仍为 **43/43**；`accept-delivery-audit`（49 项，真实 microscope5 基准）、`accept-retired-runs`、`accept-plan-verdict`、`accept-verify`、`accept-interface-ledger`、`accept-delivery-gate`、`accept-present-channel` 与 `tsc --noEmit` 全绿。
- 现有 audit 的三例/真实语料基准没有变化：迁移保留 existence 阈值、motion coverage 和失败 run 过滤。

### 19.3 未做 / 下一步

- audit 的 verify-scope requirements 仍直接用 `freshOfKind`/`freshPassCovered`，因此 audit 内部还没有完全只剩一个 resolver 调用点。
- `agreement.scope` 的 core/full/handoff、checker version/hash、verify make observer、`present` closure 硬门、waiver 与 `preflight` 复用仍未做。

## 20. 2026-12-16 第十轮：audit 的 verify-scope requirements 也改由 obligations 判定

**状态：** `delivery-audit` 的 claim 与 verify-scope 证据存在性/通过性判断均已使用 Evidence Core resolver；`freshPassCovered` 已删除，`freshOfKind` 只剩 coverage 文案用途。仍未提交、未 push/tag/publish。

### 20.1 已落

- audit 把由 `brief.verify` / 运动学接口派生、且属于 `ENFORCED`（motion/strength/flow/retention）的 scope 也写成 obligations：`source:'manifest'`、`versionIds` 为全部 newest versions、`versionMode:'any'`、`requiresPass:true`。原 `freshPassCovered` 的 PASS+motion coverage 语义通过 obligation 与调用端 motion 预过滤保留。
- 这些 scope obligations 与 claim obligations 合并成一次 `buildEvidenceIndex` 调用；scope 的 blocked 文案仍保留原诊断（用 `freshOfKind` 数量说明“有 motion run 但不是 PASS+coverage”），判定本身来自 resolution。
- 删除了已无决策用途的 `freshPassCovered`；`freshOfKind` 仅服务该文案。
- 真实语料中的 scope 判定未升级：仍要求 PASS；claim 仍是 existence。 

### 20.2 验证

- `accept-evidence-core` 43/43；`accept-delivery-audit` 49 项（microscope5 基准）、`accept-retired-runs`、`accept-plan-verdict`、`accept-verify`、`accept-interface-ledger`、`accept-delivery-gate`、`accept-present-channel` 与 `tsc --noEmit` 全绿。

### 20.3 未做 / 下一步

- `partsMissingManufacturability` 仍按 run kind 直接判断，process/manufacturability obligations 尚未由 Evidence Core 派生。
- `agreement.scope` 的 core/full/handoff、checker version/hash、verify make observer、`present` closure 硬门、waiver 与 `preflight` 复用仍未做。

## 21. 2026-12-16 第十一轮：audit 的 manufacturability floor 也由 obligations 判定

**状态：** audit 的 `partsMissingManufacturability` 不再扫描 `freshRuns`；claim、verify-scope、manufacturing floor 三类义务都进入同一个 Evidence Core 索引。仍未提交、未 push/tag/publish。

### 21.1 已落

- 新增 `manufacturingTargets`（each part 的 newest version，排除 role 非 printed 与 stock）和每个目标一条 `make:<pid>` obligation：`checkKinds = MANUFACTURING_RUN_KINDS`、`versionIds = [newest]`、`versionMode:'all'`、非失败 run、无 profile 特化，保留 audit 原有的 generic manufacturing floor。
- `partsMissingManufacturability` 由这些 obligation 的 resolution 得到；旧的本地 `freshRuns.some(...)` 判断删除。audit 的 claim/manufacturability scope 继续使用同一 index。
- 这不是 per-process evaluator obligation：audit 仍只要求“任意 manufacturing run 覆盖该 newest”，具体工艺/判据仍由 plan 的 P 行负责；因此“audit floor 已入核心”不等于“process criterion 已完整”。

### 21.2 验证

- `accept-evidence-core` 43/43；`accept-delivery-audit` 49 项（microscope5 基准）、`accept-retired-runs`、`accept-plan-verdict`、`accept-verify`、`accept-interface-ledger`、`accept-delivery-gate`、`accept-present-channel` 与 `tsc --noEmit` 全绿。
- 暂时无新增 acceptance 断言；原有 delivery-audit 的 manufacturability 基准保持。

### 21.3 未做 / 下一步

- per-process evaluator/profile obligations 与 custom process handoff；`agreement.scope`；checker version/hash；verify make observer；`present` closure 硬门、waiver、preflight 复用。

## 22. 2026-12-16 第十二轮：三例 closure 回归进入可执行验收

**状态：** 三例（examples-next: hand-crank-generator / turbofan-cutaway / planetary-reducer）现在有一条可重复的 closure acceptance，不再只有手工观测。仍未提交、未 push/tag/publish。

### 22.1 已落

- 新增 [`scripts/accept-three-examples.mjs`](../dsh-cad-harness/scripts/accept-three-examples.mjs) 与 npm 脚本 `accept:three-examples`；并挂到 `accept:extended` 末尾。
- 脚本直接对三例调用 `loadEvidenceIndex` + `closureFromIndex`，断言：
  - generator：`closed`，required 24 / open 0，stock 20、BOM-only 14；
  - turbofan：`closed`，required 68 / open 0，stock 9、BOM-only 0；
  - reducer：`open`，required 42 / open 1，其中 `claim:3` 仍为 stale（witness r044），stock 11、BOM-only 0。
- 三例目录属于未跟踪的 `examples-next/`；脚本在三例或任一目录不存在时明确 SKIP 并成功退出，避免 CI 依赖未跟踪语料；三例全在时运行 10 个断言。
- 当前结果：**10 checks，3/3 projects present，OK**。

### 22.2 说明

- reducer 的 `claim:3` 是已知的显式 `versionIds` scope 与 r044 引用集不同的负样本，保持 open；不是本轮引入的退化。
- 该脚本验证的是 closure/resolution，不替代 plan/verify/audit 的专门 acceptance。

## 23. 2026-12-16 第十三轮：verify 的 make observer 也跳过 profile-stale run

**状态：** profile 判据已覆盖 plan P 行、audit claim/scope/manufacturability floor、verify claim 与 make observer；仍未提交、未 push/tag/publish。

### 23.1 已落

- legacy make observer（`src/host/pearls/ledger.ts`）在挑选 run 前调用 `staleProfileRunIds`，从 candidates 中剔除 profile 内容已变的 printability run；若只有 stale candidates，则产出 `make.profile-stale` warning 并把 status 置为 warn，而不是因任何可用 run 不存在而落成 `unobserved` 或继续 pass。
- 为得到完整 `RunEntry`（helper 需要 `hasGeometry`/`parts` 等字段且避免 manifest 形状漂移），observer 改从 `listRuns(projectStores(projectRoot).runStore)` 读取并过滤 retired；行为上仍使用同一 run manifest。
- 该文件仍标注为后续 verify-owned observer 重构对象；本次把 profile freshness 作为 E0 的一项例外加在 top comment 中，未做更广泛迁移。

### 23.2 验证

- `accept-evidence-core` 现为 **44/44**：新增断言“verify make observer 不把 stale-profile run 当通过”，临时项目中的 make entry 为 `warn` 且 code=`make.profile-stale`。
- `accept-verify` 102 项、`accept-delivery-audit` 49 项、`accept-retired-runs`、`accept-plan-verdict`、`accept-interface-ledger`、`accept-delivery-gate`、`accept-present-channel`、`accept-three-examples` 10/10 与 `tsc --noEmit` 全绿。

### 23.3 未做 / 下一步

- `agreement.scope`（core/full、handoff 语义未定）、checker version/hash、custom process handoff、`present` closure 硬门、waiver、preflight 复用仍待。

## 24. 2026-12-16 第十四轮：agreement.scope 进入声明上下文，但尚不派生义务

**状态：** `agreement.scope` 已为 EvidenceContext / closure 所读取并参与 hash，仍未映射到 obligations。仍未提交、未 push/tag/publish。

### 24.1 已落

- `EvidenceContext` 与 `EvidenceClosureScope` 增加可选的 `agreementScope`（`inEvidence`、`notPromised`、`profiles`）、`agreementRevision` 与 `agreementHash`；closure 复制这些字段到 `context` 并纳入 `contextHash` / `snapshotHash`。
- `loadEvidenceIndex` 读取项目根的 `agreement.json`，用现有 `normalizeAgreement` 校验；只有无 problem 的文档进入上下文。`inEvidence` / `notPromised` 去重排序，profiles 按 process/profile 排序；hash 是原文件的 sha256。声明 labels **不生成任何 obligation**，因此不会静默改变现有门禁结果。
- 新增三条 acceptance：loader 携带 agreement scope、closure 保留它但不凭空造义务、改变 agreement scope 会改变 closure hashes。`accept-evidence-core` 现为 **47/47**。

### 24.2 观测与边界

- 三例目前没有 agreement.json，因此三例 closure 结果与 hash 不变；`accept-three-examples` 继续 10/10。
- `agreement.scope` 的 labels 在文档/示例里仍同时暗示 domain 与 part/BOM；在语义定案前不做 core/full/handoff/waiver 派生。现有读模型现在至少能让 receipt 携带“当时约定了什么范围”，但这不是 enforcement。

### 24.3 未做

- `agreement.scope` → obligations、checker version/hash、custom process handoff、`present` closure 硬门、waiver、preflight 复用。

## 25. 2026-12-16 第十五轮：Evidence Core 收口

**状态：** E0a–E0c 的剩余项已实现并验证；改动仍未提交、未 push/tag/publish。

### 25.1 本轮已落

- **前提判据**：新增 `checker-fingerprint.ts`，新 run 在 commit 时写入 checker version/hash；Evidence Core 比较 witness 记录的 checker、profile、manifest、contract、agreement 前提与当前值，变化即标 stale，并通过 `premiseStaleRunIds` 进入 plan P 行、audit、verify `checkClaim` 与 make observer。旧 run 未记录前提时保持未判定。
- **工艺义务与 handoff**：`manufacturingRoute` 将声明工艺映射到 run kind；audit 的 `make:<pid>` obligations 按工艺派生，custom / evaluator 未实现工艺显式成为 `handoff` 并报 `process-handoff` warning；make observer 使用 `make.handoff`；plan P 行说明 handoff。
- **agreement.scope 映射**：`inEvidence` / `notPromised` 的 domain 与 part id 都映射到 obligations；`notPromised` 优先；范围外义务保留可见但 `required:false` + `scopeNote`；未知 label 仅作声明上下文。
- **结构化 waiver 与 present 硬门**：`evidence-exceptions.json` 中匹配 obligation id 或 resolution code 的有效条目把义务置为 `waived`（closure 带 `waiverId`，过期不生效）；`present` 拒绝 `open` closure。`cad_deliver({action:"evidence"})` 提供只读 closure/义务检查。
- **preflight 复用与唯一解析**：`preflight` 复用 manifest/contract/版本都匹配的新鲜 assembly-check；resolver 对同等新鲜 witness 用 timestamp + runId 确定性排序。
- **测试与工具面**：`accept-evidence-core` 增至 **60/60**；`accept-present-channel` 增至 **17/17**；新增 checker/agreement/handoff/waiver/确定性断言与 present 硬门测试；工具面 ledger/map、`TOOL-CONTRACTS.md`、surface 与 boundary 测试同步到 9 个 `cad_deliver` op。

### 25.2 验证

- `accept-evidence-core` 60/60、`accept-three-examples` 10/10（三例都在）、`accept-interface-ledger`、`accept-verify`、`accept-plan-verdict`、`accept-retired-runs`、`accept-delivery-audit`、`accept-delivery-gate`、`accept-present-channel` 17/17、`accept-present-gate`、`accept-preflight`、`accept-run-index`、`accept-plugin-issues`、`accept-tool-surface`、`accept-cad-all-surfaces`、`accept-tool-boundary`、`accept-docs-consistency`、`accept-skill-tools`、`accept-tool-contracts`、`accept-clean-room`、`accept-docs-parity` 与 `tsc --noEmit` 全绿。
- 三例 closure 未变：generator closed 24 required，turbofan closed 68 required，reducer open 42 required、1 个既有 `claim:3` stale。reducer 的负样本继续保留，未改 claim scope。
- 两个既有无关失败仍在：`accept-process-profiles` 的 `xlb.fluid-solver.json` 被当 profile 校验；`accept-token-budget` 的 cad-assembly / cad-toolbox skill body 增长来自既有 agreement 提交，本轮未改 skill 文件。

### 25.3 边界

- run.json 的 `supersededBy` 仍由既有 subject 生命周期维护；witness premise 变化以 `stale` 表达，不回改历史 run。
- `retire_run` 仍是人工撤回；没有由 witness 依赖自动写 supersede 指针。
- plan 的过程 P 行仍保留自己的过程模型（含 access/wire/sinker 等附加检查），但共享 premise-stale 判据和 `manufacturingRoute`；这不影响 Evidence Core 的统一义务/resolver 语义。

## 26. 2026-12-16 第十六轮：场地原则下的工艺判据与差异复核

**状态：** 按用户决定收口工艺支持的场地口径；E0 的实现边界和报告差异在 §26.3 明确列出，尚未提交、未 push/tag/publish。

### 26.1 用户决定

**只实现常用工艺；确有需要的由 agent 现场生成，这也符合场地原则。**

据此：
- 内置只保留已有的常用检查器（printability / sheet2d / turning / machinability / edm）；不为每种专用工艺新增检查器。
- 一个工艺在目录里声明的多个内置 evaluator（主 + built additional）中，**任一个** run 都可作为该工艺的证据；不要求全部运行。未运行的附加判据由 claim statement 或 handoff 说明。
- 目录外或 evaluator 未实现的工艺是显式 handoff；现场确有需要时，agent 在项目里生成 `checker/v1` 检查（`checks/` + 注册），claim 用 `checkId` 作证。
- manufacturing claim 的 `versionIds` 是显式的证据范围；未写时保持原来的“全部 fabricated part”口径。

### 26.2 本轮实现

- `manufacturingRoute` 返回 `{kind, kinds}`：主 evaluator 与 built additional 映射后的全部内置 run kind；`check_edm_access` 的 run kind 修正为 `edm`，并补入 `MANUFACTURING_RUN_KINDS` / `CLAIM_EVIDENCE.manufacturability`。
- audit 的 `make:<pid>` obligations 使用 `route.kinds`，其中任一 kind 的 run 即可满足；未知/未实现工艺仍 handoff。Evidence Core 的 manufacturing claim obligations 也按 `processByVersion` 使用同一 kind 集合（显式 `runId` 仍保留单 witness 请求）。
- manufacturing claim 的 `versionIds` 传入 audit 与 plan：有范围时只要求该范围的制造证据；无范围时仍是全部 fabricated part。`toDeliveryClaims` 不再丢掉该字段。
- plan P 行使用 `manufacturingRoute`：任一被接受 run 覆盖时，主 P 行采用该 run 判定，未运行的可选附加 P 行改为 `exempt`；不再要求主/附加全跑。make observer 继承 assembly 默认工艺并接受同一 kind 集合。
- `preflight` 的未知工艺不再 fallback 到 printability，返回 no-evaluator/handoff；`accept-preflight` 的旧断言同步改为 handoff。

### 26.3 复核后仍存在的实现 / 报告差异

以下是 §7.2 与 §25 口径下仍未达到的部分，不应读成“已经全部统一”：

1. **五门禁仍不是只读同一 resolver 结果**：preflight 不读 Evidence Core 义务；plan P 行保留自己的过程模型（现在共享 route，但仍不是由 resolver 生成）；audit 自建 obligations 且不应用 `agreement.scope`；verify make observer 仍是 legacy observer。`present` 先看 `computeDeliveryState`（audit/export），再看 closure，不是“只检查闭包”。
2. **E0a 的“plan / audit / verify 对同一义务同一结论”未完全成立**：audit 的 claim 仍是 any-newest existence，plan 对显式范围要求覆盖，二者口径不同；verify 同步 `checkClaim` 的 context 没有 manifest/contract，且不执行 `markStalePremises`，只有预计算的 checker/profile 映射。audit 的 context 也没有 manifest/contract/agreement revision，故这些前提只在完整 `loadEvidenceIndex`/plan/closure 中比较。
3. **E0b 的 core 21 / full 56 没有专门回归或表示**：`agreement.scope` 的 domain/part 过滤可用，但三例没有 `agreement.json`，没有 21 件/56 件范围的自动化验证；`agreement.scope.profiles` 仍未作为义务判据。
4. **profile 绑定仍不完整**：plan 的 printability P 行要求 report profileId 匹配声明工艺，audit 的 `make:<pid>` 只按 run kind 匹配；同一 evaluator 的不同 profile（如 `fdm-petg` vs `fdm-pla-0.4`）在 audit 中仍可能被错误接受。
5. **checker 指纹是全局构建指纹**：源码模式哈希 `src/host` + `src/shared`，构建模式哈希当前 bundle；它不是 per-checker 函数哈希，任何 host 代码变动都会让所有新 run 的证据变 stale。该设计安全但范围粗。
6. **E0c 的自动 supersede 未实现**：版本/前提变化以 `stale` 表达；run.json 的 `supersededBy` 仍由既有 subject 生命周期维护；`retire_run` 是人工撤回。
7. **id-only waiver 不穿透 delivery state**：closure 可把 finding = obligation id 的例外标为 `waived`，但 audit/verify 的 warning 仍按 code 匹配 `evidence-exceptions.json`；只写 obligation id 时 state 仍可能因 unexplained warning 先拒绝。`present` 测试用的是 stub ready state，未覆盖该点。
8. **preflight 复用判据较弱**：它检查 manifest/contract hash 与版本覆盖，但没有比较 checker 指纹，也不排除 run 引用 superseded 版本的场景；`accept-preflight` 只对复用行为做了 source 断言，没有端到端新鲜度测试。

### 26.4 回放结果

- `accept-evidence-core` **69/69**（新增工艺 kind 集合、未知工艺 handoff、audit 接受 composite process 的附加 evaluator、unscoped claim 仍要求全部件、claim scope 在 audit/plan/core 生效）。
- 三例 audit（带 claims）：generator `difficult`、turbofan `difficult`、reducer `difficult`；turbofan 不再因 rotor 缺 printability 被 blocked。turbofan plan 恢复 `difficult`，不再 `corpus-vs-plan`。
- `accept-delivery-audit`、`accept-plan-verdict`、`accept-verify`、`accept-interface-ledger`、`accept-retired-runs`、`accept-delivery-gate`、`accept-present-channel`、`accept-three-examples`、`accept-preflight` 与 `tsc --noEmit` 通过。
