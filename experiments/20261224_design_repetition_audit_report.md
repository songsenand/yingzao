# 实验报告：三个示例中的设计反复与 token 成本审计

> 审计日期：2026-12-24
> 目的：在已发现的“视觉聚焦”缺口之外，检查三个长会话中还有哪些**可避免的反复尝试**在拉长设计时间、放大 token 消耗。
> 本文是审计报告，不是新的对标实验结果；结论为假设级，下一步应做同 harness 对照验证。

## 目标

回答三个问题：

1. 三个示例（涡扇剖视图、手摇发电机、行星减速器）的长耗时是否只来自“看图”？
2. 如果不是，具体的重复来自哪里：工具语义、工具可靠性、状态机、还是模型自己的设计错误？
3. 哪些问题能对应到**新的工具能力**（而不是仅仅“再仔细一点”），并值得优先投入？

## 假设

- 长会话的主要成本来自**工具契约与检查状态机**，而不是单次建模/出图。
- 反复会出现至少三类信号：同一动作重试、用户替 agent 发现问题、agent 为理解工具去读插件源码。
- 若能把这些反复压缩成一次可诊断的反馈，收益会体现在**步数、总 token、墙钟时间**三处。

## 方法

### 数据来源

三份 DSH v4 会话日志（本机 `~/.dsh/sessions/--home-songsenand-Project-ToyMarker--/`）：

| 简称 | 会话 ID | 会话标题 |
|---|---|---|
| turbofan | `session-747a5985-1535-4e25-85a1-803a903e56df` | 分阶段实现涡扇剖视图 |
| hand_crank | `session-339292c5-49c6-4735-ba40-ff98cb2c126e` | 手摇发电机实现与实测 |
| planetary | `session-0effb7ae-76af-463f-a8ee-a99fe4e9fced` | 按 PROMPT.md 分阶段实现并实测验证 |

三个会话均为 `opencode-go / deepseek-v4.1-flash`，`reasoningEffort=high`。

### 统计口径

- **步**：一个 `assistant/message`（含其工具调用）。
- **总 token**：`assistant/message.usage.totalTokens` 求和；按 DSH 口径包含 cache read，因此数值远大于“非缓存输入 + 输出”。
- **非缓存 token**：`inputTokens + outputTokens`。
- **step 时长**：`step/start` 到 `step/end` 的累计时间，包含工具等待；**不等于模型纯推理时间**。
- **会话跨度**：首末事件时间差，包含用户离开、审批等待、服务限流重试。
- **超时成本**：`tool/call` 到 `tool/result` 的实测等待；与工具报的 600s/120s 超时分别标注。
- **harness 读取**：`bash` 命令中包含 `dsh-cad-harness` 的调用，作为“查文档/查 schema/读插件源码”的近似计数；是启发式，不是精确分类。
- **错误分类**：按 tool result 的 `isError` 和首行文本分为 timeout、invalid-input、brief-gate、sealed-contract、batch-limit、other。

### 归因规则

- 只把“同一目标反复尝试、且失败原因来自工具反馈/契约/状态机”的部分算作**可避免反复**。
- 真实设计变更（例如维修口取舍、轴环高度包络不足、用户确认的 78 mm 轴）不当作工具问题，但在成本表中单列。
- 每个事件的成本按**所在 turn 的步数/时长/token**估算；turn 内包含其他工作，因此是上界而不是精确归因。
- 各事件之间可能重叠，**成本不可相加**。

### 复现

```bash
cd /home/songsenand/Project/ToyMarker
python3 experiments/20261224_design_repetition_audit/audit_sessions.py \
  --out experiments/20261224_design_repetition_audit/summary.json
```

依赖：Python 3、`zstdcat`、三份会话日志仍在本机。脚本只读日志，不修改会话或示例。

## 结果

### 1. 会话总览

| 指标 | turbofan | hand_crank | planetary |
|---|---:|---:|---:|
| 步数 | 574 | 433 | 398 |
| 工具调用 | 623 | 497 | 458 |
| 会话跨度（小时） | 19.64 | 27.94 | 27.85 |
| step 累计时长（小时） | 6.67 | 4.24 | 5.54 |
| 总 token | 191.4M | 153.7M | 134.7M |
| 非缓存 token | 5.10M | 3.22M | 5.29M |
| 每步总 token | 333.5k | 355.0k | 338.4k |
| 每步非缓存 token | 8.88k | 7.43k | 13.29k |
| 超时调用 / 实测等待 | 5 / 84.6 min | 2 / 13.1 min | 1 / 10.5 min |
| LLM 重试（限流/网络） | 20 | 7 | 4 |
| 上下文压缩 | 2 | 1 | 1 |

三会话合计：**1,405 步、1,578 次工具调用、约 16.5 step 小时、479.8M 总 token**。

直接含义：

- 每多一轮“模型—工具”往返，平均约 **34 万总 token**；一个 100 步的无效循环约 **3,400 万总 token**。
- 每步平均 **35–50 秒**（含工具等待）；100 步约 **1–1.5 小时**。
- 会话跨度远大于 step 时长，差异主要是用户等待、审批和服务重试；不要把 20–28 小时都归因于模型。

### 2. 六类反复

#### 2.1 装配路径/顺序：`blocked` 多数不是几何装不进

**证据**

- **turbofan**：`r028` 为 17 free / 19 blocked-until / **19 blocked**；55 个零件被逐件当作刚性抽取对象，captured nut、垫圈、子装配都未分组。用户先问“这是啥意思”，再问“路径规划还是设计空间不足”。经过 `plan_paths` 逐个试路径后确认：主发动机空间足够；19 个 blocked 主要来自**粒度、拆装顺序和声明方向**。改为 engine/stand 两个子装配后，`r031` 变为 4 free / 2 blocked-until / **0 blocked** / 49 随宿主移动。
- **planetary**：`r030` 有 4 条 blocked（housing、bearing_bottom、output_shaft、carrier_lower）。用户要求“检查是路径还是零件设计”。逐段 trimesh 检查后发现几何不相交；把插入侧改成实际预装/拆出侧后，`r044` 为 **21 条路径 0 blocked**。
- 两个会话都出现“先按检查器的 blocked 猜设计问题 → 再读插件源码/用 `plan_paths` 排查 → 最后发现是声明/顺序/粒度”的路径。

**成本**

- turbofan：turn 2–5 共 **150 步 / 2.88 step 小时 / 60.7M 总 token**；其中 turn 5 单独 **133 步 / 2.75 小时 / 54.3M**。turn 1 另有 5 次 assembly-check 超时（84.6 min）。
- planetary：turn 4 共 **114 步 / 2.50 step 小时 / 39.6M 总 token**；其中包含 4 条 blocked 修复、卡簧/轴环保持方案、轴肩试做与回退。

**判断**

- 这是目前**最贵的单类反复**，且不是“模型不会设计”，而是检查器没有把“为什么 blocked、改哪一项能通过”作为一次可行动反馈。
- 缺的能力不是又一个几何检查，而是：
  1. 每个 blocked 零件的**阻塞链/最小阻挡集合**；
  2. **尝试两个插入方向**并给出建议侧；
  3. 对 captured nut、垫圈/螺钉、预装单元给出**分组/子装配建议**；
  4. 在写契约时就提示“这个集合在刚体顺序下可能无解”，而不是等 10 分钟后 check 失败。

#### 2.2 交付门证据生命周期：每改一次就重跑、重引、退休

**证据**

| 动作 | turbofan | hand_crank | planetary |
|---|---:|---:|---:|
| `cad_deliver audit` | 7 | 5 | 5 |
| `cad_deliver plan` | 6 | 5 | 0 |
| `cad_deliver retire`（run） | 19 | 38 | 0 |
| `cad_deliver present` | 0 | 5（3 次失败） | 0 |
| gate 消息中的 `stale-contract` | 2 | 2 | 1 |
| `claim-without-evidence` | 2 | 0 | 1 |
| `claim-kind-mismatch` | 0 | 0 | 1 |
| `versions-never-cited` | 0 | 4 | 1 |

- 一次几何/契约变更，往往使旧 run 的版本集、claims 引用、视觉复核和插入检查同时过期；agent 需要反复 `check → audit → plan → retire → present`。
- hand_crank 在 turn 1 退休 20 个 run，turn 4 又退休 18 个；turbofan 在 turn 1 退休 16 个。这说明“迭代产生的废证据”本身就需要大量清理步骤。
- planetary 的 `claims.json` 被重写 4 次、README 被编辑 16 次/重写 1 次；`claims` 的 kind 与 run kind 不匹配时，需要重新理解“哪种 run 才能支撑哪种 claim”。

**判断**

- 交付门本身没有错；问题是**没有把“变更会影响哪些证据”先算出来**。agent 只能按报错逐个补，形成状态机循环。
- 缺的能力：`affected` 级别的**变更影响分析**（改一个 part version 后，列出失效 run/claim/visual review 和最小重跑集合）；批量/自动 retire 已被新版本替代的 run；claim 与 run kind 的自动绑定模板。

#### 2.3 工具契约发现成本：约四分之一的 bash 在查文档/源码

**证据**

- bash 调用中命中 `dsh-cad-harness` 路径/关键词的次数：**164 / 123 / 113**，分别占全部工具调用的 **26.3% / 24.7% / 24.7%**。
- 其中直接读插件实现的 bash：**106 / 72 / 53**；读 docs/schema 的：**30 / 44 / 42**（有重叠，按包含关系统计）。
- `cad_*` 的 `help` 调用：**20 / 1 / 0**；加载 skill：**8 / 7 / 6**。
- 典型的 `[invalid-input]` 反复：`root` 的 `id/kind`、`parts[]` 要用 `name` 而不是 `id/version`、`insertions[].along` 必须是本零件的 datum 名、接口两端必须是直接子节点、`plan_paths.poses` 不接受 `translate`、库导入要用 `specId`。
- 另有一次 `sealed contract` / `contract-tampered`：直接编辑 `assembly.json` 或写临时 manifest 后，需要 `dsh-cad-contract rebuild` 或先创建密封契约。

**判断**

- 这不是“模型不读文档”，而是**文档分布在技能、docs、schema、源代码四处，单个操作的完整形状不能从 tool help 直接得到**。agent 只能通过找源码来确认语义（例如 `attachedTo` 分组在插入扫掠中的行为）。
- 缺的能力：按操作聚合的**最短契约卡**（一次给出合法字段、嵌套约束、常见反例）；更可执行的 `invalid-input`（直接给出可粘贴的修正）；把 `help` 的示例覆盖到嵌套结构。

#### 2.4 工艺 profile 与目录：prompt 词汇和 catalog 不一致

**证据**

- turbofan 的 `PROMPT.md` 用 `cnc-5axis` / `fdm-petg` / `stock`，内置 catalog 没有这些 id；plan 中出现 **8 个 P 行 + C:4 未观察**。agent 建了项目本地 `profiles/fdm-petg.json`，并在 turn 6 尝试给 `process-catalog.ts` 增加 `purchased` family 和条目；当前 git 未保留该源码修改，说明该路线没有落地。
- hand_crank 建了项目本地 `profiles/fdm-pla-0.4.json`：id 仍叫 `fdm-pla-0.4`，材料写 `PETG`，规则改成了 0.4 mm 单圈。随包 1.2 mm profile 会把真实齿形判成 difficult；agent 明确写了“未做壁厚试片、未实际打印”。
- planetary 则借用 `fdm-pla-0.4` 对 PETG 做几何筛查，并在 README 声明不声明强度。

**判断**

- 这是一个**语义层**问题：用户用人类语言描述工艺，工具用 catalog id 和 profile 文件判定；两者之间没有显式映射，也没有在 brief 阶段提示“这些 id 未注册”。
- 缺的能力：工艺 alias/项目 profile 注册；profile 未校准状态在每次 gate/plan 中显式显示；把“几何筛查”和“可生产结论”在门禁层分开。当前本地 profile 可以被创建并让门禁变绿，这个风险需要产品层约束。

#### 2.5 几何语义自检缺失：0.01 mm 齿厚被当成打印性问题

**证据**

- hand_crank 的 `r020`/`r021` 已出现 `minWall 0.027 mm`，但被读成 `excluded — wall/overhang below the declared process profile`。用户打断并指出：“这不是打印问题，而是逻辑问题……请检查”。
- 根因：`gear2d` 里 `ht/hr` 是弧度，却直接传给按度解释的 `sin/cos`，齿厚被压缩到约 1/57.3；旧齿形只有 0.004–0.03 mm。
- 更严重的是：旧 `r013` motion 在齿根本碰不到的情况下也判了 **0 干涉**；用户发现的不是一个“小打印问题”，而是**一套已作废的运动/装配证据**。
- 修复后重跑：crank v059 / rotor v064、运动 `r041`、装配 `r076` 等；turn 3+4 共 **142 步 / 1.17 step 小时 / 46.0M 总 token**。

**判断**

- 这是与视觉聚焦同构的“**数值信号没有被聚焦**”：工具给出了数值，但没有给出“这个数值相对设计意图是否离谱”的判断；错误还被打印性分类吸收。
- 缺的能力：
  - 通用**量级/一致性自检**：例如齿轮的实测齿顶/节圆/齿根厚 vs `m`、齿数、变位；薄壁件的最小特征 vs 声明工艺；
  - 运动/啮合检查的**前提校验**：对齿轮对，若几乎没有材料/接触，不能把“0 干涉”当成通过；
  - 检查失败时的“**最可能根因**”排序，而不是只给排除类别。

#### 2.6 工具可靠性：600s 超时、NaN 输出、批量上限

**证据**

| 会话 | 超时调用 | 实测等待 | 其他可靠性问题 |
|---|---|---:|---|
| turbofan | 5 × `cad_assembly check` | 84.6 min | 1 次 `cad_see review` 超过 8 个版本上限；2 次 sealed/tampered |
| hand_crank | 1 × check（12.2 min）+ 1 × `cad_part generate`（0.9 min） | 13.1 min | 3 次 present 被门禁/版本不在当前装配拒绝 |
| planetary | 1 × check | 10.5 min | 1 次 NaN 输出 schema（8.7 min）：`axisWorld[0] must be finite`；preflight 60s 步骤超时 |

- 合计：8 次超时调用，实测等待 **108.2 min**；另有 NaN 输出 8.7 min。对单次会话来说，这是一段很直接的等待成本。
- `cad_assembly check` 在 55 件/56 接口规模下多次 600s 超时；agent 随后改用更小集合/源码路径继续。检查器没有“部分结果/进度/快速模式”。
- `cad_see review` 一次最多 8 个版本；12 个打印件需要拆两批。

**判断**

- 这些不是模型的“反复尝试”，但会造成同类后果：等待、重试、上下文增长。应优先作为基础可靠性问题修掉，再谈更聪明的诊断工具。

#### 2.7 已知的视觉聚焦问题（不当作新问题）

- turbofan `read_image` **21 次 / 11 张唯一图 / 10 次重复**；`tip-clearance.png` 被读 **7 次**。
- hand_crank / planetary 各 8 次读图，未重复。
- 这确认了上一轮“视觉不能聚焦”的缺口；但本次要强调的是：**即使不看图，检索/装配/门禁也会制造更大的步数和 token 循环**。

## 分析

### 优先级

按“单独修复后的期望收益”排序：

1. **装配路径/顺序的可诊断性**（2.1）：直接对应最大的 turn 成本和用户追问。
2. **工具契约发现 + 可靠性**（2.3、2.6）：约四分之一 bash 在查 harness，且 8 次超时；这是每个任务都会付的税。
3. **交付门证据生命周期**（2.2）：每次迭代都触发重跑/重引/退休；对“分阶段实现”类任务尤其明显。
4. **几何语义自检**（2.5）：一次错误会让整套证据作废，但触发频率取决于模型，排序可略后。
5. **工艺 profile/目录**（2.4）：一旦碰到用户自定义工艺就会阻塞交付，属于产品语义债。

### 哪些是真实设计工作，不应算作工具问题

- turbofan：支架与下方静子螺钉的维修可达性，是用户要决定的设计取舍；用户最终选择“不留维修口、整体抬下发动机”。
- planetary：Ø20×10 轴环放不进 55 mm 壳高/60 mm 整机高，是真实的包络问题；轴肩方案试做后因检查器的组/直段表达受限而回退。
- hand_crank：曲柄轴 78 mm + 十字夹中置，是真实尺寸推导结果，用户确认接受。
- 这些都应保留为设计决策，而不是“工具失败”。

### 与视觉聚焦的关系

- 视觉聚焦缺口的代价是**多读几张图、多试几个格子**；本次三类问题的代价是**整轮 turn 的重跑、重写、重检**。
- 两者共同的根因是：**工具给了输出，但没有把“现在最该看什么/最可能错在哪”压缩成一次反馈**。
- 因此，后续方案不应只扩展 `cad_see` 的聚焦能力，也应把“诊断性反馈”作为统一原则：每个检查都回答“哪一项、为什么、最小修正是什么”。

## 问题与限制

1. **不是受控实验**：没有 A/B、没有第二模型、没有固定任务重跑；不能证明“修掉某工具就一定能省 N%”。
2. **会话日志属于历史版本**：catalog、profile、插件源码、工具 schema 可能在会话后已变化；结论应落回当前工具复核。
3. **归因是近似的**：turn 成本包含其他工作；例如 planetary turn 4 同时含插入路径和轴向保持，不能把 39.6M 全算给一条 blocked 路径。
4. **`totalTokens` 含 cache read**：非缓存口径（输入+输出）更接近边际账单；两者不要混用。
5. **时间数据包含停顿**：会话跨度和部分 step 时长含用户离开、审批、限流重试；“step 累计时长”比墙钟更接近执行时间，但仍含工具等待。
6. **harness 读取计数是启发式**：按命令文本命中 `dsh-cad-harness` 统计，可能漏掉其他路径的文档阅读，也可能把正常技能加载算进去。
7. **样本只有 3 个会话、3 个项目**，且都不是负例/盲测；结论只能作为下一轮实验的假设。
8. 本文**未改**生产 CAD 工具、`examples-next` 源码、README/DESIGN；只新增审计脚本、汇总数据与本报告。

## 产物列表

- `experiments/20261224_design_repetition_audit/audit_sessions.py` —— 读取三份会话日志、计算步数/token/错误/超时/读图/动作计数的审计脚本。
- `experiments/20261224_design_repetition_audit/summary.json` —— 脚本输出的机器可读汇总（含每 turn 数据、超时明细、读图 Top、动作计数）。
- `experiments/20261224_design_repetition_audit_report.md` —— 本报告。

运行命令：

```bash
cd /home/songsenand/Project/ToyMarker
python3 experiments/20261224_design_repetition_audit/audit_sessions.py \
  --out experiments/20261224_design_repetition_audit/summary.json
```

环境依赖：Python 3.10+、`zstdcat`（zstd）、本机 DSH 会话日志。若日志已被清理或路径变化，需先把三份 `session.v4.jsonl.zstd` 放到脚本 `BASE` 指向的位置。

## 结论与下一步

**结论：存在，而且不止一个。**

除已确认的视觉聚焦缺口外，三个会话里至少有五个可避免的反复来源：

1. 装配插入路径/顺序/粒度的诊断不足；
2. 交付门证据生命周期没有变更影响分析；
3. 工具契约发现成本高（约四分之一 bash 在查 docs/source）；
4. 工艺 profile/目录与用户词汇不一致；
5. 几何语义自检缺失（0.01 mm 齿厚被误读为打印性问题）。

另有工具可靠性问题（600s 超时、NaN 输出、批量上限）作为基础成本。

**建议的下一步（先验证，再实现）：**

1. 先修**可靠性**：`cad_assembly check` 的大装配超时/增量模式、NaN 输出、schema 错误可操作化。这些不需要新概念，收益直接。
2. 选一个最痛的场景做小规模 A/B：例如 planetary 或 turbofan 的插入路径问题，比较“当前 blocked 输出”与“带阻塞链/建议方向/分组建议”的诊断输出，测量步数、总 token、step 时长。
3. 在同一 harness 上补一个**变更影响**原型：改一个 part version 后，列出 stale run/claim/visual review，并自动 retire 已替代 run；测量交付门循环是否减少。
4. 把“数值异常自检”作为通用检查层的一部分，而不是只放在 printability；至少覆盖齿轮/薄壁/关键配合尺寸。
5. 若需要，再为工艺 profile 设计 alias/注册合同，并明确“几何筛查”与“可生产”之间的门禁语义。

在得到对照数据前，不建议直接把上述结论写成“已节省 N%”；本报告只证明这些反复**存在且有明确的步数/token 足迹**，并给出可验证的下一步。
