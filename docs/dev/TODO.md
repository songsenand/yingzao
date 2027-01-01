# 项目 TODO（进行中）

> **2026-11-26 整理**：只列**未完成**；已完成/历史条目移到
> [`docs/archive/TODO-2026-11-26-pre-cleanup.md`](../archive/TODO-2026-11-26-pre-cleanup.md)。
> **规则**：本文件决定顺序/状态/优先级；设计细节留在来源文档。完成后**删除**本行，
> 不在这里保留“已收口”表。
> **状态词**：`next` / `doing` / `planned` / `partial` / `blocked` / `triggered`。

---

## 0. 顺序

1. **P2-16** 项目全流程耗时优化（跑一个项目太长，必须优化）
2. **U20** 任意剖切 + 封盖
3. **Q1** 上下文 / 工具面 token 预算（可与 U20 并行）
4. **U21** 大网格加载进度 + WebGL 上下文恢复
5. **U11** 视口导航：正交/透视、七个命名视图、复原/Home
6. **U19** 面板审计视图（audit + preflight）
7. **F1** 流体域闭合余项
8. **V4** 真实浏览器 UI 走查：裁决卡/数据页/3D 标记/LBM 进度条

> 已完成（2026-12-07）：F3/F4/F5.0/F5/V1/V2/V3/N15。证据与缺口见
> [FLUID-REPORT-2026-12-07.md](FLUID-REPORT-2026-12-07.md)。

其余按 P 排队；0.2.0 门禁见 §0.1；`U13`/`U24` 只占位，不排期。

### 0.1 发布门禁（2026-11-26 定；当前 0.2.2-preview.1，下一版待定）

**当前版本线 = `0.2.2-preview.1`（已发布）**：`0.2.1-preview.3` 是上一版（2026-12-06）；**0.2.2 稳定版继续推后**。
17 项门禁继续作为 0.2.x 线的预发布门禁，目标、完成定义与里程碑沿用 [RELEASE-0.2.0.md](RELEASE-0.2.0.md)。

> **2026-12-31 发布线更新**：`0.2.2-preview.1` 已发布（2026-12-31，npm `latest`）；0.2.x 稳定版继续推后，下一版版本号待定。上一版 `0.2.1-preview.3` 于 2026-12-06 发布。

门禁共 **17 项**，每项必须有可复跑的证据；缺一项不发：

- **工具面 / token（先行，可与 U20 并行）**：Q1（Q2 已收口，见下）
- **已收口（8 项；另有 U20/F1/U14/U21 见下条，共 12）**：**Q2**（2026-11-26，冻结 ledger + 计数派生 + example，`accept-cad-all-surfaces` 7 红转绿）；**U12**（2026-11-27，逐件显隐/隔离/高亮，`accept-ui assembly-hide` 11 项 PASS + 截图）；**U11**（2026-11-27，七命名视图 + 透视·正交 + 复原/Home；2026-11-28 合并为单一「视图」菜单，`accept-ui views` 13 项 + `accept-viewport-orbit` 视图数学断言）；**U22**（2026-11-27，BOM CSV 七列 + 转义 + 未确认工艺标记，`accept-bom-csv` 22 项 + `accept-ui bom-csv` 8 项，下载字节被截获校验）；**U19**（2026-11-27，审计视图 = 工具同一实现 `/api/cad/deliver/audit` → `deliveryAuditValue`，待办行携带 run/version 跳转，`accept-audit-gaps` 19 项 + `accept-ui audit-view` 8 项）；**U15**（2026-11-27，视口测量四族：距离/角度/剖面面积/孔 + 可命名删除的测量历史随截图；`accept-measure-families` 33 项 + `accept-ui measure-families` 8 项）；**F2**（2026-11-27，流体流轴改由**内腔**决定而非包围盒：Ø44×30 由 X 改为 Z，实体件回退并标注 `axisSource`；`accept-fluid-axis` 15 项，含旧规则反证）；**N15**（2026-11-27，流体长跑进度=已跑/总步数、取消=杀求解器进程；worker 进度帧 + `FluidJobRegistry` + 面板百分比/取消；`accept-fluid-jobs` 22 项 + `accept-ui fluid-job` 7 项）
- **另外收口（2026-11-28 复核）**：U20、F1、U14；**U21 已于 2026-12-02 由用户真机签收**（以上合计 **12 项**）；**已实现·未签收**：Q1
- **收口**：Q3（2026-12-02，前向兼容契约 + `accept:compat`）
- **已实现 · 待签收**：Q4（安装/升级 E2E + 余项）、Q5（文档覆盖 + 截图走查）
- **未开工**：Q6（发布工程）
- **弃用提醒（G0-0，已写进 0.2.2-preview.1 发布说明）**：`simulate_fluid`（MPM，action `fluid`）**已弃用**，
  替代为 `simulate_fluid_lbm`（action `lbm-fluid`）；仍可调用一个 minor，最早 **0.3.0** 删除
  （删除需 `audit-tool-surface --write --force` + 明确命名已弃用的发行版）。

**0.2.0 范围（2026-11-30 用户定）：取消 `0.2.0-preview.1`，直接准备 17 项门禁的 0.2.0**。
13 项功能门禁 = Q2、Q1、U20、U21、U12、U11、U19、U15、F1、F2、N15、U14、U22；
Q3 已收口，Q4/Q5 已实现待签收，Q6 未开工；17/17 才发布。U17/U16/U10 等争取项**不进 0.2.0**，U17 起于 0.2.1 开头。

> U17、U16、U10、U18、U23、L16、L10、U02、U01 不在门禁；同版有余力再做，
> 否则进 0.2.1（见 RELEASE-0.2.0 §3）。

> **0.3 线（2026-11-28 用户定）**：**U25 面板 UI 大改**进 **0.3.0**，不在 0.2 门禁内。
> 0.2.x 只做门禁/正确性所需的局部修补；整体重做先出逐屏审计 + 控件去留表 + 方案，经用户
> 签收后再落地（DECISION-LOG 2026-11-28）。G1/G2/E1 仍按 RELEASE-0.2.0 §3 留在 0.3 候选，
> 与 U25 并列、不合并。

---

## 1. P1 靠前（用户指定）

| ID | P | 状态 | 事项 | 出口（可证伪） | 估时 |
|---|---|---|---|---|---|
| U20 | P1 | **已收口** | 剖切（沿视角 + 深度 / 轴切）+ 封盖 | **已落**（2026-11-27 改版）：模式改为「轴切（X/Y/Z）」与「沿视角」——后者在**点「剖切」的那一刻按当前屏幕取面**（剖切状态下旋转不重对齐；关掉后旋转再打开才按新视角重取），界面上唯一的滑块是**深度**，方位/仰角滑块已删除，默认即沿视角；view 模式默认切掉**靠近相机的一半**，剖面正对用户（DECISION-LOG 2026-11-27 两条）。判据重做：`accept:section-cap-area`（独立面积积分 + 立方体自测）比对封盖与真实截面，探针 `examples/section-probe/` 2 件 + 语料 4 件 × 4 法向 × 9 深度**全 0.00%**；`accept-ui section-free` 24 项（默认 view、角度滑块不存在、深度使封盖 4270.1→1399.8mm²、无退化三角形、孔占比 0.346、**相机在切除侧 −32.52mm**、**|n·view|=1.00000**、封盖与裁剪面同面、剖切中旋转切面固定、重新打开按新视角取面）；`accept-section-free` 单元级仍绿。修掉的四处实现缺陷：共面三角形不产生边界、封盖 z-fighting、`.map(simplifyLoop)` 下标当容差（丢 9.7% 面积）、float32 塌成零面积；以及封盖在平面内被平移 `(point·u, point·v)`（镜筒实测 33mm，孤立的封盖质心判据才抓得到）。**签收**：2026-11-27 维护者目视确认「剖切正常」（沿视角、深度可调、断面实心）。真布尔与判据扩容**已决定不做**（DECISION-LOG 2026-11-27），自相交网格属已知且接受的边界。 | — |
| U21 | P1 | **已收口**（2026-12-02 用户真机签收） | 大网格加载进度 + WebGL 上下文恢复 | **已落**：`stream-progress.ts`（17 项断言）+ 面板进度 pill + `glLost`/`glEpoch` 自动重建（`accept-ui webgl-recover`）。**百万面实测（2026-11-27，sandbox 的软件 GL）**：999,698 三角形 / 47.7 MB，传输 **188 ms（254 MB/s，211 个进度 tick）**，STL 解析+bounds **82 ms（12.5M tri/s）**，首帧 **74 ms**，稳态 **63.9 ms/帧**（733×547，`gl.finish()` 同步后；`renderer.info` 证明确实画了 999,698 tri）。`accept-ui big-mesh` 8 项断言。**签收状态**：2026-12-02 用户真机切标签页手测通过（切走 10 秒再切回不白屏、能继续操作）。**后续（2026-12-02）**：切预览/零件回来会重新下载同一个不可变 STL → 已加服务端 `immutable` 头 + 客户端 `mesh-cache.ts` 共享 256MB 字节 LRU（3×80MB 可驻留），`accept-mesh-cache` 13 项 | — |

## 2. P0 / P1 排队

| ID | P | 状态 | 事项 | 出口（可证伪） | 估时 |
|---|---|---|---|---|---|
| P2-16 | P0 | planned | **项目全流程耗时优化（跑一个项目时间太长）** | **必须优化**：选 1 个真实项目（例如 `examples-next/hand-crank-generator`）建立可复跑计时：端到端 wall time + 建模/装配/检查/仿真/交付各阶段拆解 + top 瓶颈；至少完成一轮优化并用同一项目、同一环境复测，给出 before/after。没有 baseline、阶段归因或复测数字不算完成；验收脚本不回退。 | baseline 0.5–1d；优化按瓶颈另估 |
| Q1 | P0 | **已实现 · 未签收** | 上下文 / 工具面 token 预算（节约 token） | **已落**：`accept-token-budget.mjs`（进 `accept:preview`）+ `docs/TOKEN-BASELINE.json`（2026-12-24 重记：固定前缀 **6,196** chars；旧工具 **147,041** chars / 55 个；门禁允许 +10%；skill body 逐文件 +5%，9 面 4,257 ≤ 6144）。**为什么重记**：12/16 后新增 action 的路由与规则（assemblySequence、operatorAccess、cad_see section/assembly、evidence、library LOD 等）让 cad-assembly（10,706）与 cad-toolbox（23,031）正文超过旧 +5% 基线；长解释仍在 `docs/llm/`，skill 只增短规则/路由，按门禁规则显式重记（增长见 diff）。`accept-skill-tools`/`token-budget` 守不回归。**已备**：`scripts/token-ab-report.mjs`（判定规则写死：两臂都通过且 ≥2/3 任务降 ≥20%，`--append` 写进实验报告）。**签收状态**：三任务 A/B **未做**（需真会话；发布前必须签收）。工具与判定规则已就绪，随时可跑（步骤见 `CHECKLIST-0.2.0-signoff.md` §3）| — |
| Q4 | P0 | **已实现 · 待签收** | 干净安装 / 升级 E2E + 问题收口 | **已落（2026-12-02）**：`accept-install` 做 Linux tarball 形状（664 项 / 10.5MB，无 src/、无 pearl 资产）、解包、`doctor --root`（含「preset 路径过期必须 fail 并给 fix」）、`setup` 修复后复检、0.1.2-preview.1 → 当前版本原地升级；首跑记录见 [INSTALL-E2E-2026-12-02.md](INSTALL-E2E-2026-12-02.md)。**余**：mac/win 同一 E2E（CI 矩阵有 win/mac，但跑的是 preview）、真实 `npm i -g`、离线/代理 registry、发布前 open P0/P1=0（需发布负责人确认）。 | 1–2d |
| Q5 | P1 | **已实现 · 待签收** | 用户文档 0.2.1-preview.1 覆盖 + 中英对照 | **已落（2026-12-02）**：[DOCS-COVERAGE.md](DOCS-COVERAGE.md) 覆盖 12 个主题（安装/首件/验证/视口/剖切/装配/测量/导出/交付/升级/排障/标准件），每行中英文件 + 关键词；`accept-docs-parity` 71 项（文件集/标题/`##` 数/0.2.x 版本串/图片引用/关键词）进 `accept:preview`；用户文档与根 README 的版本口径改为 0.2.1-preview.1，标准件「无工具入口」已删。**2026-12-24 一致性回填**：README / DESIGN / skills / docs 的面板跟随会话、DESIGN 路由计数、标准件 LOD、只读 action 清单已对齐；自动门禁覆盖见 P2-18。**余**：截图内容人工走查（像素是否过期），矩阵里已注明只校验引用可解析。 | 0.5d |
| Q6 | P0 | planned | 0.2.0 发布工程 | 版本号、release notes、迁移指南、CI 全绿、tag、npm staged（手机批准提示）、发布后 `doctor`/`verify`/安装冒烟、回滚包 | 1–2d |
| E0a | P0 | **已收口（2026-12-16）** | **交付证据基础：义务 / 见证 / 统一 resolver** | **已落**：`src/host/evidence/` 从 claims + manifest interfaces 派生 obligations、把 run 归一化为 witnesses、用同一 resolver 给出 `covered / inconclusive / failed / stale / missing / handoff / waived`；`deliver-plan` 的 claims + interfaces、`verify` 的 `checkClaim` + interface ledger、`delivery-audit` 的 claim loop / verify-scope / manufacturability floor 已接入。覆盖关系区分 `required ⊆ source`（允许额外当前 stock）、`any`、`exact`；接口 freshness 用全部 assembly 版本 + superseded 集，修正发电机 r076 / 涡扇 r031 / 减速器 r060 的 stock false-stale。audit 的 `make:<pid>` obligations 现在按 manifest 声明工艺派生（共享 `manufacturingRoute`：printability / sheet2d / turning / machinability），自定义或未实现 evaluator 的工艺成为显式 `handoff` 并报 `process-handoff` warning，不再被 FDM fallback 冒充；plan 的 P 行仍保留过程模型自己的投影，但共享 premise-stale 与工艺路由。证据：`accept-evidence-core` 69、`accept-three-examples` 10（三例 closure 回放；examples-next 缺则 skip）、`accept-interface-ledger`、`accept-plan-verdict`、`accept-retired-runs`、`accept-delivery-audit`、`accept-verify`、`accept-preflight` 全绿，`tsc --noEmit`。**边界**：行星减速器 assembly claim 显式 9 个 `versionIds` 但 r044 引用 15 个，仍作为精确 scope 的 stale 负样本（不修 claim，保留测试价值）。 **场地口径**：工艺义务接受该工艺声明的任一内置 evaluator，未知工艺 handoff、特殊判据由 agent 现场生成自定义检查。**标准边界**：plan/audit/verify 的 claim 存在性/覆盖语义仍未统一；audit 不应用 `agreement.scope`；manifest/contract/agreement 前提只在完整索引/plan 生效。 | — |
| E0b | P0 | **已收口（2026-12-16）** | **证据义务的范围与判据** | **已落**：新 run 写入 `witness { proves?, dependsOn }`（默认 versions=sourceVersionIds、checker.kind=run.kind，并自动写入当前 checker version/hash；调用方可补 profile hash、manifest/agreement revision、requestHash/options）；printability 写 profile hashes + profileSource，assembly-check 写 manifest hash / contractRevision / contractHash；旧 run 由 witness 归一化并从 report 补全 premise。Evidence Core 比较 profile 内容 hash、checker 实现指纹、manifest/contract/agreement revision 与当前值，不一致标 `staleProfileIds` / `stalePremiseIds`，plan/audit/verify/make observer 使用同一 `premiseStaleRunIds` 映射跳过旧 run；checker/manifest/contract/agreement 变化即让旧证据失效。`agreement.scope` 已映射到 obligations：`inEvidence` / `notPromised` 的 domain（geometry / assembly / motion / strength / flow / retention / manufacturability / appearance / review）按义务 domain 过滤，part id 按该 part 的版本过滤；`notPromised` 优先；命中范围外的义务保留可见但 `required:false` + `scopeNote`；未知 label 仅作声明上下文，不凭空造义务。**边界**：run.json 的 `supersededBy` 仍由 subject 生命周期维护；witness premise 变化通过 stale 生效，不回改历史 run。 **场地口径**：常用工艺内置，特殊工艺现场生成；manufacturing claim 支持 `versionIds` 范围。**标准边界**：core 21 / full 56 尚无专门回归；`agreement.scope.profiles` 未作为义务判据；audit 不强制 run profile id 绑定；checker 指纹是全局实现 hash。 | — |
| E0c | P1 | **已收口（2026-12-16）** | **证据生命周期、交付闭包与只读检查** | **已落**：`DeliveryReceipt.closure` 由同一 resolver 派生（scope 版本集、required obligation→witness、contextHash/snapshotHash；generatedAt 不进 hash；只在 receipt revision 仍是当前声明 revision 时附带），`replayEvidenceClosure` 可重算。结构化 waiver：`evidence-exceptions.json` 中匹配 obligation id 或 resolution code 的有效条目把 obligation 置为 `waived`（closure 里带 `waiverId`，过期条目不生效），与既有 finding 豁免共用一份用户决定记录。`present` 在导出前把 closure 收成硬门：`open` 直接拒绝，`covered` / `waived` / `empty` 才放行。新增只读 `cad_deliver({action:"evidence"})` 检查入口；`preflight` 复用 manifest/contract/版本都匹配的新鲜 assembly-check witness；多个同样新鲜的 assembly witness 按 timestamp + runId 确定性唯一解析。**边界**：`retire_run` 仍是人工撤回；自动 supersede 指针只沿用既有 subject 生命周期，premise 变化以 stale 表达。 **标准边界**：run.json 的 `supersededBy` 仍由 subject 生命周期维护；id-only waiver 不会清 delivery state 的 code-level warning；preflight 复用未比较 checker/superseded。 | — |
| F1 | P0 | **已收口** | 流体域闭合与「管外」审计 | 薄壁政策（`accept-fluid-wall-policy` 19）+ dx 收敛曲线（`accept-fluid-convergence` 9：0.90/0.82/0.32，**不收敛**，只可同 dx 比较）+ **粒子级约束**（`accept-fluid-constraint` 11：Ø34@dx1 穿透 7,098→0、到达率 0.031→0.385、`escaped+active=count0` 精确、关掉约束复现 7,098）+ **两引擎 parity 已跑**（py 0.3989 vs ts 0.3852，py 穿透 0）。环境注记：受限沙箱的 `~/.dsh` 只读，用 `DSH_CAD_PYTHON_ROOT=<工作区 symlink 目录>` 让 scratch 可写后 parity 真跑 | — |
| U14 | P1 | **已收口** | 任一检查一键重跑 | `run.json` 记 `request`；`check-rerun` 三态 direct/replay/needs-args；`repinRequest` 把版本钉到当前（joints 原样）；`simulate_stress` 的体已提取为 `runStressJob`（与工具同一实现）。证据：`accept-check-rerun` 37 项 + `accept-ui rerun-check` 11 项 + **`accept-stress` 37/37**（提取后的 job 真跑，`accept:release` 在可写 runtime 下 PASS） | — |
| U16 | P1 | partial | 结构化请求 + 几何标注 | **已有**：标注框（坐标随截图烘焙）、caption 带版本/相机/bbox、请求草稿输入框。**余**：草稿里的区域 bbox + 实测 + 目标值结构化字段；「一键发进会话」的请求对象（现在只是自由文本 note）。 | 3d |
| U17 | P1 | planned | 接口 / datum 可视化（9a） | 点契约表一行 → 高亮两个零件、datum 点之间画线、显示实测间隙 vs 容差；不预生成接口图 | 3–4d |
| U10 | P1 | planned | 大装配视口布局：图例收纳 | 42 件回放的图例默认单行摘要 + 展开限高 2 排/搜索/「只看运动件」；视口高度占比 ≥ 基线 +20%，DOM 断言图例 ≤2 排 | 2d |
| U01 | P1 | partial | 面板视觉重做（签收） | tokens/亮暗主题已落；**余**：同一任务在新旧 UI 各跑一次，截图对照 + 用户签收 | 2d |
| U02 | P1 | partial | 更多高质量示例 | 4 个新示例已入库；**余**：干净环境按 README 复现并记录耗时；旋梭 README §6 的 6 项未决 | 3–5d |
| R3/R6 | P1 | **已收口**（2026-12-03） | DSH 13 版本矩阵补跑 | 用 `0.2.1-preview.1` 最终包在 kern 里重跑 13 版本矩阵并回填 [DSH-MATRIX.md](DSH-MATRIX.md)：**12 PASS + 1 上游 BLOCKED**（`0.2.3-alpha.1`）。本轮顺带抓到并修复 `ctx.connection` 未注入的 bug——它让声明下界 `0.2.1-rc.2` 实际不激活（1/9），修复后 9/9。 | — |
| L16 | P1 | planned | 示例语料重跑 | `windup-frog` r064 整机演示重跑；`accept-verify` 期望更新；各示例的 verify/README/截图一致 | 2–3d |
| AP1 | P1 | **已开工（P0 已落，Q4–Q7 待签收）** | 外观前置化 v2 | v1 已落地（成套判定 + 包络预算 + 五条规则，DESIGN §34），**2026-11-02 因"判定后置→全量返工 / 外观面与结构面难分"暂停**。**P0（2026-12-01）**：`budget.json` 的 `groups[].exposure` 声明 + `check_appearance` 的声明/测量对账（只报不改判决）；`delivery_audit` 对 appearance 不产生 finding（2026-12-01 拍板：不 warn、不 block）；modeling skill 两句（可见棱按需倒角、`datum` 面不动）；APPEARANCE-PLAN 状态头与 DESIGN §34.7 纠偏。**Q6 Phase 0（2026-12-02）**：`baselineRunId` → 逐件 delta（±0.5 mm 死区）+ 最差坐标；不改几何。**余**：Q4 `internal` 组路由与剔除量、Q6 Phase 1（style 注入，暂缓）；Q5 已拍板仅 skill、Q7 已拍板不做门禁。方案与验收见 [APPEARANCE-FRONTLOAD-PLAN](../APPEARANCE-FRONTLOAD-PLAN.md)；已实现与缺口报告：[APPEARANCE-GAP-2026-12-02](../APPEARANCE-GAP-2026-12-02.md) | 待 Q 签收；P1 2–3d |
| U25 | P1 | planned | **面板 UI 大改（目标 0.3.0）** | **2026-11-28 用户定**：面板是逐项长出来的，控件位置、信息架构与视觉语言需要整体重做，不塞进 0.2.x。出口分两段：①**方案签收**——逐屏 UI 审计（对照 UI-PLAN 的 D/E/R/F/G 表）+ 控件去留表 + 重做方案，用户点头；②**落地**——按方案重做后，380/520/1100 三种栏宽 × 亮/暗两主题下 `accept-ui layout-*`/`theme-*` 全绿，旧控件表逐项有去留结论，并在 0.3.0 范围文档里列为交付项。局部修补（如 2026-11-28 的视图菜单合并）不算本项完成。**2026-12-19**：模型预览侧栏四段布局与五项页签已落地（选择栏 / 视口 / 详情区 / 状态栏；概览 / 关系 / 证据 / 导出 / 用法；选择栏只放项目和对象两个选择器），见 DECISION-LOG 2026-12-19、VIEWPORT-CHROME §11 与 `accept-ui selection-bar`；三视图图片导出与整机“全部零件图”打包粒度待确认。 | 方案 2–3d，落地 10–15d |
| P2-12 | P1 | planned | **剖面渲染相机按切后 bbox 重算** | 现状：`renderStlFramePng()` 用切前 bbox 的 target/modelDiagonal，切掉一半后零件偏出画面（参考会话 v002 剖面重试 6 次）。修：用 bbox∩半空间的切后 bbox；出口：剖面渲染测试/截图零件居中无裁切，`accept-section-cap-area` 仍绿 | 0.5d |
| P2-14 | P1 | planned | **外购夹紧件功能关系：开工清单 + check** | 十字夹 v001 远唇 Ø4.2 通孔（无螺纹，夹不紧）靠用户指出；旧 STL 缝 13 → 啮合 1mm；v002 中分 0 + 远唇 M4×0.7 → 5.4mm。出口：外购夹紧件 brief 必填（孔/缝切到孔/螺丝穿缝/近唇间隙+沉孔/远唇螺纹/啮合长度/单双/方向）；检查对 v001 无螺纹 fail、对旧 13 缝 1mm fail、对 v002 pass；带 accept 夹具 | 1–2d |

## 2.1 上下文治理（2026-11-30 立项；接 11-27 方案）

> 目标：项目从 20 件长到 200 件时，**单次请求的峰值基本不变**。主命题与顺序见
> `docs/DECISION-LOG.md` 2026-11-30「上下文治理立项」。C1–C5 不占用 0.2.0 的 17 项门禁，
> 但 C1 先行，因为它给后续裁剪提供当前数据。
>
> **C1（返回体积审计）2026-11-30 完成。** 证据：`npm run audit:return-volume`
> （`dsh-cad-harness/scripts/audit-return-volume.mjs`）+ [`RETURN-VOLUME-AUDIT-2026-11-30.md`](RETURN-VOLUME-AUDIT-2026-11-30.md)。当前 5 个 CAD 会话
> 的重读加权：`cad_assembly.validate` **15.6%**、`cad_simulate.motion` 7.2%、`cad_deliver.audit`
> 7.0%、`cad_part.generate` 5.8%、`cad_deliver.plan` 3.6%。P2 第一批据此改为
> validate / motion / deliver.audit / deliver.plan / assembly.check。

> **C3（facade 默认返回裁剪）2026-12-01 用户签收。** 五个 op 全部落地：
> `cad_assembly.validate`（378 对 → 8 对，−87.6%）、`cad_simulate.motion`（−29.9%）、
> `cad_assembly.check`（合成 100 对 undeclared，−44.9%）、`cad_deliver.audit`（−43.7%，blocked 全保留）、
> `cad_deliver.plan`（75 行 → 13 行，−57.2%，按 check 分组）。公共规则：超过上限才裁，小回复原样返回；
> 全量走 `includeDetails` / `includePairs` / `includeEvents`。
> 证据：`accept-return-shape` **57 项 PASS**；12 个相关 acceptance 全 PASS；`typecheck` / `build` 绿。
> **后续改动若触碰这五个 op 的默认返回，必须重跑 `accept-return-shape`。**

> **C3.1（plan attention 按 check 分组）2026-12-01 用户签收。** 原来的 20 行截断会整类隐藏：
> 真实 75 行计划里 coaxial 25 / printability 16 / review_visual 16 / distance 8 / motion 2，
> 前 20 行只覆盖 printability/review。现在保留全部 `fail` / `blocked`，`unobserved` / `warn`
> 按 `(status, check)` 分组，`rowGroups` 给 `count` / `exampleIds` / `nextTemplate`，每组 2 个例子；
> `includeDetails: true` 回全量，`maxExamples` 1–10。真实计划 **24,450 → 10,460 字符（−57.2%）**，
> 75 行 → 13 行，8 个 check 组全部可见。证据：`accept-return-shape` **57 项 PASS**。
> 签收不改变行为；后续改 plan 默认返回仍需重跑 `accept-return-shape`。

> **Python 用户包 / scratch（2026-12-01 用户拍板并落地）。** overlay 从
> `$DSH_HOME/cad/runtime/user-site` 移到 `$DSH_HOME/cad/user-site`（旧目录读取 fallback，
> 可写时一次性 `rename`）；`install` 记录 `approvedBy` / `approvalNote`（记录式，不硬拦）；
> worker scratch 与 `run_python` 临时脚本移到 OS 临时目录（`mkdtemp`，每进程 0700）。
> 证据：`accept-python-overlay` OK、`accept-python-overlay-move` **6/6**、
> `accept-tool-boundary` **256 PASS**、`accept-motion-nodrive` OK；`typecheck` / `build` 绿。
> 已知：`accept-python-worker` 的 2s 冷启动预算在本机实测 2.2–2.4s（环境/既有，不是
> scratch 路径导致），该项仍红。

| ID | P | 状态 | 事项 | 出口（可证伪） | 估时 |
|---|---|---|---|---|---|
| C2 | P0 | **已实现 · 未签收** | `cad_inspect versions` | **已落**：`list_versions` + `src/host/versions-index.ts`；每件一行（含零版本件），counts 取自 version manifest 的 `partId`，**不读** `parts[].versionIds`；不含 verdict；经 `resolveProjectCwd + projectStores` 读取，不调 `ensureProjectDir`，不落盘。证据：`accept-versions-index` **22 项 PASS**（含真实临时项目的读取路径与“不落盘”断言）；冰雪城堡语料 **24 件 / 76 版 / 680 字符**（≈170 token）。**签收状态**：未签收（需在真实项目里看一次）。 | — |
| C4 | P1 | planned | `cad_part brief`（`base: vNNN`）+ 叶子件判定 + 窄 preset | 纯投影；准入 = 接口 ≤3 且不在运动链；brief 含 step 0 bind、base 版本、1–4 条允许改动、gate、只交卷一次；不新增 delegate 工具 | 1–2d |
| C5 | P1 | planned | 真实语料复验 | 拿一个叶子件（角塔/雪花顶饰）跑"老会话 vs 新会话/子会话"，量主会话峰值、子会话返工轮次、总 token；不劣于基线才继续 | 1–2d |

> **项目执行计划（2026-12-01 已定入口，未实现）**：C1–C5 是上下文治理；用户提出的
> “确认方案 → 拆分工作 → 分步实施 → subagent 并行”是更大的项目执行计划，已记入 §4 的
> G1/G3 与 [`PROJECT-PLAN.md`](PROJECT-PLAN.md)。**入口已定**：`cad_session plan`；
> `cad_deliver.plan` 保持交付证据清单，不混入 project work items。

## 2.2 流体后端分层（2026-12-06 用户拍板）

> 设计/决策全文：[FLUID-BACKENDS.md](FLUID-BACKENDS.md)。
> 原则：一个 solver 契约 + 共用几何/BC/报告/验证；两条入口（global 快速 + project 裁决）；默认 native；lettuce/XLB 是独立插件；
> 一个可选 CFD venv；安装/按需安装都要用户同意；缺能力显式报 `capability-missing`。
>
> **2026-12-08 冻结（用户定）**：流体推进暂停，等方案想清楚再开。**完整状态见
> [FLUID-SUMMARY-2026-12-09.md](FLUID-SUMMARY-2026-12-09.md)**（能力/缺口/坑/重开顺序）。冻结时状态——
> 内流 G0 功能完整（单位 / Δp / 任意流向 / 任意开口 / 力 / LES / 响应一致套件）；
> 外流开放边界**未解决**（四种出口 + NEE 入口都失败，失败模式见
> [FLUID-OPEN-BOUNDARY-DESIGN.md](FLUID-OPEN-BOUNDARY-DESIGN.md)）；插值反弹已实现但未采用。
> **不要在没有新方案的情况下继续试开放边界**——每轮 3–5 分钟，且每次都能得到"稳定但错"的结果。
> 路线与分工另见 [FLUID-ROADMAP-2026-12-08.md](FLUID-ROADMAP-2026-12-08.md)（另一会话定稿）。
>
> **本轮完成/缺口/证据：** [FLUID-REPORT-2026-12-07.md](FLUID-REPORT-2026-12-07.md)。
> 已完成 F3/F4/F5.0/F5/V1/V2/V3/N15/G0-0/G0-0b/G0-1/G0-2a/G0-2b/G0-2c/G0-3/G0-4a/G0-5/G0-7（已从下表删除）；下表只剩未完成项（F6/F7/V4/G0-4b/G0-6a/G0-6b）。
> **顺序（2026-12-07 用户拍板）：** G0 → G1；F6/F7（solver 插件打包）等抽出手再做。

| ID | P | 状态 | 事项 | 出口（可证伪） | 估时 |
|---|---|---|---|---|---|
| F6 | P1 | planned | lettuce **DSH 独立仿真插件**（可选） | 不是本插件内部 adapter：独立包/manifest/版本/依赖/测试；核心只保留 contract；Poiseuille/通道与 native 同指标；总体积约 250MB；用户可见大小/许可证 | 5–8d |
| F7 | P2 | planned | XLB **DSH 独立仿真插件** + 3D 扩展 | 先作为 **test-only 独立插件**（默认锁不含 xlb/jax/warp）；3D STL/IBM/压力 BC；与 native 同 BC 的 cross-engine；不默认安装 | 10–15d（通道/STL MVP 口径；完整 v1 见 [XLB-PLUGIN-ASSESSMENT.md](XLB-PLUGIN-ASSESSMENT.md)，30–40d） |
| V4 | P2 | **partial** | 真实浏览器 UI 走查 | 1000×1000 Firefox 截图已看到 `r001` 的裁决卡（能流/置信度 low/理由/caveat）与「数据」按钮；**发现裁决卡右侧被裁切**，已用 `box-sizing`/`max-width`/`overflow-wrap` 修；**3D 视口空白未定位**；修后重建被无关 `overlay.ts: lineRefs is not defined` 页面错误挡住，待并发改动修好后复拍 | 1d |

### 2.2.1 设计约束：solver pack 是 DSH 独立插件（2026-12-06 用户指定）

**XLB / lettuce 不只是本插件的内部 adapter，而是可独立安装的 DSH 仿真插件。** 设计阶段就按独立插件做，不能等实现完再拆：

- 独立包/独立版本/独立依赖 lock/独立测试环境；XLB 先做 **test-only**，默认安装不包含 `xlb/warp/jax/jaxlib`。
- 独立 manifest：`id` / `version` / `capabilities` / `entrypoint` / `license` / `deps` / GPU / 安装大小。
- 通过 DSH 的 service/registry 注册 backend；核心只认 manifest 和统一的 geometry/BC/report/validation 契约。
- 核心不复制 solver 的 report/几何代码；solver plugin 也不复制核心的契约。
- 本插件默认只装 **native + numba**；XLB/lettuce 的 release burden 归各自插件。
- F6/F7 必须满足本约束；不满足就不算完成。

### 2.2.2 场景层与 G0–G2（2026-12-07 用户拍板）

> 设计全文：[FLUID-BACKENDS.md](FLUID-BACKENDS.md) §12。
> **通用性来自抽象，不来自精度**：目标锁“通用 + 低精度”；泵专用件（欧拉/滑移/单叶道/解析蜗壳）
> 只进测试标尺，不进产品。趋势的判据降为**响应一致**（有响应/方向/连续/可比），不要求灵敏度比。

| ID | P | 状态 | 事项 | 出口（可证伪） | 估时 |
|---|---|---|---|---|---|
| G0-4b | P0 | **partial** | 插值反弹（曲壁） | **已实现**（`_stream_ibb`，`--ibb`，默认关）：φ 符号来自网格、模来自 trimesh，`q=0.5` 退化为普通反弹。**未采用**：直管上 Δp 被推高 ~5% 且收敛反而更慢（阶梯 0.7% vs IBB 5%），缺曲壁基准。出口：拿到圆柱/弯管基准后判定“更快收敛”，否则保持默认关 | 3–5d（剩余为基准） |
| G0-6a | P1 | **blocked（2026-12-08 冻结）** | 外流开放边界（设计稿见 [FLUID-OPEN-BOUNDARY-DESIGN.md](FLUID-OPEN-BOUNDARY-DESIGN.md)） | 三种出口全试过、全败（球 D=10/Re100）：压力出口 Cd 3.18→4.37 随步数上升、平衡差 202；do-nothing 质量漂移 16%、平衡差 472；一阶对流松弛直接发散（质量漂移 7.8 万%）。**追加证据（第四轮）**：出口改成“只替换入流方向”的 Zou-He 后，内流直通道稳定且剖面几乎不变（峰值比 1.030 vs 1.033，质量漂移 1.35%），但**外流球体仍然发散**——说明问题不止在出口：自由滑移箱体 + 全脸速度入口 + 体内物体的组合本身不稳。**阻塞条件**：开放边界要成对设计（特征边界/海绵层 + 质量修正），且入口也要从“全脸强制速度”改成远场条件。**判据**：球 Cd 落进 1.09±25% **且** 控制体平衡与 MEM 差 <5%。冻结原因与重开顺序见 [FLUID-SUMMARY-2026-12-09.md](FLUID-SUMMARY-2026-12-09.md) | 5–8d 设计 |
| G0-6b | P1 | planned | 外流场景（在 G0-6a 之后） | box 构造 + 自由滑移侧壁 + Cd/Cl + 翼型/车身基准；同时给 G0-4b（插值反弹）提供球/圆柱判据 | 4–6d |

| G1-1 | P1 | planned | 旋转区域（通用） | 区域标记 + 角速度 + 参考系 + 界面；泵/风机先做；出口只到可行性/量级，不做最优选型（[FLUID-ROADMAP §1](FLUID-ROADMAP-2026-12-08.md)）；螺旋桨 moving IBM 另计 25–50d | 15–25d |
| G2-1 | P2 | planned | 自由液面 | fill-fraction 单相；水面船舶兴波阻力；不回 MPM | 20–30d |

**外部对照（都不进产品）：** XLB=同方法回归（test-only）；OpenFOAM=异方法量级（离线跑一次，golden 冻结进仓库）；
实验=唯一“正确”。

## 3. P2 排队

| ID | P | 状态 | 事项 | 出口（可证伪） | 估时 |
|---|---|---|---|---|---|
| U27 | P2 | partial | **注意力管理**：`@` 选零件/装配体 + 点标记打开面板 + agent pin（面板内独立「待关注」分区）。设计见 [ATTENTION.md](ATTENTION.md)。呈现用回合尾小条/状态条（C 形态），不接管 `cad_deliver` 卡片。**2026-12-04 已落**：`@` 组与点击、`cad_deliver invite`、per-session 存储、面板状态条 + 「待关注」分区 + 退回（手动导航让位）、回合尾小条（同轮折叠）、交付成功失效、面板关闭时自动拉起并定位（含手动打开后的补定位）；**2026-12-04 已合 main**（feat/attention，20 提交）；**2026-12-25 范围与显示更正**：`@` 只在营造模式、只取当前工作目录，显示可读属性标签并新增装配体运行引用；**待打磨**：定位链路已在真实 GUI 跑通，状态条交互（就地选最近一条、×、打开/知道了）已补，仍需按使用手感继续修（ATTENTION §7 的六条出口未逐条人工确认） | 出口：① `@` 菜单只在营造模式出现，按当前工作目录列出零件与装配体，点选显示可读属性引用，点引用打开面板并定位到 head/运行（三态一致）；② agent pin 一条 `vNNN` 后，面板「待关注」分区出现 1 条未读，刷新后仍在；③ 同零件出现 `vNNN+1` 后该条自动消失（无清理任务参与）；④ 人手动导航后状态条让位、分区未读计数不变；⑤ 交付成功后该条失效；⑥ `[← 退回]` 回到 agent 跳转前的选择。原则：人导航、agent 提议，agent 不得替人移动视图（现行"有新产物就拉起面板"随之退役）。不进门禁；0.2.x 只做门禁/正确性修补 | 3–4d（3 块，见 ATTENTION §9） |
| U26 | P2 | planned | **爆炸视图进一步优化**（2026-11-29 用户：仍不满意，暂先这样） | 现状（提交 `a097e6d`）：基座不动、按「相对基座偏移最大的轴」分向、同轴件按投影排序让开、总展幅封顶 1.6×装配对角线；球阀 100% 两两重叠 8→3，绕线器 12→7。**余**：① **有 datum/接口时按装配语义定方向**，不再从包围盒猜——球阀的球应沿流道轴从两阀座之间退出（判据：球的方向与流道轴夹角 ≤5°；现在沿 −Z）；② **100% 时两两重叠对数为 0**（球阀、绕线器两个语料各跑一次，用 STL 包围盒复算，可证伪；现在 3 / 7）；③ **逐件手动拖开并记住偏移**（现在只有整体滑块；重开视图保持）；④ 用户目视签收。依据：DECISION-LOG 2026-11-29、DESIGN §41 | 3–5d |
| U23 | P2 | planned | 带标尺的视图导出 | PNG 带比例尺，可选分辨率/透明背景，标注已烘焙 | 0.5–1d |
| L10 | P2 | planned | STEP 完整导出路径 | STEP 回读往返；B-rep 与 STL 体积/bbox 一致性；三平台 smoke | 3–5d |
| P2-10 | P2 | partial · 契约已收口（2026-12-14） | **装配可装入性**：只判位姿干涉，不判"件能不能装进去"。最容易看懂的例子：一个**圆环** + 一个**两头大中间细的哑铃**——环的内径比哑铃最细处大，现有的直径比较就认为"过得去"，但哑铃的粗头根本穿不过环；缺的是**沿一条路径的扫掠**，不是某一个截面上的直径比较。真实案例：v029 底座档条横在轴孔正上方，轴的下压路径被堵死，45 对干涉全绿，是用户看图发现的；小型万向节的封闭耳孔 + 独立销同理，只验了装好后的状态。**2026-12-10 已落（① ③）**：契约 `node.insertions`（part-local datum、直插、`travelMm` 不得短于清空距离）+ `cad_assembly` check 扫掠，四态 `free` / `blocked-until`（顺序见证，不算缺陷）/ `blocked`（overallStatus=fail → `latest-assembly-check-failing` 挡住交付）/ `skipped`；证据复用同一次 assembly-check；`accept-insert-path.mjs` 65 项（万向节四销 free、焊接横档 blocked @+Z 1.5mm、独立横档 blocked-until、短 travel/坏 datum/pose 件 skipped、压装声明/超限警告/未声明阻断/越界阻断、openedBy 位姿开路径/位姿干涉/坏 joint、needsPose、审计 insertion-warning、printInPlace 间隙/不可拆、twistDeg 旋锁/转动碰撞、unseatMm 预行程、snapFit 弹性/应变不验、plan_paths 批量算子 + 工具面）。**2026-12-11/12 已落 ② 必选**：每个 part 必须有且只能有一条 `insertions` 或 `insertionWaived`；无 datum 用 world `axis`；单零件短路、pose 烘焙；缺路径/一件多条都 `fail`，交付审计 `insertion-missing`；整单 `legacy` 后门已删；`plan_paths part:"*"` 批量出候选；**2026-12-13 `attachedTo` 成组**（成员随 host、合并刚体扫掠、覆盖计 grouped）；**子装配单元（递归）**（每层 assembly 一条 axis 路径，内部直接子各自 path/waiver；检查与 plan_paths 都按层）。**余**：twist / 多段路径；43 件 benchmark、交付证据、合并 main 的收尾清单见 [INSERT-PATH-CLOSEOUT-2026-12-14](INSERT-PATH-CLOSEOUT-2026-12-14.md)；v029 与 28 份语料回填（508 个 part 目前 0 条声明，用户已置为不管）。 | 出口：`cad_assembly check` 对一条插入路径给出 free / blocked-until / blocked + 阻挡件与距离。fixture ③ 销插进闭合耳孔（free）→ 万向节已覆盖；fixture ① 圆环 + 哑铃 / ② v029 底座 + Ø16 轴 → 用合成横档（焊死 blocked、去掉 free、独立件 blocked-until）代，真实语料回填后替换 | 2–3d（① ③ 已用 ~1d） |
| P2-11 | P2 | planned | 珍珠 observer 去珍珠化 | `verify` 仍直接 import `src/host/pearls/{failure,ledger,model,observe,rulepack,registry,types}.ts`（7 文件 / 1,211 行，文件头有 KEPT/TODO(refactor)）。出口：把 observeBrief/observeMake/observeModel/observeFit 与 failure 类型移进 `verify/`（或独立模块），`grep -rn "src/host/pearls" src/` 只剩 0，删掉 7 个文件，`accept-verify` / `accept-rulepack` / `accept-fit-observer` 仍绿 | 1–2d |
| P2-13 | P2 | planned | **`views: []` 按显式空视图尊重** | `generate` 显式传 `views: []` 仍被强制 top+iso，warning “views: [] was overridden”，与文档不一致。出口：空视图不产图、无 warning；单测/验收 | 0.5d |
| P2-15 | P2 | planned | **视口 renderer 复用：只换场景，不建新 WebGL 上下文**（2026-12-17 评估）。**现状与根因**：主面板每切一次版本都 `new WebGLRenderer` 再 `forceContextLoss`（`panel.ts` 的场景构建 effect 依赖 `meshSource?.key`），回放 `playback.ts` 与本地 STL `local-file.tsx` 同构。每次切换重建 WebGL 上下文、`EffectComposer`/`SSAOPass` 与 HalfFloat 4×MSAA render target，并重编译 shader；高 DPI/宽侧栏下 GPU 显存反复涨落，且渲染循环不空闲持续出帧，放大为浏览器与系统卡顿。2026-12-16 已先修同一条路径的主线程三项（`creaseLineGeometry` 430k 面 923→275 ms、下载进度 10 Hz 节流、主网格 geometry/material 显式 dispose），**上下文与后期管线重建仍在**。**做法（先只做面板）**：把现有场景 effect 拆成「renderer/context 生命周期」与「场景生命周期」两个 effect；renderer 只建一次，版本切换只 dispose/替换 scene-owned 对象（geometry、material、灯光、棱线、地面、inset、measure 等）；若要真正削掉显存波动，还需复用 `EffectComposer`/`SSAOPass` 的 render target，而不仅是 renderer。保留 `__renderer`/`__mesh`/`__sceneVersion`/`__camera`/`__controls`/`__ssaoPass`/`__edgeOverlay`/`__sectionGroup` 等验收钩子与 `glEpoch` 的上下文丢失恢复语义；回放与本地 STL 作为二期统一。**风险**：中高——复用 context 后任何漏 dispose 的 GPU 对象会跨版本累积（当前 `forceContextLoss` 掩盖了这类漏放）；异步加载取消/竞态、旧 scene 资源与共享 geometry（主网格/inset/剖切孪生）的生命周期都要重审；大量验收钩子依赖旧 effect 的重建时序。**排期结论**：不适合放进 `0.2.2-preview.1`——属结构性渲染重构，当前版本线只做门禁/正确性修补；建议与 0.3.0 的 U25 视口/面板重做一起评估，或在 0.2.x 后续单独排期。 | **出口（可证伪）**：连续切换 N 个版本后 `__renderer` 对象身份不变、不新建 WebGL context（计数 0）；`renderer.info.memory.geometries` / `textures` 在切换回同一版本后回到基线（不随切换次数单调增长）；`accept-ui webgl-recover`、`big-mesh`、`orbit`、`section-*`、`accept-lighting`、`accept-crease-edges`、`accept-mesh-cache` 仍全绿；真机 430k/1M 面连续切版本无长任务卡顿。 | 面板 2–3d（实现 1.5–2.5d + 验收 0.5–1d）；五视口统一 4–6d |
| P2-18 | P2 | **已收口**（2027-01-01） | **文档语义一致性门禁** | 2026-12-24 审查发现现有门禁只覆盖结构化事实（工具面/版本/双语结构），面板跟随会话、DESIGN 路由计数、library LOD 文案、只读 action 清单仍会漂移；本轮人工修复见 Q5。出口：上述四类各有可失败断言（负样本能复现旧文案/旧计数），纳入 `accept`；`accept-docs-consistency` / `accept-docs-parity` / `accept-skill-tools` / `accept-sandbox-policy` 全绿；**2027-01-01 已落**：`accept-docs-consistency` 增加四类语义事实（面板跟随会话、DESIGN 路由/helper 计数、library LOD、只读 host action）及 BOM gate、工艺 evaluator、motion gear/scanJointPairs、DSH 事件边界、单包 README 的断言与旧文案负样本；126 项 PASS。**余**：5 个中文 Agent 长文档正文仍是英文，见 P2-19。 | — |
| P2-19 | P2 | planned | **5 个中文 Agent 长文档正文仍是英文** | 2027-01-01 语义门禁审计发现 `docs/llm/{conventions,modeling,manufacturing,traps,verify}.md` 的正文仍是英文（CJK 0.2–0.9%），`docs/en/llm` 的英文镜像与它们大段重复。`accept-docs-consistency` 现以 WARN + `knownEnglishBody` 已知名单独标记；新增文件会因 CJK 比例门禁失败。出口：五个文件正文翻成中文并移除例外；`accept-docs-consistency` / `accept-docs-parity` / `accept-i18n` 全绿。 | 2–3d |

## 4. 长期 / 待想清楚

| ID | P | 状态 | 事项 | 说明 |
|---|---|---|---|---|
| G1 | P1 | planned | 项目执行计划工件 | plan schema（需求→阶段→work item→依赖→gates）+ 只读 projection；work item 的 status 从 contract revision / versions / runs 推导，不手改；每个 work item 必须有 gate；≥3 阶段；入口 = `cad_session plan`（见 [`PROJECT-PLAN.md`](PROJECT-PLAN.md) §5）；回放同一需求，版本数 −30%、漏孔级联 0 次 |
| G2 | P1 | planned | 大项目混乱归因摸排 | 计划优先 vs 无计划两组，记录返工轮数/触及零件数；产出归因表，先于 G1 |
| G3 | P1 | planned | 计划驱动的并行实施（subagent） | 从一个真实大项目取 ≥2 个叶子 work item，按 `base: vNNN` brief 交给 subagent/workflow 并行；量墙钟、主会话峰值、返工轮数、契约漂移；目标墙钟 −30%、返工不增、`cad_deliver.audit` 仍绿；**插件只产出 parallelGroups + brief，不派 agent**；依赖 C4/G1；估 2–3d |
| E1 | P1 | partial | 引擎×大项目量化 | 回顾已完成；余：受控 pilot（3 task × 5 会话/组，补 token/墙钟仪表），再决定是否扩到 40–60/组 |
| U13 | P2 | triggered | 优化历史版本的选择与展示方式 | 占位，不预设做法；触发 = 想清楚用户在什么场景下要找旧版/对比/回看 |
| P2-17 | P2 | triggered | 大装配 check 跨 check 增量模式（暂缓） | 只重算变更零件、复用旧结果；当前已做同 check 去重 + 有界缓存，真正的跨 check 增量未做。报告：[20261224_design_loop_remediation_report.md](../../experiments/20261224_design_loop_remediation_report.md)。当前全量 check 7–41s，收益上限约 10–25s/次、token 收益接近 0；成本（dirty-set/顺序依赖/证据 freshness/持久化/验收）远高于收益。**触发条件（满足任一再做）**：① 单次全量 check > 2–3 分钟；② 装配到几百件；③ 小改动重查非常频繁；④ UI 需要“改一个零件后实时插入性预览”。若做，先做“同请求持久缓存”或“明确标为非交付证据的增量预览”，不要直接做会污染证据的权威增量；先 A/B 证明每行与全量一致 |
| U24 | P3 | triggered | 版本/运行备注 | 确有需要时再做：给版本/run 写一句人话，sidecar 存储、列表可见、可搜索 |

## 5. 中远期（不排期）

> 这些不是当前工作；细节在来源文档。第三引擎/社区接入仍按 2026-11-19 的引擎纪律，不因讨论自动进表。

| ID | 事项 | 一句话 |
|---|---|---|
| L2 | 判据供给产品化 + 标定 | `assembly.json` 成为构建产物；coupon 实测回填 tolerance/壁厚/卡扣 |
| L3 | 装配清单 v2 + 装配级版本图 | 跨层变换、端口解析、`review: auto\|human` |
| L4 | 物理验证回路 | 试打/卡尺/拉脱回填 profile 与 tolerance |
| L5 | 检查器标定 + bench 重跑 | 50 个已知缺陷的检出率/误报率；新 SUT 指纹 |
| L6 | 权威编辑 + 回滚 | 版本标签/HEAD/回滚；审批判定归 agent（2026-11-26） |
| L9 | 会话显式绑定 / 稳定 id | 创建时选项目、恢复确认、移动/多人/跨机 |
| L12 | 研究储备 | 弹性本构 / 特征识别 / pixel-unproject |
| L13 | 平台与分发 | Win/mac 全矩阵、安装/升级路径；市场另议 |
| L14 | 多用户/云/移动 | 按 PROJECT-SCOPE 触发条件再评估 |
| L15 | 外观线：参考 open-design 的协作/评审形态（长期） | **只作用于外观子线，不改变项目主目标（机械设计 CAD harness）**。参考 open-design 的四点：local-first、开源、agent 驱动、代码/版本产物——落到外观线就是“外观契约、评审、复验都在文件与版本里，git 和会话可协作”。不是要做工业版 open-design，不是 SaaS/画布，不按竞品排期。边界见 §5.1 |


### 5.1 L15 的边界：外观子线的长期形态，不是项目转向

**背景（用户 2026-12-02 澄清）**：外观这块可以参考 open-design 做长期目标；**不是整个项目转向**，
项目主目标仍是机械设计的 CAD harness。本项只作用于外观子线，不反向定义项目。

**参考 open-design 的四点（形态，不是产品）**：

1. **local-first**：外观契约、报告、基线都是工作区文件，不是云端对象；
2. **开源**：规则、阈值、夹具可被审阅和替换，不锁进黑盒；
3. **agent 驱动**：会话里的 agent 能读、能改、能复验，不靠一个专用 UI；
4. **代码/版本产物**：外观结论落在版本、run、report、delta 上，git 能 diff。

**不做**：工业版 open-design 的复制品；SaaS/账号/权限/计费/云同步；画布/白板/评论 UI；审美评分；
新增 delegate agent（subagent 归 DSH）；按 Vizcom/Realibox 的功能表排期。

**与场地原则的关系**：HARNESS §6.1（场地不是产品）与 §11.17（场地优先于产品）不变；本项不新增常驻服务、
不改变项目定位。同类产品（Vizcom Workbench、Realibox、Womp）只作为“生态位存在”的背景，不是追赶目标。

**触发条件**：外观线出现真实任务——需要两个会话/两个人完成“外观评审 → 修改 → 复验 → 交接”，
且现有 DSH + git + 版本/run 做不到。先记录缺口与替代路径，再按场地 ROI 裁决。

**判据**：不新增常驻服务，用 DSH + git + 版本/run 完成一次真实的外观评审与复验；做不到就记录缺口，
不扩成产品。

---

## 6. 来源索引

| 来源 | 里面有什么 | 对应 |
|---|---|---|
| [RELEASE-0.2.0.md](RELEASE-0.2.0.md) | 0.2.0 准生产基线的目标、17 项门禁、争取项、里程碑与证据 | Q1–Q6 及全部门禁 |
| [PLAN-2026-11-26.md](../PLAN-2026-11-26.md) | 流体/视口/大项目/引擎对比的证据与设计 | F1、F2、U10、U11、G1、G2、E1 |
| [FLUID-BACKENDS.md](FLUID-BACKENDS.md) | 流体后端分层：默认 native、可选 lettuce/XLB、venv/安装同意、能力矩阵与验收 | F6/F7、V3 |
| [FLUID-REPORT-2026-12-07.md](FLUID-REPORT-2026-12-07.md) | 流体后端/可视化工作总报告：已完成、缺口、证据、复现 | 本轮完成度 |
| [PLUGIN-GAP-2026-11-26.md](../PLUGIN-GAP-2026-11-26.md) | 插件能力快照与逐条确认记录 | U10–U24 |
| [UI-PLAN.md](../UI-PLAN.md) / [UI-EXECUTION.md](../UI-EXECUTION.md) | 面板 D/E/R/F/G 表与施工历史 | U11、U15、U16、U19 |
| [RELEASE-NOTES-0.1.2.md](RELEASE-NOTES-0.1.2.md) | 0.1.2 发布说明与证据 | R3/R6 |
| [DSH-MATRIX.md](DSH-MATRIX.md) | 26 版本矩阵实测表 | R3/R6 |
| [ASSESSMENT-2026-10-28.md](ASSESSMENT-2026-10-28.md) | G1–G8 缺口与路线 | L2–L5、L12 |
| [DESIGN.md §12](../../DESIGN.md) | 当前主线/待办/长期 | L3、L6、L12 |
| [PROJECT-SCOPE.md](PROJECT-SCOPE.md) | B/C/D 路线与触发条件 | L9、L14 |
| [DECISION-LOG.md](../DECISION-LOG.md) | 历史取舍（append-only） | 全文 |
| [ATTENTION.md](ATTENTION.md) | 注意力模型：原则、生命周期、两个面、存储与实施切片 | U27 |
| [examples/README.md](../../examples/README.md) | 示例/归档/题库索引 | U02、L16 |
| [HARNESS.md §10](../../HARNESS.md) | 开放化顺序 | L13 |
| [docs/README.md](../README.md) | 文档地图、权威顺序与“同一事实一个权威”规则 | P2-18 |
| [20261215_cross_clamp_mode_compare.md](../../experiments/20261215_cross_clamp_mode_compare.md) | 标准模式 vs 营造模式：十字夹 v001/v002、1mm→5.4mm 啮合、剖面相机/`views: []` | P2-12–P2-14 |
| [20261215_three_examples_plugin_stage_report.md](../../experiments/20261215_three_examples_plugin_stage_report.md) | 三个 CAD 示例的 plugin 视角对照、token/plan/证据缺口与 Evidence Core 提案 | E0a–E0c |
| [20261224_design_loop_remediation_report.md](../../experiments/20261224_design_loop_remediation_report.md) | 工具契约发现（全局 help 索引）、交付门批量 retire、几何语义自检；大装配 check 性能与跨 check 增量成本/收益 | P2-17 |

## 7. 更新纪律

1. **本文件是唯一 TODO 索引。** 新计划先在来源索引登记，再在表里加行。
2. **完成后删除该行**，不保留“已收口”表；历史看归档文件或 git。
3. **状态只在这里改。** 来源文档只写设计细节，不写第二份状态。
4. **顺序冲突时**：本文件决定顺序/状态，来源文档决定设计细节。
5. **新增“未决”时**：要么进 §4（待想清楚/triggered），要么进 §5（不排期），不要留在正文里当注脚。
6. **引擎纪律（2026-11-19）**：第三引擎和社区适配不因讨论自动进表；必须用户拍板并满足触发条件。
7. **版本事实以 npm registry + git tag 为准**：不保留会过期的“latest 坏包”断言。
8. **staged 审批优先走手机（2026-11-26）**：`npm stage publish` 后 CLI 无 approve/reject 权限时，先提示用户用手机 npmjs.com 批准。
