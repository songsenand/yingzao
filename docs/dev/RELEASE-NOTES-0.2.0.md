# 0.2.0 发布说明（草案）

> **2026-12-02 版本线变更**：**不打 `0.2.0` tag**；下一版改为 `0.2.1-preview.1`（DECISION-LOG 2026-12-02）。
> 本文的范围、17 项门禁与证据继续有效，作为 `0.2.1-preview.1` 的发布说明；标题保留 `0.2.0`
> 作为门禁基线名，`package.json` 已 bump 为 `0.2.1-preview.1`。

> **状态**：**未发布（准备中，2026-11-30 起草）**。本文只描述"这一版包含什么、证据在哪、还差什么"；
> 逐项状态以 [TODO.md](TODO.md) §0.1 为准，目标与验收见 [RELEASE-0.2.0.md](RELEASE-0.2.0.md)。
>
> **基线**：`v0.1.2-preview.1`（2026-11-26 发布，gitHead `d229536`）。
> **范围**：0.2.0 的 **17 项门禁**——13 项功能/工具面（Q2、Q1、U20、U21、U12、U11、U19、U15、F1、F2、N15、U14、U22）
> 加 Q3–Q6（兼容、安装、文档、发布工程）。
> **发布形态**：**取消原计划的 `0.2.0-preview.1` 预发布**，直接准备正式版（2026-12-02 起版本号为 `0.2.1-preview.1`）；17/17 之前不打 tag。

---

## 1. 门禁状态（17 项）

| 项 | 状态 | 证据（可复跑） |
|---|---|---|
| **Q2** 工具面 v1 冻结 | ✅ 收口 | `TOOL-SURFACE-V1.json`（9 面 × 48 action；2026-11-29 增 `cad_part retire`，2026-11-30 增 surface-only `cad_deliver present` / `defer`）+ `accept-tool-surface` + `accept-cad-all-surfaces`（元数据派生，非字面量） |
| **Q1** token 预算 | ⬜ 已实现·未签收 | `accept-token-budget`（基线固定前缀 5,930 chars / 45 个 legacy 工具 104,675 chars，降 94.3%；`docs/TOKEN-BASELINE.json`；2026-12-09 实测 6,017）+ `experiments/20261127_0.2.0_token.md`；**缺 3 任务 A/B**（需真会话） |
| **U20** 剖切（沿视角 + 深度）+ 封盖 | ✅ 收口 | 模式＝轴切 / **沿视角**（点「剖切」时按当前屏幕取面，剖切中旋转切面固定，关掉再开按新视角重取；默认切掉近侧一半，剖面正对用户；角度滑块已删）；`accept:section-cap-area`（独立面积判据 + 立方体自测 + **质心**）对探针 2 件 + 语料 4 件 × 4 法向 × 9 深度**全 0.00%**；封盖平移缺陷已修（镜筒 33mm 偏移，新增质心/包围盒判据）；`accept-ui section-free`（24 项）；维护者 2026-11-27 目视确认 |
| **U21** 大网格进度 + WebGL 恢复 | ⬜ 已实现·未签收 | `accept-stream-progress`（17 项）+ `accept-ui webgl-recover` + **百万面实测**：999,698 tri / 47.7 MB，传输 188 ms、解析 82 ms、首帧 74 ms、稳态 63.9 ms/帧（`accept-ui big-mesh`）；**缺真机切标签页** |
| **U12** 装配逐件显隐/隔离/高亮 | ✅ 收口 | `accept-ui assembly-hide`（11 项） |
| **U11** 视口导航 | ✅ 收口 | `accept-ui views`（13 项）+ `accept-viewport-orbit`（视图数学 +14） |
| **U19** 面板审计视图 | ✅ 收口 | `accept-audit-gaps`（19 项）+ `accept-ui audit-view`（8 项） |
| **U15** 测量四族 + 历史 | ✅ 收口 | `accept-measure-families`（33 项）+ `accept-ui measure-families`（8 项） |
| **F1** 流体域闭合 | ✅ 收口 | `accept-fluid-wall-policy`（19）+ `accept-fluid-convergence`（9，结论：到达率**不跨 dx 收敛**）+ `accept-fluid-constraint`（11：Ø34@dx1 穿透 7,098→0、到达率 0.031→0.385、`escaped+active=count0` 精确、关掉约束复现 7,098）+ **两引擎 parity 已跑**（py 0.3989 vs ts 0.3852，py 穿透 0） |
| **F2** 流轴与短粗件 | ✅ 收口 | `accept-fluid-axis`（15 项，含旧规则反证） |
| **N15** 流体进度/取消 | ✅ 收口 | `accept-fluid-jobs`（22 项，真子进程 kill 后 0 ms settle、无孤儿）+ `accept-ui fluid-job`（7 项） |
| **U14** 检查一键重跑 | ✅ 收口 | `run.json` 记 `request`；`check-rerun` 三态 direct/replay/needs-args；`accept-check-rerun`（37）+ `accept-ui rerun-check`（11）+ **`accept-stress` 37/37**（提取后的 `runStressJob` 真跑） |
| **U22** BOM CSV | ✅ 收口 | `accept-bom-csv`（22 项）+ `accept-ui bom-csv`（8 项，下载字节被截获校验） |
| **Q3** 前向兼容契约 + 回归 | ⬜ 进行中 | 待写 `docs/dev/COMPATIBILITY.md`；待建 0.1.2 golden 项目回归、工具契约快照只增、未知 schemaVersion 拒绝 |
| **Q4** 干净安装 / 升级 E2E + 问题收口 | ⬜ 进行中 | 13 版 DSH 矩阵已于 2026-12-03 用最终包复跑并回填（12 PASS + 1 上游阻塞）；仍待 Linux/macOS/Windows 干净安装与 0.1.2 → 0.2.0 升级 |
| **Q5** 用户文档覆盖 + 中英对照 | ⬜ 进行中 | 待补 0.2.0 覆盖矩阵（含零件注销/发布说明）；待建中英文件集/标题/版本 parity 门禁 |
| **Q6** 0.2.0 发布工程 | ⬜ 进行中 | 待定稿版本号、迁移指南、tag、staged publish、发布后 doctor/verify/安装冒烟与回滚包 |

**汇总：12 项功能门禁收口、1 项「已实现·未签收」（Q1 需真会话 A/B）；U21 已于 2026-12-02 真机签收。** Q3 已收口；Q4/Q5 已实现待签收；Q6 未开工。**17/17 之前不发布**。**17/17 之前不发布**；不把未收口写成通过。

---

## 2. 本版做了什么（按用户可见能力）

### 2.1 视口能回答"是什么、多大、哪一步没跑"

- **测量四族**（U15）：距离 / 三点角度（量中间点）/ 剖面面积 / 孔径（Ø 等效直径），测量条目可改名、
  可删除、随截图说明带走；
- **视口导航**（U11）：「视图」菜单给前/后/左/右/顶/底 + 等轴，透视↔正交，复原/Home；
- **装配逐件显隐/隔离/高亮**（U12）；
- **剖切（沿视角 + 深度）+ 封盖**（U20，已收口）；
- **审计视图**（U19）：机器页一问"哪一步没跑"，按判定分序列出，点行跳到对应的 run/version。

### 2.2 长任务不再"看起来卡死"

- **流体进度与取消**（N15）：`{type:'progress'}` 在途帧 → 面板「流体 40%（已跑 400/1000 步）」+ 取消
  （取消 = 杀求解器进程，不是放下 promise 不管）；
- **网格下载进度 + WebGL 上下文自动重建**（U21）：1M 三角形 47.7 MB 有进度、有首帧数字。

### 2.3 验证更诚实

- **F2**：流轴由**内腔**决定（Ø44×30 不再被驱动着横穿管壁），`axisSource` 记录谁决定的；
- **F1**：薄壁政策（<2 格自动细化 / 拒绝 / 显式 dx 标注）+ **粒子级约束**（穿壁/出域粒子被挡回，
  穿透 7,098→0，守恒 `escaped+active=count0`）+ **dx 收敛曲线的结论**（到达率不可跨 dx 比较）；
- **U14**：`run.json` 记请求，检查可一键重跑，arg-requiring 的旧运行**如实拒绝**并列出缺失输入。

### 2.4 废弃的设计可以退出，但历史不丢

- **零件注销**（2026-11-29，非门禁项但属于 0.2.0）：`cad_part` (`retire`) 把废弃零件置为第三态，
  版本/STL/run/名字全部保留、可 `undo`；默认 `contract:"cascade"` 通过**一次密封契约 revision**
  清掉对应装配节点与依赖接口，面板折叠「已注销」，preflight/审计不再要求它，`write_assembly`
  拒绝新增指向注销件的节点。证据：`accept-parts-retire`（37 项，含连续 3 轮注销后活契约 0 幽灵）。

### 2.5 交付通道由 CAD 门控

- **`cad_deliver` (`present`)**：参数是 `{versionId, format}`；先查交付状态（blocked / ready + warnings）并确认该版本在当前装配里，未就绪返回 NOT DELIVERED 且**不生成、不挂文件**；就绪才由插件生成字节、算 sha256、一次性交接给 core `present`，成功后写 `cad-data/delivery-receipt.json`。core `present` 的任意 CAD 路径会被拒绝；单版本导出草稿/旧版本也按 blocked 处理（confirm + 未验证标记）。**warning 必须先在 `evidence-exceptions.json` 里用 `finding` + `reason` + `expiresAt` 解释，否则 present/export 都拒绝**（unexplained warning 使 state 保持 blocked）。它是 surface-only action（不进全局旧工具表），证据：`accept-present-channel`（14 项）、`accept-present-gate`（14 项）。
- **`cad_deliver` (`defer`)**：当前 revision 暂不交付时，agent 必须给理由；它停止该 revision 的提醒，
  新 revision 需要重新 defer。证据：`accept-delivery-gate`（36 项）。
- **开工闸门（brief）**：空白项目、以及没有 `brief` 的旧项目，`cad_part` / `cad_check` / `cad_simulate`
  / `cad_assembly`（`write`/`info` 除外）会被拒绝，直到在装配清单根节点写 `brief`
  （`processes` / `verify` / `buyVsMake`）。审计仍把缺失 `brief` 记为 `info`；闸门是执行口径。
  证据：`accept-brief-gate`（12 项）。
- **交付提醒（agent 先）**：每个完成的用户回合只要调过设计/验证工具、项目有制造件或 claims、当前
  revision 无凭证，就评估交付状态；**用户没说“交付”也照样**（四连杆案例）。普通迭代只 `inject` 缺口，
  声称完成或尝试交付才 `followup` 一次；follow-up 后仍无凭证、无 defer，才在面板升级给用户，不再
  第二次 follow-up。交付状态只有 `blocked` / `ready`；`warnings` 跟着 ready 走并写进凭证，`difficult`
  只是 warning 标签，不是第三种状态。导出与 CAD `present` 是仅有的两个出口（core `present` 只收插件
  一次性交接）。证据：`accept-delivery-gate`（36 项）、`accept-present-gate`（14 项；fake agent，尚无
  live DSH turn）。

---

## 3. 升级须知

- **重跑 `npx dsh-cad-setup`**：预设是逐字复制的，dsh 升级后不重生成会导致「营造模式」整块不出现
  （`npx dsh-cad-doctor` 会以 `preset-standard-drift` 报出来）。本版预设已按当前标准预设校验
  （`check-release-preset`：22 rows ok）。
- **兼容范围**：`node >=20`，`dsh >=0.2.1-rc.2 <0.3.0`（`engines.dsh`）。
- 旧语料兼容：`run.json` 的新字段 `request` 是 additive；旧运行没有它 → 面板显示"不可 replay"，
  不会被误当成"没有输入"。零件注销字段 `retiredAt/retiredReason` 也是 additive。
- **旧项目若没有 `brief`，需要补一次**（否则设计/检查工具会被开工闸门拒绝）；这是 0.2.0 唯一要求
  旧语料改动的地方，补法与证据见 §2.5。
- **0.1.2 → 0.2.0 升级步骤**：备份项目 → `npx dsh-cad-setup` → `npx dsh-cad-doctor` →
  `npx dsh-cad-verify <project> --advisory`；没有 `brief` 的旧项目按上一行补一次。

---

## 4. 已知限制（发布时必须一起说）

1. **流体到达率不可跨 dx 比较**：Ø22/Ø14×40、100 mm/s、600 步下 dx 4/2/1 = 0.90/0.82/0.32；
   dx=1 加 4 倍步数只回到 0.40。同一 dx 内比较是安全的。
2. **Python 引擎已在可写 runtime 下验证**（py 0.3989 vs ts 0.3852、`accept-release` PASS）。受限环境
   （`~/.dsh` 只读）可用 `DSH_CAD_PYTHON_ROOT=<工作区内一个指向真实 runtime 的 symlink 目录>`
   让 scratch 可写；不设时相关脚本会 SKIP 并打印原因，不会假绿。
3. **Q1 的 3 任务 A/B 未做**：基线固定前缀 5,930 chars 已比 45 个 legacy 工具的
   104,675 chars 降 94.3%（录制口径见 `docs/TOKEN-BASELINE.json`；门禁允许 +10%），但"端到端 token 降 20%"还缺实测。
4. **U21 需要真机签收**：切标签页（WebGL 真实丢失）。U20 的目视签收已于 2026-11-27 完成。
5. **契约清理的边界**：`write_assembly remove` 目前只清根的直接子节点；注销件在子装配里会明确
   报错并要求先手工清（当前示例都没有子装配）。
6. **交付状态是 `blocked` / `ready`（+ `warnings`）**：任一 `blocked` finding（含 plan gap）即 blocked；
   `warnings` 随 ready 记录在凭证和面板，`difficult` 不是第三种状态。没有 70 分/六维权重/`hold`。
   `examples/` 的语料目前仍全 blocked，这是设计状态，不是分数。提醒先给 agent（普通迭代 `inject`，
   完成声明/交付尝试 `followup` 一次），无效才升级到面板。

---

## 5. 发布清单（需要维护者批准的操作）

```bash
# 一条命令跑完顺序与汇总（版本同步 → 预设 → 构建 → accept:release → UI 矩阵 → 文档链接）
cd dsh-cad-harness
DSH_CAD_PYTHON_ROOT=$PWD/../.tmp-pyroot npm run release:preflight

# 打标签与发布（需要批准；Q3–Q6 未收口前不执行）
git tag -s v0.2.0 -m "0.2.0"
git push origin v0.2.0
npm stage publish               # staged 之后用手机 npmjs.com → Staged Packages 批准
```

`release:preflight` 只负责**顺序**与**汇总**，每一步都调用已有脚本（不会出现"文档写的命令"
与"实际跑的检查"两份）。跳过的一步显示 `SKIP` 并打印 WARNING，不算通过。

**断言计数自检**：`npm run verify:notes-counts`（约 2 分钟）**真的去跑**本文件点名的套件，把它们
自己报出的 PASS 数与文中写的数字比对。文中数字此后以它为准。

**证据自检**：`npm run audit:release-evidence` 把本文件的每条 claim 对着仓库核一遍——
命名的 `accept-*` 脚本是否存在、是否**在发布链上**、17 行是否齐全、汇总数字是否等于"收口"行数。

**发布前两项签收**：U21 真机、Q1 的 A/B 只能由人做，步骤与判定标准见
[CHECKLIST-0.2.0-signoff.md](CHECKLIST-0.2.0-signoff.md)；两项通过后把本文件 §1 的
对应行改成已收口。Q3–Q6 的出口见 [RELEASE-0.2.0.md](RELEASE-0.2.0.md) §2。

**运行 `accept:release` 的前置**：`~/.dsh`（runtime scratch）必须可写。受限沙箱里 cascadio 无法
写出中间 GLB，会报成 "OpenCASCADE produced no geometry" —— 那是**环境**，不是夹具坏。可把它指到
工作区：

```bash
mkdir -p .tmp-pyroot && ln -sfn ~/.dsh/cad/runtime/{venv,python,state.json,user-site,requirements.lock} .tmp-pyroot/
DSH_CAD_PYTHON_ROOT=$PWD/.tmp-pyroot npm run accept:release     # PASS（含 STEP 回读与流体 parity）
```
