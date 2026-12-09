> **2026-12-02 版本线变更**：**不打 `0.2.0` tag**；下一版改为 `0.2.1-preview.1`（DECISION-LOG 2026-12-02）。
> 本文的目标、17 项门禁与证据继续有效，作为 `0.2.1-preview.1` 的门禁；`package.json` 与根 shim 已 bump 为 `0.2.1-preview.1`（2026-12-02，`sync-root-version` 已跑）。

# 0.2.0 版本目标：准生产基线

> **状态**：实施中。**0.2.0 直接准备，取消 `0.2.0-preview.1` 预发布**（2026-11-30 用户拍板）。
> 17 项门禁中：13 项功能门禁 **12 项已收口**（Q2、U12、U11、U22、U19、U15、F2、N15、U20、F1、U14、U21），
> **1 项「已实现 · 未签收」**（Q1 差真会话 A/B；U21 已于 2026-12-02 真机签收），**Q3 已收口、Q4/Q5 待签收、Q6 未开工**。
> 本文只写**目标、范围、验收、顺序**；逐项状态与排序以 [TODO.md](TODO.md) §0.1 为准。
>
> **基线**：`0.1.2-preview.1`（2026-11-26 发布）。
> **发布形态**：直接 `0.2.0`；17/17 之前不打 tag。
> **非目标**：第三引擎、社区/用户自行接入、插件市场、云/多用户。

---

## 0. 一句话

0.2.0 不是“再多几个功能”，而是把已经能跑的主流程收成一条**可交付的准生产基线**：
两个内核的「作者 → 验证 → 装配 → 查看/测量 → 导出/交付」闭环基本可用；
9 个工具面冻结，0.2.x 起只增不删；干净机器能装能升；用户文档中英全覆盖。

---

## 1. 完成定义（五条，每条都能指名一个观察）

### 1.1 主要功能基本可用

- OpenSCAD 与 CadQuery 各跑一个 bracket（孔 + 圆角 + datum）和一个 ≥3 件装配：
  `generate → check → assembly → motion/fluid → deliver audit` 全链路有 run、有证据；
  `npm run accept:preview` 全绿。
- 视口能完成：任意剖切 + 封盖、逐件显隐/隔离/高亮、正交/七命名视图/复原、
  角度/间隙/剖面面积/孔测量、审计视图点行跳到对应 run。
- 流体不再有已知“管外粒子”：F1/F2 的出口数字成立；161s 量级的跑有进度、能取消。
- 五项检查（制造/应力/装配/运动/物理）任一可从面板重跑；BOM CSV 可直接给加工/报价。

> **现状（2026-11-27）**：BOM CSV 已收口（U22）；重跑 **2/5**——制造与装配可一键（钉当前版本），
> 应力/运动/物理在旧运行上被**如实拒绝**并列出缺失输入（`needs`）；**2026-11-27 起新运行会记 `request`**，
> 于是它们可以 replay（版本重新钉住、joints 原样）。
> 要满足本条原文，需要把请求参数持久化进 run.json（additive，0.2.0）。
> 同理"流体不再有已知管外粒子"：F2 已修流轴、薄壁政策已立，但细网格仍可能外泄（F1b 未做）。

### 1.2 工具编组基本稳定

- 模型面**恰好 9 个 surface**，surface 名与 action 名冻结；不再同时存在 39/48 两套名字。
- 每个 action 有 catalog 条目、help、输出契约和一条可粘贴的 `example`；旧名迁移表在
  `dsh-cad-harness/docs/TOOL-SURFACE-MAP.md`，机器副本是 `TOOL-SURFACE-V1.json`。
- token 预算脚本进 CI：9 面 schema ≤ 6 KB；CAD 请求固定前缀有基线、不回归。

### 1.3 后面的版本基本可以向前兼容

- `docs/dev/COMPATIBILITY.md` 生效：0.2.0 起 surface/action **只增不删**；
  删除或改语义必须跨 1 个 minor，并先标 deprecated。
- 项目 schema **读旧、拒新**；0.1.2 golden 项目在 0.2.0 能打开、`doctor` pass、`verify --advisory` 能跑。
- 工具契约快照只允许新增；未知 `schemaVersion` 明确拒绝，不猜。
- 0.2.0 的 project / assembly / claims / evidence 格式在 0.2.x 内不再 breaking。

### 1.4 安装容易，问题少

- Linux / macOS / Windows 干净机器只按 README 完成安装并开启「营造模式」；首跑耗时记录在案。
- 0.1.2 → 0.2.0 升级有步骤、有回滚；`doctor` 对 preset drift / runtime 缺失 / OpenSCAD 缺失
  给出可执行的 fix，而不是只报错。
- 发布前 open P0/P1 = 0；已知问题全部进“已知边界”，不藏在 issue 里。
- R3/R6：**已完成（2026-12-03）** 13 个 in-range DSH 版本矩阵用 `0.2.1-preview.1` 复跑并回填 `DSH-MATRIX.md`（12 PASS + 1 上游 BLOCKED）；顺带修复 `connection` 未注入导致下界不激活的 bug。

### 1.5 用户文档基本完整，中英对照

- 覆盖矩阵的 11 类常用任务无空缺；0.2.0 新功能都写“你会看到什么、你要决定什么”。
- 中英**同文件集、同标题、同版本号**；`accept-docs-parity` 进 CI。
- 安装/升级/排障/边界各有一页能独立读完的入口，不要求先读完全部文档。

---

## 2. 门禁任务（17 项，缺一不发）

> 估时是量级，不是承诺。出口的完整定义在 `TODO.md` 对应行；这里只写“为什么它必须进 0.2.0”。

### A. 工具面与成本（先行，可与 U20 并行）

| ID | 事项 | 为什么是门禁 | 估时 |
|---|---|---|---|
| Q2 | 工具面 v1 冻结 + 验收修复 | “工具编组稳定”不是口号：现有名字/action 要冻结（改/删走弃用，新增允许），冻结计数要改成元数据推导。<br>**已收口 2026-11-26；2026-11-29 增 `cad_part retire`，2026-11-30 增 surface-only `cad_deliver present`，同日晚增 `cad_deliver defer`**：ledger `dsh-cad-harness/docs/TOOL-SURFACE-V1.json`（9 面 × 48 action）+ 迁移表/弃用策略 `TOOL-SURFACE-MAP.md`；`accept-cad-all-surfaces` 由 7 项红转全 PASS；`accept-tool-surface` 加 ledger 同步门禁并进 `accept:preview` | 2–3d |
| Q1 | 上下文 / 工具面 token 预算（节约 token） | 用户明确要求；9 面 + surface-only `present` 的固定前缀基线为 **5,930** chars（`docs/TOKEN-BASELINE.json`，录制 2026-11-26；2026-12-09 实测 6,017，仍在 6144 预算内），对照 **104,675** chars / 45 个 legacy 工具（降 94.3%），剩下的是 3 任务 A/B，否则“降了”没有不回归的保证 | 3–5d |

### B. 视口与装配（“看得好”）

| ID | 事项 | 为什么是门禁 | 估时 |
|---|---|---|---|
| U20 | 任意剖切 + 封盖 | 斜切管道只能看到空壳就谈不上“能检查内部”；这是准生产的最低要求。**已收口 2026-11-27/28**：沿视角/轴切 + 封盖；`accept:section-cap-area` 全 0.00%、`accept-ui section-free` 24 项；维护者目视签收 | 2–3d |
| U21 | 大网格加载进度 + WebGL 上下文恢复 | 百万面/切标签页白屏是"问题多"的典型；不修，真实项目第一眼就失败。**已落**：`stream-progress`（16 项）+ 进度 pill + `glLost/glEpoch` 自动重建（`accept-ui webgl-recover`）；**百万面实测**（软件 GL）：999,698 tri / 47.7 MB，传输 188 ms（211 ticks）、解析 82 ms、首帧 74 ms、稳态 63.9 ms/帧，`renderer.info` 证明确实画满（`accept-ui big-mesh` 8 项）。**签收**：2026-12-02 用户真机切标签页手测通过 | 2d |
| U12 | 装配预览：逐件显隐 / 隔离 / 高亮 | 爆炸只能看整体，不能看“这一对配合”；装配是主功能。**已收口 2026-11-27**：`accept-ui assembly-hide` 11 项 | 2–3d |
| U11 | 视口导航：正交/透视、七个命名视图、复原/Home | 用户已明确说“轴固定不好”；没有标准视图，测量和评审都不稳定。**已收口 2026-11-27/28**：`accept-ui views` 13 项 + `accept-viewport-orbit`；2026-11-28 合并为单一「视图」菜单 | 2d |
| U15 | 测量家族 + 测量历史 | 角度/间隙/面积/孔都在宿主，面板只做了两种；测量是人的主要动作。**已收口 2026-11-27**：距离/角度/剖面面积/孔 + 可命名删除的测量历史（随截图 caption 带走）；`accept-measure-families` 26 项 + `accept-ui measure-families` 8 项 | 2–3d |
| U19 | 面板审计视图（audit + preflight） | "哪一步没跑、为什么 blocked"必须能从面板回答；否则只能回会话猜。**已收口 2026-11-27**：`/api/cad/deliver/audit` 与工具同一实现 `deliveryAuditValue`；待办行按判定分序、携带 run/version 跳转（解析不到就不跳）；`accept-audit-gaps` 19 项 + `accept-ui audit-view` 8 项 | 2–3d |

### C. 验证与长任务（“判得准、动得了”）

| ID | 事项 | 为什么是门禁 | 估时 |
|---|---|---|---|
| F1 | 流体域闭合余项 | 已知穿壁/薄壁泄漏会直接破坏"五层验证"的可信度；必须给出政策与数字。**已落 2026-11-27**：薄壁政策（`measureThinWallMm` 中值脊线 + 自动 dx 减半/拒绝/显式 dx 标注，`accept-fluid-wall-policy` 19 项）；dx 收敛曲线（`accept-fluid-convergence` 9 项：0.90/0.82/0.32 **不收敛**，只可同 dx 比较）。**粒子级约束已收口 2026-11-28**：`accept-fluid-constraint` 11 项，穿透 7,098→0、`escaped+active=count0`；到达率仍不可跨 dx 比较 | 1–2d |
| F2 | 流体预设流轴与短粗件 | Ø44×30 的管沿横截面驱动是确定性错误，1d 能修，没有理由带着发版。**已收口 2026-11-27**：`flowAxisFromVoid`（两条轴有壁、第三条敞开者即通道）+ `axisSource` 溯源；Ø44×30 由 X 改为 Z，实体件回退 bbox；`accept-fluid-axis` 17 项（含旧规则反证）| 1d |
| N15 | 流体进度 / 取消（A：只做流体） | 161s 无进度无取消 = 看起来卡死；这是"问题少"的直接项。**已收口 2026-11-27**：worker 进度帧 + `FluidJobRegistry` + 路由 + 面板百分比/取消（取消=杀求解器进程）；`accept-fluid-jobs` 19 项（真子进程，kill 后 0ms settle、无孤儿）+ `accept-ui fluid-job` 7 项 | 2d |
| U14 | 任一检查一键重跑 | 现在只有流体能重跑；迭代闭环靠回会话就不叫准生产。**已落 2026-11-27**：`run.json` 记 `request`（应力/运动/物理），`check-rerun.ts` 三分类 direct / replay / needs-args——有 request 的近期运行可重放（versionId 与 parts[].versionId 钉到当前版本，joints 原样），没有的仍 409 + `needs` 且**不建 run**；面板 2 direct / 1 replay / 2 refused。`accept-check-rerun` 30 项 + `accept-ui rerun-check` 11 项。**已收口**：`accept-stress` 37/37（提取后的 job 真跑；`accept:release` 在可写 runtime 下 PASS）| 2d |

### D. 交付

| ID | 事项 | 为什么是门禁 | 估时 |
|---|---|---|---|
| U22 | BOM CSV 导出 | 机器页有节点表但不能给加工/报价/采购；交付闭环缺最后一公里 | 1d |

### E. 兼容

| ID | 事项 | 为什么是门禁 | 估时 |
|---|---|---|---|
| Q3 | 前向兼容契约 + 回归 | 0.2.0 是“后面版本向前兼容”的起点；没有契约和 golden 回归，承诺不可执行 | 2d |

### F. 安装与稳定

| ID | 事项 | 为什么是门禁 | 估时 |
|---|---|---|---|
| Q4 | 干净安装 / 升级 E2E + 问题收口（含 R3/R6 矩阵） | “安装容易、问题少”只能靠干净机器实测；包含 0.1.2 → 0.2.0 升级、doctor 修复路径、13 版本矩阵 | 4d |

### G. 文档

| ID | 事项 | 为什么是门禁 | 估时 |
|---|---|---|---|
| Q5 | 用户文档 0.2.0 覆盖 + 中英对照 | 文档缺一页，用户就退回“问 agent”；中英漂移会让英文用户拿到旧事实 | 4–5d |

### H. 发布

| ID | 事项 | 为什么是门禁 | 估时 |
|---|---|---|---|
| Q6 | 0.2.0 发布工程 | 版本号、notes、迁移指南、tag、staged、发布后冒烟、回滚，缺一项就不算发布 | 1–2d |

**合计**：约 38–44 人日（不含评审/返工）。加 20% buffer ≈ **9–11 周**（单人）。

---

## 3. 同版争取，否则 0.2.1 第一批

> 这些不做，0.2.0 仍然成立；做了，准生产体验更完整。**不占门禁名额**。

| ID | 事项 | 一句话理由 | 估时 |
|---|---|---|---|
| U17 | 接口 / datum 可视化 | 契约表现在只有数字；能把“为什么可信”画出来，装配验证才闭环 | 3–4d |
| U16 | 结构化请求 + 几何标注 | 截图 + 自由文本会让 agent 重新找位置；有几何锚点才可复现 | 3d |
| U10 | 大装配图例收纳 | 42 件回放时图例挤掉模型；视口高度是“看得好”的硬指标 | 2d |
| L1.13 | 标准件目录工具入口（**已落 2026-12-02**） | 99 个规范件随包分发；`cad_part` (`action: "library"`) 提供 `list` / `get` / `import`，导入记录 `libraryRef` | — |
| L16 | 示例语料重跑 | 示例的 verify/README/截图一致，是文档可信度的一部分 | 2–3d |
| U18 | 爆炸动画 / 导出 | 静态滑块已够“看”，动画/视频是“讲给人听” | 1–2d |
| U23 | 带标尺的视图导出 | 截图没有比例尺，报价/评审还要手写尺寸 | 0.5–1d |
| L10 | STEP 完整导出路径 | 按件 STEP 已可用；往返/批量/审计补齐才敢说“完整” | 3–5d |
| U02 | 更多高质量示例（余项） | 干净环境复现部分并入 Q4；旋梭 README 6 项未决可后置 | 2–4d |
| U01 | 面板视觉签收 | 视觉已落，缺“同一任务新旧 UI 对照 + 用户签收” | 2d |

> 排序建议：U17 → U16 → U10 → L16 → 其余。U17 最该在 0.2.1 开头做（L1.13 已于 2026-12-02 落地）。

---

## 4. 明确不做（0.2.0 不碰）

- **G1 / G2 / E1**：项目级规划、大项目混乱归因、引擎 pilot——0.3 线，不在 0.2.0 承诺里。
- **U13 历史版本展示 / U24 版本备注**：`triggered`，想清楚场景再做。
- **P2-10 全序列插入检查**：已有封闭腔/大面积不可达判定；全序列是 0.2.x。
- **参数编辑 / 批量导入 / 装配接口编辑 / 请求队列**：UI 后续批次，不阻塞“基本可用”。
- **第三引擎、社区接入、插件市场、云/多用户**：沿用 2026-11-19 引擎纪律与 PROJECT-SCOPE 触发条件。
- **为省 token 削减验证/检查**：README 的立场不变；Q1 只削重复、长表、图片和无效上下文。

---

## 5. 顺序与里程碑

| 里程碑 | 内容 | 目标 | 量级 |
|---|---|---|---|
| **M1 工具面 + 视口** | Q2、Q1（可并行）、U20、U21、U12、U11 | 9 面冻结、预算可测；剖切/大网格/装配显隐/导航可用 | ~3 周 |
| **M2 验证 + 交付** | U19、U15、F1、F2、N15、U14、U22 | 审计视图、测量、流体收口、重跑、BOM | ~3 周 |
| **M3 兼容 + 安装** | Q3、Q4、R3/R6 | 契约、golden 回归、干净安装/升级、矩阵 | ~1 周 |
| **M4 文档 + 发布** | Q5、Q6 | 中英覆盖、parity、发布 | ~1.5 周 |

- Q1 与 Q5 可以在主线期间并行启动，但**完成**必须在 M4 前。
- 每个里程碑结束跑一次 `accept:preview`，不留“最后一起修”。
- **不设预览版**：M1/M2 的功能面直接进 0.2.0；M3（兼容/安装）与 M4（文档/发布）收口后一次发正式版。
- `0.2.0`：17 项门禁全绿才打 tag；任何一项未收口就继续准备，不用 preview 代替。

---

## 6. 验收与证据

| 门禁 | 命令 / 证据 | 通过标准 |
|---|---|---|
| 全量回归 | `cd dsh-cad-harness && npm run accept:preview`；`npm run accept` | 全绿；新增脚本进聚合 |
| 工具面 | `npm run accept:tool-surface`、`accept:cad-all-surfaces`、`accept:surface-cutover`、`accept:surface-meta`（四个都已进 `accept:preview`） | 9 面、action 无重复、计数从元数据推导、旧名不泄漏、ledger 无冻结项被删 |
| token | `npm run accept:token-budget`；基线 `dsh-cad-harness/docs/TOKEN-BASELINE.json`；报告 [experiments/20261127_0.2.0_token.md](../../experiments/20261127_0.2.0_token.md) | 9 面 ≤6 KB；固定前缀 ≤基线 +10%（当前 5,879 chars ≈1,470 tok）；3 任务 A/B pass 不变、token −20%（**未完成**，需真实会话） |
| 兼容 | `accept-compat.mjs`（新增） | 0.1.2 golden 可开；契约快照只增；未知 schemaVersion 拒绝 |
| 安装 | CI `preview.yml` 的 clean install + Windows smoke；`accept-install-e2e.mjs`（新增）；`DSH-MATRIX.md` | 3 OS 安装/升级通过；doctor 0 fail；13 版本回填 |
| 文档 | `accept-docs-parity.mjs`（新增） | 中英文件集/标题/版本一致；覆盖矩阵无空缺 |
| 视口 | sandbox `assert=*` + 截图 | 剖切封盖、显隐/隔离/高亮、七视图/复原、测量、审计跳转 |
| 流体 | `accept-fluid-sign.mjs`、`accept-m4` | 21/21；`outsideSnapshotMax` 达标；短粗件轴正确 |
| 发布 | `npm run rehearse:preview`、`check-release-preset`、tag、staged publish | 包内容/预设/版本一致；发布后 `doctor`/`verify`/安装冒烟通过 |

> 每个门禁的“可证伪观察”以 `TODO.md` 的出口列为准；本表只写跑什么命令。
> 新增脚本必须进 `accept:preview` 或 CI，不允许只存在于本地。

---

## 7. 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| 17 项 + 中英文档在 9–11 周内偏紧 | 延期或文档缩水 | 门禁只保 17 项；U17/U16/U10 等滑 0.2.1；Q5 提前并行 |
| Q1 的 −20% 目标受 harness reasoning 重发影响 | 指标不可达 | Q1 只承诺**插件侧固定前缀**；harness 侧单独立项，不在本版硬扛 |
| Q3 兼容承诺与快速迭代冲突 | 不敢改或承诺落空 | 只冻结 surface/action 与数据格式；输出字段允许**新增**，不允许改语义 |
| U21 WebGL 恢复在 headless 难验 | 假绿 | 上下文丢失注入 + 像素断言 + 真机手测各一次 |
| 文档中英同步成本 | 英文长期滞后 | parity 脚本 + 同 PR 规则；英文可先短版，但标题/版本必须同步 |
| 44 工具计数漂移再次发生 | 工具面“稳定”失守 | Q2 把冻结计数改成元数据推导；后续加工具不再改断言 |

---

## 8. 版本与发布

1. **版本号**：`dsh-cad-harness/package.json`、根 `package.json` shim、`presets/cad/preset.patch.yml` 同步。
2. **发布说明**：`docs/dev/RELEASE-NOTES-0.2.0.md`，含升级须知、工具名迁移、已知边界、证据表。
3. **迁移指南**：0.1.2 → 0.2.0 的 doctor/setup/项目备份步骤；旧项目不需要迁移时明确写“无需动作”。
4. **发布顺序**：版本 bump + 文档 → 推 main 与 tag → CI 全绿后 `publish` job 自动
   `npm publish --provenance`（见 [RELEASING.md](RELEASING.md)）→ 发布后
   `npx dsh-cad-doctor` + `npx dsh-cad-verify <example> --advisory` + 干净安装冒烟。
5. **回滚**：保留上一版 tarball；若 latest 出问题，先 `npm dist-tag` 回退，再修。

---

## 9. 变更记录

- **2026-11-26**：初稿。用户定 0.2.0 为“准生产”版本，要求主功能可用、工具编组稳定、
  向前兼容、安装容易、文档中英完整；新增 Q1（节约 token）、Q2（工具面冻结）、
  Q3（兼容契约）、Q4（安装 E2E）、Q5（文档 parity）、Q6（发布工程）。
- **2026-11-26（复核）**：实测 45 工具（非 44）、`accept-cad-all-surfaces`
  7 项红（非 6 项）、9 面 4,065 chars（非 4,070）；Q2 已收口并留下 ledger + 迁移表 + 弃用策略。
  当时拍板 `0.2.0-preview.1` = M1 + M2（13 项）；U17/U16/U10 等争取项不进 preview.1。
- **2026-11-30**：用户拍板**取消 `0.2.0-preview.1`**，直接准备 0.2.0；13 项功能门禁不变，
  Q3–Q6 作为 0.2.0 的剩余门禁，17/17 才发布。见 `DECISION-LOG.md` 同日条目。
