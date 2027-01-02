# 维护者文档

这是给**改这个项目的人**看的。Agent 默认不加载这里的文件；如果一条事实是 Agent 做决定需要的，它应该出现在 `skills/` 或 `docs/llm/`，而不是只在这里。

## 入口

| 文档 | 讲什么 | 什么时候读 |
|---|---|---|
| [HARNESS.md](../../HARNESS.md) | 它是什么、不是什么、边界、取舍原则 | 第一次接触项目 |
| [DESIGN.md](../../DESIGN.md) | 当前设计：架构、模块、接口、环境变量与诊断开关（主要项见 §32，其余散见各节） | 改架构/接口前 |
| [PROJECT-SCOPE.md](PROJECT-SCOPE.md) | 项目身份与隔离：cwd 选择器 + `cad-data/project.json` 标记；B 设计与 C/D 路线 | 改项目解析/子智能体 cwd 前 |
| [DECISION-LOG.md](../DECISION-LOG.md) | 历史取舍（append-only，不回改） | 想知道“当初为什么这么选” |
| [UI-PLAN.md](../UI-PLAN.md) | 面板/交互的计划与已完成项 | 改 UI 前 |
| [UI-EXECUTION.md](../UI-EXECUTION.md) | UI 的执行记录 | 查 UI 改动历史 |
| [VIEWPORT-CHROME.md](VIEWPORT-CHROME.md) | **视口区域契约**：谁可以改视口、下方区域的边界、相机/灯光、展开形态与基础动作 | 改视口 chrome / 视口下方 UI 前 |
| [TERMINOLOGY.md](TERMINOLOGY.md) | **术语与动作表**：页面名、动作 id、文件名规则、已退役 key | 改按钮 / 页面名 / i18n 前 |
| [AUDIT-2026-10-23.md](../AUDIT-2026-10-23.md) | 一次全量审计的发现与修复 | 查已知缺陷/修复依据 |
| [DEBT-AUDIT-2026-12-01.md](DEBT-AUDIT-2026-12-01.md) | 半拉子工程横查：未接线、停在半路、门禁失效、状态漂移与处置顺序 | 判断「这块是不是烂尾」/ 排清理前 |
| [ACCEPT-ENTRY-AUDIT-2026-12-02.md](ACCEPT-ENTRY-AUDIT-2026-12-02.md) | 没有入口的 accept 脚本：逐个跑通/失败/需环境的分类与接线建议 | 决定哪些接线、哪些归档前 |
| [ASSESSMENT-2026-10-28.md](ASSESSMENT-2026-10-28.md) | 能力评估：玩具→准生产的证据、缺口与路线图 | 排优先级/看现状 |
| [TEST-COVERAGE-2026-11-16.md](TEST-COVERAGE-2026-11-16.md) | 工具单元测试覆盖率实测：9 surface/39 op（当时口径；当前 61 op）、当时 172 个 accept 脚本、src 行 89.0% / 函数 83.0% | 补测试/判断工具面质量 |
| [DSH-MATRIX.md](DSH-MATRIX.md) | 本地 DSH 版本矩阵：26 个 in-range 版本的实测表、T0–T2 断言与复现 | 判断支持范围/加版本前 |
| [PLAN-2026-11-26.md](../PLAN-2026-11-26.md) | 2026-11-26 新提三项（流体管外/视口/大项目规划）的证据、已修项与出口 | 做 F1/F2/U10/U11/G1/G2 前 |
| [FLUID-OPEN-BOUNDARY-DESIGN.md](FLUID-OPEN-BOUNDARY-DESIGN.md) | **开放边界设计稿（G0-6a）**：四次试错的失败模式分解、NEE+质量修正的推荐组合、六步实现顺序与闸门判据 | 做外流 / 判 IBB 前 |
| [FLUID-BACKENDS.md](FLUID-BACKENDS.md) | **流体后端分层**（2026-12-06 用户拍板）：默认 native、可选 lettuce/XLB、一个可选 CFD venv、安装同意、能力矩阵与 native LBM 验收 | 做 F3–F7 / 改流体工具面前 |
| [FLUID-SUMMARY-2026-12-09.md](FLUID-SUMMARY-2026-12-09.md) | **流体仿真总结（冻结）**：能力/缺口/踩过的坑/重新开工顺序，一份看完 | 接手流体前先读这份 |
| [FLUID-REPORT-2026-12-07.md](FLUID-REPORT-2026-12-07.md) | **流体后端/可视化工作总报告**：native 默认、XLB test-only、cross-engine 0.980/0.980、F5 profile/manifest、V1 playback/裁决卡 + V2 切片/VTK/数据面板；已完成/缺口/证据/复现 | 查本轮完成度、排 V2/V3 前 |
| [XLB-PLUGIN-ASSESSMENT.md](XLB-PLUGIN-ASSESSMENT.md) | **XLB 独立插件评估（2026-12-08）**：0.3.2 能力盘点（IBM/Hybrid/LES/Neon）、与 native 分工、管道/旋转/船舶/飞机能力矩阵、v1 30–40 人日分解与验收判据 | 排 F7/v1 范围、回答“XLB 能到什么程度”前 |
| [FLUID-ROADMAP-2026-12-08.md](FLUID-ROADMAP-2026-12-08.md) | **流体仿真路线报告（2026-12-08 定稿）**：托底 vs 产品的分割、判定/措辞、G0a/G0b/G1/G2 分层、native/XLB/OpenFOAM/BEM 分工、M0–M4 里程碑与验收 | 做 F6/F7/G1、写流体工具/报告前 |
| [PROJECT-PLAN.md](PROJECT-PLAN.md) | 项目执行计划（讨论稿）：确认方案→拆分 work item→分步实施→subagent 并行；G1/G3 的设计与入口选择 | 做 G1/G3 前 |
| [REVERT-PLAN.md](REVERT-PLAN.md) | **零件回退方案**（已实现 2026-12-03）：语义=旧几何的新版本+原子改契约；6 条硬拒绝；失败语义；只记日志；P1 一零件一版本不变量；测试与合并门 | 实现/评审回退前 |
| [PURCHASE-REFERENCE-PLAN.md](PURCHASE-REFERENCE-PLAN.md) | **外购件参考菜单与采购许可方案**（2027-01-01 定，已实现）：用户级历史菜单、项目级许可、`$DSH_HOME` 位置、非库存边界、未来库存插件只读接口；入口为 `cad_deliver.purchase`，许可由 Agent 代记（已接受） | 做外购件许可/参考菜单前 |
| [ATTENTION.md](ATTENTION.md) | **注意力管理方案**（已实现 2026-12-04）：人与 agent 的注意力分工、生命周期（按记录状态失效）、两个面（状态条 / 待关注分区）、存储与实施切片 | 做 U27 前 |
| [RETURN-VOLUME-AUDIT-2026-11-30.md](RETURN-VOLUME-AUDIT-2026-11-30.md) | P0 返回体积审计：5 个 CAD 会话、48 个 op 的字符/重读加权排序与 P2 候选顺序 | 做 C2/C3 前 |
| [PLUGIN-GAP-2026-11-26.md](../PLUGIN-GAP-2026-11-26.md) | 插件能力快照：51 条（16 有/7 部分/28 无）、最该补的 10 条 | 排 UI/装配/人的动作优先级前 |
| [TODO.md](TODO.md) | **项目 TODO（只列未完成）**：最近的顺序、P0/P1/P2 排队、长期/不排期；已完成看归档 | 每次开工前/发布前每天 review |
| [RELEASE-0.2.0.md](RELEASE-0.2.0.md) | **0.2.0 准生产基线**：五条完成定义、17 项门禁、争取项/不做项、里程碑与证据 | 排 0.2.0、判断“能不能发”时 |
| [RELEASE-NOTES-0.2.2-preview.1.md](RELEASE-NOTES-0.2.2-preview.1.md) | **当前版本（0.2.2-preview.1）发布说明**：DSH 0.4 预发布、Evidence Core、装配路径、LBM 与装配台；证据表 | 查本版变化、写 release body 前 |
| [RELEASE-NOTES-0.2.1-preview.3.md](RELEASE-NOTES-0.2.1-preview.3.md) | 上一版（0.2.1-preview.3）发布说明：注意力 / retention / 回放入口、兼容性与证据 | 查上一版变化时 |
| [RELEASE-NOTES-0.2.0.md](RELEASE-NOTES-0.2.0.md) | 0.2.0 线发布说明（作为 0.2.x 线的基线；0.2.0 不单独发布） | 查 0.2.x 基线时 |
| [RELEASING.md](RELEASING.md) | 发版流程：tag CI、自动发布与 dist-tag 回滚 | 发版前 |
| [CHECKLIST-0.2.0-signoff.md](CHECKLIST-0.2.0-signoff.md) | 0.2.0 门禁签收清单（Q1 token A/B 步骤等） | 签收/发版前 |
| [RELEASE-0.1.1.md](RELEASE-0.1.1.md) | 0.1.1 版本目标：CadQuery 成为一等公民；范围、验收、排期；L1.8 预设与 dsh 版本对齐（已发布，历史） | 查 0.1.1 设计与发布记录时 |
| [RELEASE-NOTES-0.1.2.md](RELEASE-NOTES-0.1.2.md) | **0.1.2-preview.1 发布说明**：C1–C12 用户可见变化、升级须知、已知问题、证据表与发布步骤 | 发布/查本版变化时 |
| [RELEASE-NOTES-0.1.1.md](RELEASE-NOTES-0.1.1.md) | 0.1.1-preview.1 发布说明与已知问题（历史） | 查 0.1.1 发布记录时 |
| [RELEASE-0.1.0-PREVIEW.md](RELEASE-0.1.0-PREVIEW.md) | 0.1.0 预览版发布计划：L2 外壳的 P0/P1 索引；C1 风险标注导出、A3 后端选择、A2 安装时预设（历史） | 查预览版设计/历史时 |
| [RELEASE-NOTES-0.1.0-preview.2.md](RELEASE-NOTES-0.1.0-preview.2.md) | preview.2 发布说明：9 surface、标准件库 v0、球阀示例、证据修复、已知问题与门禁证据 | 打 tag/写 release body 前 |
| [SCHEMA.md](SCHEMA.md) | 项目 schemaVersion、迁移前备份与拒绝策略 | 改 schema/迁移项目前 |
| [TOOL-SURFACE-PLAN.md](TOOL-SURFACE-PLAN.md) | 9 个 surface 的迁移方案与 Phase 0–4 记录（39→48→54 op 的过程） | 改工具面/查迁移历史前 |
| [COMPATIBILITY.md](COMPATIBILITY.md) | 前向兼容契约：工具面/参数只增不删、项目读旧拒新、CLI/env/退出码；`accept:compat` 怎么验 | 改工具面/参数/schema/CLI 前 |
| [DOCS-COVERAGE.md](DOCS-COVERAGE.md) | 用户文档覆盖矩阵：12 个主题的中英文件、关键词与配对规则；`docs/user/examples/` 为中文单语 | 写/改用户文档前 |
| [INSTALL-E2E-2026-12-02.md](INSTALL-E2E-2026-12-02.md) | Q4 干净安装/升级 E2E 的实测数字、覆盖与未覆盖项 | 发版前/判断安装问题 |
| [INSTALL-E2E-2026-12-03.md](INSTALL-E2E-2026-12-03.md) | 从 tarball 装进空 HOME 后真跑一次 CAD 会话（op 数与账本比对、回退、首跑修复）；现为门禁 `accept:clean-room`，挂在 `accept:preview` 末尾 | 发版前/改打包或安装路径时 |
| [NAME.md](NAME.md) | 品牌名、包名、插件 id、preset id、CLI/数据目录的改名边界 | 改名前/对外命名前 |
| [THIRD-PARTY-AUDIT.md](../THIRD-PARTY-AUDIT.md) | 第三方依赖与素材的许可审计 | 引入依赖/素材前 |
| [INTERFACE-FIGURE-PLAN.md](../INTERFACE-FIGURE-PLAN.md) | 接口示意图的延期方案 | 做接口图前 |
| [AGENTS.md](../../AGENTS.md) | 编码纪律：提交信息 Why / Verified / Risk、决策记录、文档同步 | 每次提交前 |
| [CONTRIBUTING.md](../../CONTRIBUTING.md) | DCO、贡献流程 | 第一次提交前 |

## 三条规矩

1. **DECISION-LOG 只追加**，不改历史条目。
2. **DESIGN 记“当前有效”**，不记历史；历史在 DECISION-LOG。
3. **文档同步**：用户看得见的变化 → `README.md` / `docs/user/`；架构变化 → `DESIGN.md`；Agent 决策需要的事实 → `skills/` / `docs/llm/`。

## 新维护者的阅读顺序

1. `HARNESS.md`（边界与原则）
2. `DESIGN.md` 的目录 + 架构图（不必一次读完）
3. `docs/DECISION-LOG.md` 最近 10 条
4. `AGENTS.md`（提交与文档纪律）
5. 跑一次 `npm run accept`（在 `dsh-cad-harness/` 下）

## 文档门禁

`npm run accept:docs-consistency` 把文档和机器真值对齐：工具表逐项等于 `TOOL-SURFACE-V1.json`（9 surface / 61 op）、
版本串等于 `package.json`、HARNESS 中英双语覆盖 §6.2/§11.18/§11.19、安装路径、环境变量、门禁数字、
6 个 2026-11-25 新增 action 的长解释入口，以及本地 Markdown 链接。它已接入 `accept` 与 `accept:preview`；
新增/删除 action 或改版本号时，先跑它。
