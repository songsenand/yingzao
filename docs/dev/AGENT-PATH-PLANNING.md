# Agent 装配路径规划（2026-12-10）

## 分工

| 事 | 谁 | 为什么 |
|---|---|---|
| 读 brief/零件名/接口类型/接触图，判断“这是盖板/紧固件/电池” | **agent** | 语义先验，LLM 强项 |
| 提候选：轴、侧、twist、unseat、snap | **agent** | 有依据的少量候选，不穷举 |
| 扫连续参数、验碰撞、返回 blocker/窗口 | **引擎**（`cad_assembly plan_paths`） | 确定、可复现，LLM 猜角度不可靠 |
| 工艺拍板（弹性/压装/点胶/是否 service） | **人** | 声明≠验证，引擎不算应变 |
| 解释与改法、写契约、复跑 check | **agent** | 契约仍是唯一真相 |

## 流程

1. **先验**：接口（转动副/滑动副/固定）、datum 轴、接触图（谁贴谁）、零件角色、工艺、bbox。
2. **候选**：每件 1–3 条轴（datum/关节/世界轴）× 两侧；疑似旋锁加 `twistDeg`（±15° 步进窗口）；疑似预紧加 `unseatMm`（±0.5/1）；疑似弹性加 `snapMaxMm3`（声明值）。
3. **搜索**：一次 `cad_assembly plan_paths` 传全部候选；引擎返回 `free/blocked`、`clearedAt/blockedAt`、`blockers`、twist 峰值。
4. **解读**：`free` 只说明“没有刚体阻挡”；`blocked` 分三类——路径接触（0.5mm）、转动瞬态（snap 可覆盖）、锁止位姿（静态，snap 不能覆盖）。blockers 指向下一轮候选（换侧/换轴/让路位姿）。
5. **落契约**：从候选中选中**一条**写进 `insertions`（必要时 `openedBy`/`pressFit`/`snapFit`/`unseatMm`），再跑 `cad_assembly check`；`by: agent` 的路径在交付审计里是“需人确认”。没有 datum 的件用 `axis`（世界方向；`twistDeg` 时加 `point`）。补全装配时用 `plan_paths {part:"*"}`：一次返回所有缺路径件的候选，仍只读，选中后再写契约；`transform.pose` 件也会被烘焙后参与搜索（与 check 同口径）。

## 风扇 benchmark（13 件，2026-12-10）

**第一轮（agent 的 17 条 spec → 34 个候选，含 ±42° twist、unseat、snap）：**

| 结果 | 数量 | 耗时 |
|---|---|---|
| free | **0** | — |
| blocked | **34** | 3.5s（冷启动） |

典型原因：

- guard：直线 ±Y 在 0.5mm 撞 head；±42° twist 中途撞 head 7.29mm³，**锁止位姿仍撞 6.25mm³**；
- mdoor：±42° twist 中途撞 head 1.13 / motor 0.14–0.52；`snapFit 8` 后**锁止位姿仍撞 motor 1.50mm³**；
- motor：+Y 同时撞 blade 和 mdoor；**需要 `openedBy`（mdoor 转开）**，`plan_paths` 目前不建模“转别的件”；
- batL/batR：撞触片（触片应随 bdoor 走）；bdoor 撞 handle/触片/电池；sw 撞 handle（应从内部先装）。

**第二轮（guard/mdoor 的 ±15° 全窗口，92 个候选，snap 8）：**

| 结果 | 数量 | 耗时 |
|---|---|---|
| free | **0** | — |
| blocked | **184**（两侧） | 15.4s |

guard 在**每一个角度**的锁止位姿都撞 head **7.37mm³**——说明它的干涉**不随角度改变**，是**环形卡扣**（直拔弹性），不是旋锁；mdoor 的锁止位姿固定撞 motor 1.50mm³，是**压紧预载**，不是转动瞬态。

**结论：** 风扇的 0/34 不是“搜索不够”，而是当前动作词表缺三类语义：

1. **直插弹性卡扣**（guard）：允许沿直线的**瞬态**干涉（0→7.37→0），起点/终点清空；现有 `snapFit` 只覆盖转动段。
2. **锁止位姿的预载**（mdoor 压紧电机 1.50mm³）：这是**静态**干涉，`snapFit` 明确不允许；需要 `pressFit` 覆盖“转到位后的座”，或按压装声明。
3. **成组/子装配**（电池+触片随 bdoor；开关先装入手柄）：单个件在装配位姿上必然被贴着的件挡住。

## 顺序假设（2026-12-10，pose 候选）

- guard 直插 snap 批量：**free**（cleared 3mm，峰值 6.365mm³），与契约检查一致；
- motor + guard/blade/mdoor 三件让开：**free**（cleared 30.5mm）——拆装顺序假设成立；
- blade 让开 guard 后仍被 motor 挡 0.5mm：这是**叶片 D 孔与电机轴的配合**（真实干涉/配合问题），不是让位问题。

## 距离语义（2026-12-11）

`blockedAt`/`clearedAt` 是 0.5mm 采样步；`contactAt`/`clearAt` 在末步二分（~0.01mm），
`stepMm` 明示步长。`unobserved` 带 reason："travel 用尽仍在包络内"——不是“路径通”，是
“走得不够远”。爆炸 hint 对 `free` 与 `blocked-until` 都给方向/距离，且 span 下限为件沿
方向的自尺寸，避免 0.5mm 的“看不见的爆炸”。

## 已确认可用

- 0.4s/条 → 批量 **104ms/18 候选**；92 候选 15.4s，仍在“秒级到十几秒”内，不需要并行。
- 候选搜索能区分“角度窗口为空”和“锁止位姿恒定干涉”——这正是 agent 需要的诊断。

## 下一步（按顺序）

1. ~~`snapFit` 支持**直线**路径~~（2026-12-10 已落：guard 声明 7mm³ → free，峰值 6.365mm³）。
2. ~~`pressFit` 支持**旋锁锁止位姿**~~（2026-12-10 已落：mdoor `twist -42 + snap 2 + pressFit{band 2, cap 2}` → free，fit 1.499mm³）。
3. ~~`plan_paths` 支持 **pose 候选**~~（2026-12-10 已落：风扇 motor 在 guard/blade/mdoor 让开后 **free**，cleared 30.5mm；批量直插 snap 同步补齐）。
4. 成组（`attachedTo`/group）与子装配（`assemblyStage`）。

**边界不变：** `free` 只是必要条件，不是“能装”；应变/力/顺序仍不验。
