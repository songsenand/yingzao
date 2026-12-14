# 装配路径（v1 直插）：在契约里声明「件怎么进去」

> 状态：**已实现（2026-12-10，`feat/insert-path`）**。D1–D4 按推荐拍板，结论见 `docs/DECISION-LOG.md` 2026-12-10；验收 `scripts/accept-insert-path.mjs`（75 项）；批量搜索 `scripts/accept-plan-paths.mjs`。本文件保留为施工图与承诺文本的出处。
> 证据：2026-12-08 探针（万向节真实语料 + A/B/C 负例），数字见 §5；探针暴露的算子崩溃已修（`c44eb37`）。
> 本文件是施工图，不是决策记录：拍板后结论进 `docs/DECISION-LOG.md`。

## 0. 一句话

在 `assembly.json` 的 part 节点上声明「沿本件 datum 轴的直插路径」，由 `cad_assembly check` 在**装配位姿**下扫掠，给三种结论（`free` / `blocked-until` / `blocked`），**只有最后一种变红**；复用现有 `assembly-check` run、`overallStatus` 和 `latest-*-failing` 门禁——不新增 verify 维度、不新增 run kind、不改 delivery_audit。

## 1. 为什么必须进契约

| 理由 | 落点 |
|---|---|
| 「不能装配 → 改设计」是**前提**，不是一次调用的产物 | 前提写在契约里，才跨会话可读、可审计、可被后续工作引用 |
| 只写在 run 里，后续会话读不到 | run 是证据，不是意图；爆炸方向、交付计划将来都要读意图 |
| 记录 ≠ 约束 | 2026-11-15 的教训：`brief.verify` 之前只是 `info`，门禁没接住 |
| 契约里已有同构先例 | `node.features`（可选、per-part、check-only、进同一个 report/run） |

## 2. 声明形状（提案，待 D1）

写在 **part 节点**上（和 `features` 一样；挂到 assembly 节点是结构错误）：

```json
{
  "id": "pin_py", "kind": "part", "version": "v012",
  "insertions": [
    { "along": "销轴", "travelMm": 12 }
  ]
}
```

| 字段 | 必填 | 语义 |
|---|---|---|
| `along` | 是 | **本件** datum 名；该版本 `datums.json` 里必须是 `axis` 或 `cylinder` |
| `travelMm` | 是 | 从外侧到装配位要走的距离；规则见 §4-③ |
| `from` | 否 | `"+"` / `"-"`：相对 datum 的 `dir` 方向，声明装配时从哪一侧进入。缺省 = 两侧都测，「至少一侧可进」 |

`from` 一旦声明，**只有该侧可通才算 free**；另一侧通不算——用它是为了表达「头必须朝外」这类意图，不是几何必需（探针里四根销本来就只有一侧可通）。

**不新增任何跨节点引用**：方向来自件自己的 datum，随节点的 `rotate` 一起转到世界系（探针验证过：`销轴 dir [0,1,0]` → 四根销分别得到 ±Y/±Z）。

**`ground` 不进 v1 契约**：判据按「所有件都可动」计算顺序（这是几何问题）；需要「夹具按住基座」的叙事时，用现有 `check_retention` 的 `ground` 参数，不写进 manifest。

## 3. 承诺什么、不承诺什么

**承诺（写进 schema description、`docs/llm/assembly.md` 与 skill，逐字保留）：**

> 在 manifest 记录的装配位姿下，该件沿 `along` 轴（声明了 `from` 时为其指定侧）平移 `travelMm` 到达装配位，全程与其余已钉版本的件无体积穿插。

**不承诺：**

1. 转体进入（twist）、多段折线路径；
2. 装配顺序的最优性（只报告「是否存在某个几何顺序」，见 §4-②）；
3. 公差、柔性、重力、夹具、人手可达性；
4. 过盈/压配的力学可行性（模型里怎么建间隙，判据就怎么读，见 §4-⑥）；
5. 装配位姿以外的姿态。

## 4. 判据：三态 + 六条硬约束

### ① 结论只看声明轴那一行，不看聚合

`op_retention` 永远测 6 个世界轴（`directions` 只是额外加），`freeParts` / 行 `verdict` 是「任一方向 free」的聚合。**装配路径的结论必须只读 `along` 对应的那一行**（`freeDirections` 是否包含它 / `blocked` 里的同向条目）。

### ② 三态，不是二态

| 结论 | 定义 | 后果 |
|---|---|---|
| `free` | 声明轴在装配位姿下全程无阻挡 | 通过 |
| `blocked-until` | 位姿下该轴不通，但拆卸序列的**某一步**沿**同一轴**可通 | 报告见证顺序；**不算缺陷** |
| `blocked` | 该轴在任何一步都不通 | **hard violation**：`overallStatus=fail` → run `fail` → 交付被 `latest-assembly-check-failing` 挡住 |
| `skipped` | datum 缺失 / 件无版本 / pose 无法放置 / travel 太短 | 不算覆盖；`overallStatus` 退到 `check`（交付审计 `insertion-skipped`） |

`blocked-until` 是探针逼出来的：C 配置（横档是独立件）在装配位姿下同样插不进，但「先轴、后横档」是合法顺序。只做二态会把正确设计误判成缺陷。

### ③ `travelMm` 是下限，"清空"由装配包络盒定义

假 free 复盘（2026-12-10 探针）：底板盲孔 + 轴（长 10）+ 盖板焊在底板上（上方 18.5mm），`travelMm: 10.5`
报 **free**，`33` 报 **blocked @ +18.5mm**。同一几何、同一方向，只改一个数字——不是判据错，是扫掠没走到。

规则：

1. 沿轴扫到**第一次离开所有其他件的并集包络盒**为止（`clearedAt`）。不是"零相交"（间隙配合的销永远
   零相交，却在耳孔里），也不是逐件 AABB（空腔里的件与谁都不相交，却仍在盒内）。
2. `marginMm` 默认 **0**（2026-12-10 定）：分离就是几何分离，工艺间隙另算。
3. 声明 `travelMm` 短于 `clearedAt` → `skipped`（"declare at least X"），不判 free / blocked。
4. 精确布尔只对 AABB 候选做；`sequence` 仍以 `travelMm` 为上界（顺序只问"能不能动"，不问"是否出去"）。

**实测**：万向节四销 `clearedAt = 11.5`（销长 12.5，home 从 y=2.8 起）；每步 AABB 候选 1.6/6（万向节）、
2.3/42（绕线器小件）；同一调用 0.29–0.65s（旧的 union 方案 1.53s）。

### ④ 结论只对装配位姿成立

探针把十字轴转 45° 后，销立刻 retained、全部件进 `core`——这不是「45° 装不进去」，而是**位姿不自洽时检查会大声失败**。这条要写进承诺文本：判据的作用域是 manifest 记录的那个位姿。

### ⑤ 零件互相锁住时，先问「有没有顺序」，再判缺陷

探针第一版没声明 ground，底板与轴互相阻挡，双双进 `core`、序列为空——这恰好是正确答案（没有合法顺序），但报告读起来像「两个零件都有问题」。报告必须把「没有顺序」表达成一个**结论**，而不是一堆无解释的 retained。
### ⑥ 模型里的间隙就是判据的间隙

万向节销与十字轴的最小距离 0.15mm、相交体积 0，所以扫掠没被「故意压配」污染。反过来：若某工程把过盈按实体相交建模，扫掠会在 0.5mm 处报 blocked——**那是建模决定，不是检查的 bug**。规格要求报告在遇到「装配位姿本身已相交」时明确说这一句，避免被当成路径问题。

### ⑦ 压装座：声明、范围、体积上限（2026-12-10 用户拍板）

有些座本来就该过盈（压入/热装）。声明 `pressFit: { kind: "press"|"thermal", bandMm, maxVolumeMm3 }`：

| 情形 | 结论 |
|---|---|
| 全程干涉 ≤ 0.5mm³ | 通过（接触噪声） |
| band 内、已声明、≤ 上限 | 通过，回显实测体积 |
| band 内、已声明、> 上限 | **警告，不阻断** |
| band 内、未声明 | **阻断**（提示 declare pressFit） |
| 越出 band | **阻断**（范围不成立，不是数值不准） |
| band 内但干涉比装配位姿更深（往实体里压） | **阻断**（撞，不是座） |

带 `twistDeg` 时，`pressFit` 也覆盖**锁止位姿**（静态预载，`snapFit` 盖不住）。
`bandMm` / `maxVolumeMm3` 是人给的，引擎不发明产品阈值；0.5mm³ 只是噪声容差。超上限以
`insertion-warning`（warn）进 `cad_deliver audit`，不阻断。
限制的第二半是"范围"：只允许**座**上的干涉，路径中段一律不让。

### ⑧ 让路位姿：`openedBy`（2026-12-10）

风扇叶片后面的螺丝：叶片不拆、只转到特定角度。声明 `openedBy: [{ joint, part, angleDeg }]`
（joint 是 转动副/滑动副 接口 id，part 是端点）。验证两段：位姿自身不干涉 → 再扫路径。
结果带 `needsPose`（只在这个位姿下才通）。位姿自身干涉阻断；角度不对不通过；joint/端点/datum 缺失 `skipped`；被有关节的件挡住且未声明，
阻断并点名 joint（若该件可拆则是 blocked-until）。v1：每件一个位姿、纯旋转；边转边拆不建模。

### ⑨ 打印成形：`printInPlace`（2026-12-10）

manifest 根部 `printInPlace: [{a, b, gapMinMm}]`：两件是**一个打印件**，不是装配步骤，也不能为了
让路被拆掉；`gapMinMm` 是工艺最小值，检查测最小距离，小于它 fail（熔在一起），相交 fail（一坨）。
被打印件挡住的件判 `blocked`，不是 `blocked-until`。v1：两件、无 pose；爆炸图分组仍是后续。

### ⑩ 旋锁：`twistDeg`（2026-12-10）

`{ along, travelMm, twistDeg }`：绕同一 datum 轴先转 `twistDeg`（右手），再沿轴拔出。检查对转动
采样 8 段验碰撞，再扫转到位后的路径；转错/不转不通过，转动撞筋阻断。v1 只支持"绕同一轴转 + 直线"，
边转边进给不建模。

### ⑪ 预行程：`unseatMm`（2026-12-10）

`{ along, travelMm, unseatMm?, twistDeg? }`：先沿同一轴预走 `unseatMm`（正=向外拉、负=向里推），
再旋锁/拔出。检查先验预走后的位姿本身不干涉（撞住 → 阻断），再走旋锁/直线。爆炸图先预走、
再转、再拔。v1 只支持"预走 + 转 + 拔"三段，边预走边转不建模。

### ⑪b 两段缩回：`retract`（2026-12-14）

`{ along|axis, travelMm, retract?: { along|axis, distanceMm, note? } }`：先沿 `retract` 的方向
移 `distanceMm`，再沿主路径拔出。典型是**径向定位销**：不先缩回，销头被壳体挡住，直拔
永远 blocked。检查先烘 `retract` 位姿并验它本身不干涉（撞住 → `blocked`，理由点名 retract），
再从该位姿沿主轴扫到外部；结果带 `retract`（轴、距离、datum）。`retract` 与 `unseatMm` 互斥
（都是预行程，避免两条“先动”打架）；`axis` 必须带 `note`。v1 只有一段 retract，不支持折线
路径或绕障。

### ⑫ 弹性卡扣：`snapFit`（2026-12-10）

`{ snapFit: { maxVolumeMm3 } }`：转动**或直插**途中的瞬时干涉允许到声明上限；检查报实测峰值，
**应变不验**；起点与锁止/拔出终点必须清空（末端干涉仍阻断）；超上限警告不阻断；未声明仍阻断。

### ⑬ 批量路径搜索：`plan_paths`（2026-12-10）

`planPaths(store, manifest, specs)`：一次 worker 调用测多组候选（axis/side/twist/unseat/snap），
返回 `free/blocked`、`clearedAt/blockedAt`、`blockers`、twist 峰值。引擎负责连续参数与验证，
agent 只选路与解释。实测（风扇 13 件）：18 个候选一次调用 **104ms**（热）/约 2.9s（冷启动）；
等价的 9 条声明循环 **8.7s**（每次都在重算拆卸序列）。43 件预计 1–2s，暂不需要并行化。

## 5. 证据（2026-12-08 探针）

### 5.1 真实语料：`examples/universal-joint`（7 件全部钉版本）

| 件 | free 侧 | 另一侧 | 阻挡件 / 距离 |
|---|---|---|---|
| pin_py | +Y | −Y | cross / 0.5mm（盲孔底） |
| pin_ny | −Y | +Y | cross / 0.5mm |
| pin_pz | +Z | −Z | cross / 0.5mm |
| pin_nz | −Z | +Z | cross / 0.5mm |

- 拆卸序列：四销 step 0 → 两叉 + 十字轴 step 1（沿 +X）；`core` 空。
- 耗时：7 件 ×（6 个世界轴 + 2 个声明向）× 24 个采样 = **1.53s**。
- 销/十字轴：相交体积 0，最小距离 0.15mm。

### 5.2 负例：同一套几何三种配置（`.tmp/insert-neg/`，未入库）

底板 60×40×12，Ø16×10 盲孔；轴 Ø15.6×10（0.2mm 间隙）；横档 24×10×4 在孔正上方 1mm。

| 配置 | 预期 | 实测 |
|---|---|---|
| **A** 横档与底板焊成一体（v029 形状） | blocked | **retained**；+Z 1.5mm / −Z 0.5mm，均被 `base_with_bar` 挡住；`core=[shaft]`，无序列 |
| **B** 去掉横档（负对照） | free | **free**（+Z 全程无阻挡） |
| **C** 横档是独立件 | 位姿下不行、换顺序可以 | 位姿下 retained；`shaft.removableAtStep = 1`，序列 `bar → shaft` |

A 与 B 只差一个横档，判定翻转 → 判据不是盖章；C → 三态是必要的。

### 5.3 复现

- 夹具几何参数见 5.2；用 `manifold3d` 建实体、导出二进制 STL；
- 调 worker 的 `retention` op：`parts[{name,path,rotate?,translate?}]`、`ground`（可选）、`travelMm`、`stepMm`、`directions=[axis]`，读每件的 `freeDirections` / `blocked[]` / `sequence`；
- 正式验收脚本在 S3 落成 `scripts/accept-insert-path.mjs`，届时以脚本为唯一入口，取代本次临时探针。

## 6. 落点与影响面

**接法照 `features`（已有先例）：** `runAssemblyCheck` 之后跑一个 insertions pass，合并进同一个 report，参与 `overallStatus`；run 仍是 `assembly-check`。

| 层 | 改动 | 估时 |
|---|---|---|
| schema | `node.insertions`（可选，part-only） | 0.5d |
| 结构校验 | `manifest.ts` 一个分支：datum 名、`from` 枚举、`travelMm>0`、`along`/`axis` 二选一、waiver | 0.2d |
| 检查 | 解析 datum→世界轴、组 parts、调 `retention`、映射三态 | 0.6d |
| 报告/判定 | `report.insertions[]`、`summary`、`overallStatus`、`judgement`（四处一行级） | 0.1d |
| run / 证据 | **0**（复用 `assembly-check`） | 0 |
| delivery audit | **0**（`latest-*-failing` 已覆盖） | 0 |
| Python worker | **0**（`retention` 现成；探针暴露的 8 行崩溃保护已单独提交 `c44eb37`） | 0 |
| 验收 | `accept-insert-path.mjs`：U 型节、A/B/C、坏 datum、travel 过短 | 0.7d |
| 文档 | `assembly.md` 中英、skill、DESIGN、TODO | 0.6d |
| 回归 | `accept-assembly-*` / docs parity / token 预算 | 0.3d |

合计 **3–3.5 人日**（含 S0 的 0.5d 与本表），其中 schema 只占 0.5d。

**回撤边界：** 代码 revert 干净；字段是加法，旧代码忽略未知键、封条按内容哈希，旧版本仍能读、能验封条；run/指针是 append-only 的孤儿记录，无害。唯一撤不掉的是「已经有人靠它变红来阻止交付」——所以先只对合成语料生效，等真实工程主动声明。

## 7. 待拍板

| # | 问题 | 推荐 | 代价 |
|---|---|---|---|
| **D1** | 声明粒度：part-local datum / 接口引用 / 两者 | **part-local**（探针已证够用；接口轴后续再加） | 接口引用要多一层跨节点解析与校验 |
| **D2** | 失败语义：三态（只有 blocked 变红）/ 二态 / 只报告 | **三态** | 报告与判定逻辑多一分支；换来 C 类设计不被误杀 |
| **D3** | 未声明的件：不强制 / 只强制「闭合孔+销」/ 全件强制 | **不强制 + skill 写死触发条件** | 全件强制 = 342 件补声明 + 大量无意义误报；不强制 = opt-in，靠 skill |
| **D4** | 承诺边界：只直插 / 允许多段 / 允许 twist | **只直插** | 后两者把契约变成装配运动计划，量级不同 |

D3 与「不能装必须改设计」有张力：不强制 = 没人声明就不查。若坚持「装配必须被审视」，更合适的是让**交付审计**对「有闭合孔/销的装配却没有 insertions」打一条 info，而不是全件强制。

## 8. 风险

| 风险 | 概率/影响 | 缓解 |
|---|---|---|
| 承诺写过头（把「直插可行」说成「能装」） | 高 / 高 | §3 的承诺/不承诺逐字进 schema 与文档；A/B/C 进验收 |
| 顺序型设计被误判成缺陷 | 中 / 中 | 三态 + 见证顺序（§4-②） |
| travel 过短 → 假通过 | 中 / 高 | §4-③ 的 minTravel 规则，拒绝而不是猜 |
| pose 件位姿丢失 | 低 / 高 | 烘焙失败直接 `skipped`，不猜（2026-12-11 起 pose 件参与扫掠） |
| 误用聚合 `freeParts` | 中 / 中 | 验收断言「只看声明轴那一行」 |
| 建模过盈 → 假 blocked | 中 / 中 | §4-⑥ 的报告措辞；文档写明 |
| 未声明 = opt-in | 中 / 中 | D3；skill 触发条件；TODO 留痕 |
| 文档/token 门禁 | 低 / 中 | surface 余量 2079 chars；skill 正文容差 +10% |

## 9. 实施顺序（每步可独立回滚）

| 步 | 内容 | 门 |
|---|---|---|
| **S0** | 本文件 + D1–D4 拍板 | 你签字 |
| S1 | schema + 结构校验（惰性，不改变任何行为） | 18 个示例语料照常通过 |
| S2 | 检查 + 报告 + 三态 | U 型节四销 free、A fail、B free、C blocked-until |
| S3 | `accept-insert-path.mjs` | 全部断言绿 |

S3 的断言（可证伪的出口）：

- 万向节四销：沿各自轴 `free`，反侧 `blocked at 0.5 by cross`；
- A：`blocked` 且 `overallStatus=fail`（这是"不能装 → 改设计"的唯一触发条件）；
- B：`free`（负对照）；
- C：`blocked-until`，见证顺序 `bar → shaft`，且 **`overallStatus` 不为 fail**；
- 坏 datum / travel 短于沿轴投影 / pose 无法放置：`skipped`，不是 pass；
- 把 ±X/±Y 的阻挡误算进结论（聚合 `freeParts`）必须让断言变红。
| S4 | 文档 / skill / DESIGN / TODO / 决策记录 | docs parity、token 预算 |

分支策略：流体与 UI 收工后再从当时的 main 切 worktree（`feat/insert-path`），不现在切——`tools.ts` 60 天 152 次提交，晚切 diff 更小、回撤更干净。

## 10. 非目标

- 全序列强制（P2-10 ② 保持 open，本规格只**报告**顺序）；
- twist / 多段路径；
- 球阀「沿流道轴退出」（U26 ①；语料更弱：5 件无几何、无 `流道` 接口）；
- 爆炸视图接入（等路径成为稳定前提之后）。

## 11. 参考

- 契约与先例：`schemas/assembly-manifest.schema.json`（`node.features`）、`src/host/manifest.ts:918`、`src/host/tools.ts:11355`
- 扫掠算子：`python/cad_worker/worker.py:9440`（`op_retention`）、`src/host/tools.ts:8833`（`check_retention`）
- 门禁：`src/host/delivery-audit.ts:783`（`latest-*-failing`）
- 待办：`docs/dev/TODO.md` P2-10（可装入性）、U26 ①（爆炸方向）
- 探针修复：`c44eb37`（拆卸序列走到最后一件时的空 `present` 崩溃）

## 12. 2026-12-11 修订：从可选改为必选

> 本节覆盖 §7 的 D3 结论；决策理由见 `docs/DECISION-LOG.md` 2026-12-11。

1. **必选且一件一条**：每个 part 必须有且只能有一条 `insertions` 或一条 `insertionWaived`；`insertions: []` 和“一件多条”都是结构错误。候选先用 `plan_paths` 搜，契约只写选中那一条。缺路径 fail。整单 `legacy` 逃生口已删除（2026-12-12）。
2. **路径形状**：`along`（本件 datum）或 `axis`（世界方向）二选一；`twistDeg` + `axis` 时必须给 `point`，且 `axis` 必须带 `note` 说明为什么没有 datum。`by: "user" | "agent" | "assumed"`，缺省按 assumed。
3. **例外闭集**：`no-geometry`（确无 version/model.stl）、`printed-in-place`（在 `printInPlace` 对里，自动覆盖）、`subassembly`（在子装配节点下）、`no-solid`（网格不可扫；check 用 `isWatertight`+`meshVolume` 验，watertight 实体签 no-solid 会被拒绝）。`by` 只能是 `user`；有网格的件不能因为“找不到路径”而豁免。
4. **判定**：`missing > 0` → `fail`，审计 `insertion-missing` blocked；`skipped` 不算覆盖，审计 `insertion-skipped` blocked；豁免让状态到 `check`，审计 `insertion-waived` info。
5. **单件与 pose**：单零件短路 `free` / `clearedAt 0`；`transform.pose` 烘焙后扫掠。
6. **见证最小化（D4，2026-12-14）**：`blocked-until.order.removedBefore` 从“序列给出的集合”收成 1-minimal（逐个加回、路径仍通就保留），带 `minimized` / `checks`；不是最优序证明，只是最小见证。
7. **补路径入口**：`plan_paths` 支持 `part:"*"`，一次返回所有缺路径件的候选（datum 或 ±X/±Y/±Z），仍只读。
8. **成组（`attachedTo`，2026-12-13）**：成员先装到 host 上、随 host 进出，不需要自己的顶层路径；覆盖计数为 `grouped`。传递到根 host；成员不能有 `insertions`/`insertionWaived`，不能成环，不能与 `printInPlace` 重复。检查用 `merge_solids` 并成世界刚体再扫；`plan_paths` 只对 host 出候选。
9. **子装配单元（递归，2026-12-13）**：任何非 root 的 assembly 都是父级里的单元（只能 `axis`，不能 `along`）；它的直接子（part 或更内层 assembly）在它自己的层里各自需要 path/waiver。单元按嵌套 transform 用 `merge_solids` 合成刚体，在父层像一件一样扫；检查递归到每一层，`plan_paths` 也按层出候选。没有单独的 `assemblyStage` 字段，层级本身就是阶段。
