# 文档地图

三类读者，三个目录。**同一件事写给不同的人，内容不一样**；不复制，只链接。

Agent 参考（`docs/llm/`）是**英文单语**；用户指南（`docs/user/` 与 `docs/en/user/`）、
根 README 与 HARNESS 仍是中英双份。`docs/user/examples/` 的示例提示词只保留中文（迭代快，
不维护英文镜像），不计入中英配对。Agent 运行时不会按用户语言切换文档，只读 `docs/llm/`。

| 读者 | 入口 | 回答的问题 | 不写什么 |
|---|---|---|---|
| 用户 | `docs/user/` | 我怎么做、我该看什么、我该决定什么、它做不到什么 | 工具清单、字段、JSON、引擎内部 |
| LLM / Agent | `dsh-cad-harness/skills/` → `docs/llm/` → `dsh-cad-harness/docs/TOOL-CONTRACTS.md` | 下一步用哪个工具、字段什么意思、什么不能声称 | 安装、营销、教程 |
| 维护者 | `docs/dev/` + `HARNESS.md` / `DESIGN.md` / `docs/DECISION-LOG.md` | 为什么这样设计、契约是什么、历史取舍 | 用户教程 |

## 权威顺序

一个事实只在一个地方定义，其他地方链接：

1. **工具 schema / `dsh-cad-harness/docs/TOOL-CONTRACTS.md`** —— 参数、字段、返回形状（生成物，不手改）。
2. **`dsh-cad-harness/skills/`** —— Agent 的入口：路由、短规则、陷阱、停止条件。
3. **`docs/llm/`** —— 长解释、引擎边界、交付纪律全文；skill 只留一句指针。
4. **`HARNESS.md` / `DESIGN.md`** —— 为什么这样设计、当前架构。
5. **`docs/DECISION-LOG.md`** —— 历史取舍（append-only，不回改）。

## 用户文档不写工具清单

用户不选工具，用户选**结果**。用户文档只写四件事：

- 你会看到什么（面板、版本、报告、回放）；
- 你要决定什么（意图、取舍、验收）；
- 工具不替你决定什么（工艺选择、合格证）；
- 它做不到什么（边界）。

工具名、参数、JSON 字段属于 `docs/llm/` 和 `dsh-cad-harness/docs/TOOL-CONTRACTS.md`；用户文档正文不列工具清单，
只有版本说明、标准件入口和需要精确复现的操作可引用必要的名称与字段。

## 同一主题的两版（示例：可打印性）

**用户版**：交付前每个零件会做可打印性检查，报告会指出“哪里太薄、哪里需要支撑”。它按你声明的工艺判断，不会替你选工艺，也不会给“合格证”。

**LLM 版**：打印性检查采样壁厚 + 精确打印悬垂面积（FDM 支撑，不是结构悬挑/自重应力）；`wallMeasured:false` 时永不通过；`not-excluded` ≠ 可制造；未声明 profile 时用内建回退并降级；每次检查写 run。

两版说的是同一件事，但**读者拿它做的事不同**，所以内容不同。

## 目录

| 路径 | 内容 |
|---|---|
| `docs/user/` | 用户指南：它是什么、工作流、审阅、边界、排错 |
| `docs/llm/` | Agent 参考（英文单语）：引擎边界、陷阱、交付纪律、约定（长解释） |
| `docs/dev/` | 维护者入口：架构、设计、决策历史、UI 计划、审计 |
| `dsh-cad-harness/skills/` | Agent 的任务入口（短规则 + 路由 + 指针） |
| `dsh-cad-harness/docs/TOOL-CONTRACTS.md` | 61 个内部 op 的参数/字段权威（生成表覆盖 57 个旧工具；surface-only `cad_deliver present` / `defer` / `invite` / `evidence` 见 `docs/llm/delivery.md`） |
| `README.md` | 项目门面：安装、快速开始、示例、已知边界、本版变化与文档入口 |

## 迁移状态

- [x] 目录与规则（本文件）
- [x] `docs/user/` 第一批：它是什么、工作流、边界
- [x] `docs/user/` 第二批：安装、配置、验证、排错、进阶
- [x] `docs/llm/` 入口
- [x] `docs/dev/` 入口
- [x] 把 `README.md` 的安装/配置/首次准备/验证/排错迁入 `docs/user/`，README 只留门面 + 快速开始
- [x] 把 `dsh-cad-harness/skills/` 的长解释（引擎、装配、制造、建模、交付、约定、陷阱）迁入 `docs/llm/`，skill 只留短规则 + 指针
