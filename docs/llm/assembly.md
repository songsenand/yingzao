[English](../en/llm/assembly.md) | 中文

# 装配契约：datum、配合与清单能证明什么

> 长解释参考；短规则在 `skills/cad-assembly/SKILL.md`。

A green assembly check means the declared interfaces were machine-checked against their operators. It is not a statement that the parts are manufacturable, printable or strong.

## Writing the contract: one entry, a reason, and a revision

`assembly/assembly.json` is a **sealed contract**, not a scratch JSON file. The only write
entry is `cad_assembly` (`action: "write"`); generic `write`/`edit`/`apply_patch` to it is
refused by the CAD filesystem policy, and a direct edit made through a shell is rejected by
`assembly/assembly.seal` on the next read.

Every write needs:

- `reason` — why the contract is changing (non-empty; recorded in `assembly/changes/`);
- `expectedRevision` — the current revision (0 for `create`), returned by the previous
  write/check; a stale revision is refused rather than silently overwriting;
- `mode` — `create` / `merge` / `replace`.

`cad_assembly` (`action: "check"`) also returns the current `contractRevision` / `contractHash`; use that revision for the next write.

It returns `changeId`, `contractRevision`, `contractHash` and a structured `diff`
(children/interfaces/root mutations). Use `dryRun: true` to preview the diff without
writing. If a direct edit is detected, run `dsh-cad-contract rebuild` to restore the last
recorded revision, then re-read and write with the current revision. `dsh-cad-contract
verify` checks the seal and the change chain.

## The document shape: do not guess it — the validator prints it

The manifest is a contract with a published schema (`schemas/assembly-manifest.schema.json`).
An invalid document is rejected with **path-addressed issues** (`/root/kind: expected "assembly",
got ...`) plus a **minimal valid example** and the endpoint syntax. When that happens, fix the
named path; do not try another shape.

The minimum that parses (same as the example in every validation error):

```json
{
  "schemaVersion": 1,
  "name": "example",
  "unit": "mm",
  "up": "z",
  "root": {
    "id": "machine",
    "kind": "assembly",
    "children": [
      { "id": "base", "name": "底座", "kind": "part", "version": "v001" },
      { "id": "beam", "name": "横梁", "kind": "part", "version": "v002",
        "transform": { "translate": [0, 0, 50] } }
    ],
    "interfaces": [
      { "id": "I1", "a": "base.V轴", "b": "beam.刀口",
        "type": "转动副", "severity": "hard", "check": "coaxial",
        "tolerance": { "min": -0.05, "max": 0.05 } }
    ]
  }
}
```

Four facts the shape does not make obvious:

- the node discriminator is `kind` (`"assembly"` | `"part"`), **not** `type`;
- interfaces sit on the node whose **DIRECT** children they connect (`root.interfaces`), and an
  endpoint is `"<childId>.<datumName>"` — a dot, not `:` or `/`;
- `tolerance: {min,max}` is the pass/fail criterion — **no tolerance means skipped, never pass**;
- a part node names its version with `version` (e.g. `"v003"`). A purchased part is
  `source: "stock"`: with a `version` it has geometry and is checked like any other part; with no
  `version` it is BOM-only and cannot be an endpoint.
- `process` on a part (or on the assembly root as the default) is
  `{id, source: "user" | "policy" | "agent", rationale?, confirmedBy?, confirmedAt?}`. The usual
  path is `source: "policy"`: the project has a top-level
  `manufacturing: {allowed: [{id}], approvedBy, mixApprovedBy?, preference?, delegate?}` — **one
  user decision on the allowed process set**, after which the agent assigns each part from that
  set; `mixApprovedBy` records the second decision (the `M:mix` summary). That is the 0–3 key-node
  model (policy, mix, exceptions), not a per-part confirmation loop. `source: "user"`
  is an explicit per-part decision; `source: "agent"` is a recommendation that needs confirmation
  unless an approved `delegate` policy covers it. An unconfirmed policy/recommendation is
  `unobserved` in `cad_deliver` (`action: "plan"`); it never runs a printability verdict on it. This is the field that
  lets "the user only has an FDM printer" narrow the allowed set once, instead of being asked at
  every part. The id vocabulary and the **supported / partial / planned** status live in
  [`processes.md`](processes.md): `allowed` is the decision space, an evaluator is a separate fact,
  and a planned process is recorded but reported `unobserved`, never a pass.

**Part datums: the version store is the authority.** For a `kind: "part"` endpoint, `a`/`b` resolve
against the datums the version declared (points/axes/planes/cylinders). A node's inline `datums`
array is an optional human hint and is often shorter — do **not** conclude an endpoint is dangling
from the inline list alone. When an endpoint resolves only against the version, `verify` reports
`model.datum-list-drift` as `info`; the model row stays `pass`.

## 开工对齐：`brief`（2026-11-14，2026-12-02 增补）

建模之前把下面这些和用户定下来，写进根节点的 `brief`；其中验收集由你推导、不从用户那里收菜单，然后开始画零件：

- **buyVsMake**：齿轮、轴承、弹簧、电机、紧固件——买还是做。默认是**问**，不是默认自制；
- **processes**：用户允许的工艺**集合**（可多选：FDM / 钣金 / CNC / 注塑）。用户给集合，**你**按零件选，并在每个零件的 `process` 里写明谁定的（沿用 `process.source`）；
- **verify：验收集由你推导，不是用户的菜单。** 契约与功能决定适用面：装配（≥2 件）、可制造性（每个要加工的件）、复核（每个打印件）永远适用；有转动副 / 滑动副 / 弹簧 → `motion` 与 `retention`（保持性，**每个装配都要**）；载荷路径止于断裂或大变形 → `strength`；动流体 → `flow`；外观只在被要求时。`retention` 的判据：每个零件沿接口轴 / 法向的逃逸方向必须被挡住，或 1 g 场景下没有零件离开原位；`travel` 取啮合长度 + 0.5，无啮合取 3.0，且必须回显。**沉默不是通过**：适用但既没验也没有豁免的维度是 `verify-unexplained`；豁免必须写保持 / 承载机制 + 载荷 + 力预算（或“没有载荷路径”），由审计逐条打印。用户只能**加**（“这项必须跑，不能豁免”），不能减。
- **预算（`budget.json`）是判据，不是契约**：它不在 `assembly.seal` 的哈希链上，改它不产生 revision。为了不再"判完就说不清按哪版判的"，`check_appearance` 会把读到的预算**随 run 存档**（`budget-snapshot.json`：path / sha256 / mtime / 内容），返回值里给 `budget.hash` 与 `modifiedAt`；summary 与 `[budget]` 行带 hash 前 8 位。这样即使工作区不在 git 里，也能复现当时那版判据。**仍没有**的是预算文件自身的变更史（谁改的、为什么）——需要追责时要另做封版。 组上的 `exposure`（`exterior` / `mixed` / `internal`）只做**归属对账**（声明 vs 测量），**不是豁免开关**：声明 `internal` 不会把该组从任何判据里剔除（Q4，2026-12-02 定稿）——“自己能写的豁免”等于没有检查。
- **limits**（2026-12-02）：设计最多能有多大——`maxX` / `maxY` / `maxZ`，mm，指**外廓尺寸**（hi − lo），不是坐标。用户能回答的是“能不能放进 600mm 抽屉”，而 `[lo,hi]` 还顺带固定了一个用户没选过的装配原点。**逐轴可选**：只知道“高度 ≤ 400”也是答案，缺的轴就是不判；确实没有限制时写 `{source:"none", by, note:"为什么没有"}`——**空白不算决定**。`source`（`space` / `mating` / `user-spec`）可选，**只有 `none` 是承重的**：它区分“没有限制”和“忘了写”。它是**前提**，不是判据，也**不换算成 `budget.json` 的 `envelope`**：envelope 是“摆在哪”的位置盒子，由人按需声明；尺寸与位置是两件事，换算需要原点，而原点正是它想避开的假设。 声明了 `limits` 后，`check_appearance` 会拿**实测整场景外廓**（含外购件）与它比较，超界进 `sizeLimit`，并复用 `budget.json` 的 `overruns` 三态（`group:"整机"`、`direction:"above"`、`acceptedBy` 必填）；**界内不会把 `check` 变成通过**——只有盒子被量过，外观没被判。

这条现在是**硬前置**（2026-11-28；2026-12-02 增加 `limits`）：session 绑定的 `cad_part`、`cad_check`、`cad_simulate`、`cad_assembly`（`write`/`info` 除外）在 `brief` 缺 `processes` / `verify` / `buyVsMake` / `limits` 时会报 `BOM gate` 并拒绝执行。创建 brief 的 `cad_assembly write`、只读的 `cad_inspect`/`cad_see`、`cad_session` 和 `cad_python` 放行；紧急开关 `DSH_CAD_BRIEF_GATE=off`。

`brief` **只整体写入**：`merge` 替换整个 `brief` 对象，不是逐字段 upsert，所以缺字段的部分 brief 会在写入时被拒（`write_assembly: a brief is written whole`）；已声明的 `limits` 也不能被静默删掉——要去掉就显式写 `source:"none"` + `note`。

每条带 `by: "user"` 或 `by: "assumed"`。`cad_deliver` (`action: "audit"`) 会把 `assumed` 的逐条列出来（`info`）——**没问过的假设就是交付偏离 brief 的方式**。

**零件颜色**：根节点每个 child 可以带 `color`（`#rrggbb`）。它是**沟通标签**，不是材料/表面/规格：
面板的装配视图和回放用它上色，于是你和人说的是同一个零件。没写 `color` 的零件保持原有调色板
（不凭空加色）；报告、表格、契约里**不使用**颜色。装配里有同轴复合件、成对齿轮时尤其值得标，
因为它们最容易被人按颜色叫错名字。

**`verify` 是硬要求，其余是记录。** 声明了 `motion` / `strength` / `retention`，就必须有一条**新鲜**的对应 run（引用最新版本），否则 `cad_deliver` (`action: "audit"`) 直接 `blocked`（`verify-required-motion` / `verify-required-strength`）。**没写 `brief` 时**，只要 ICD 里出现 `转动副` / `滑动副` / `弹簧`，`motion` 自动成为要求（`verify-derived` 会说明这个推导）——这是发条青蛙那次“README 写着未测 live 仿真、交付照样过审”的补丁。要缩小范围，由你写一条带理由的豁免（机制 + 载荷 + 预算），审计打印 `verify-waived`——**那是一个决定，不是一次通过**；用户加的“必须跑”项不能被你豁免。

**多零件项目的功能仿真与整机仿真交付门（2026-12-22；2026-12-24 扩展为两类缺一不可）。** 清单有 2 个及以上带 `version` 的几何 part 节点时，即使 `brief.verify` 没有写 `motion`，交付审计也要求**同时**具备至少一条新鲜 PASS 的整机仿真（`motion` / `physics` / `fluid`，覆盖全部几何节点版本；缺失为 blocked `whole-machine-simulation-missing`）和至少一条新鲜 PASS 的功能仿真（同三类 run，覆盖几何节点版本的真子集；缺失为 blocked `functional-simulation-missing`）。已声明 `motion`（或运动接口派生 `motion`）时，更严格的整机 motion/physics 要求优先，不重复报整机 finding；功能仿真义务独立存在。清单几何节点只有一个不同版本时无法按版本区分，功能义务不适用。机器页的 `功能仿真` / `整机仿真` 入口只在对应类别有 run 时出现。

**现状（2026-12-04；2027-01-01 对齐）**：`skills/cad-assembly/SKILL.md` 已按当前实现写明——声明的 verify 种类被强制、运动接口推导 `motion`、省略 `motion`/`retention` 时打印 `verify-waived`；`verify-unexplained` 与结构化豁免（`verifyExcluded` / `verifyMust`）尚未实现。

## 插入路径：`insertions`（2026-12-10）

装配检查证明的是"装好后的位姿不干涉"，不是"件装得进去"：v029 的底座档条横在轴孔正上方，轴的
下压路径被堵死，45 对干涉全绿；万向节的闭合耳孔 + 独立销也只验了装好后的状态。`insertions` 把
"这件怎么进去"写成契约里的一条声明，由同一个 `cad_assembly`（`action: "check"`）扫掠。

**写法。** 挂在要移动的 **part 节点**上，方向只引用本件自己的 datum：

```json
{ "id": "pin_py", "kind": "part", "version": "v012",
  "insertions": [{ "along": "销轴", "travelMm": 13 }] }
```

`along` 必须是该版本 `datums.json` 里的 `axis` / `cylinder`（写本件的 datum 名，不写 `件.datum`）；
没有 datum 的版本改用 `axis`（世界方向；带 `twistDeg` 时还要 `point`），并写 `note` 说明为什么没有 datum——这是真实路径，不是豁免。
`travelMm` 是"从外面到装配位"的距离，但它是**下限**：检查会沿轴一直扫到该件离开**所有其他件的
包络盒**，并把清空距离 `clearedAt` 报回来；声明短于它会被拒绝（skipped），不会报 free。`from` 可选
（`+` / `-`，相对 datum 的 dir），缺省两侧都测、至少一侧可进。

**必选（2026-12-11）。** 每个 part 必须有且只能有一条 `insertions` 或一条 `insertionWaived`；
`insertions: []` 和“一件多条”都是结构错误（候选先用 `plan_paths` 搜，契约只写选中那一条）。缺路径直接
`fail`，交付审计出 `insertion-missing`。每条路径写 `by`（`user` / `agent` / `assumed`，缺省 assumed），
审计会逐条列出 assumed/agent——机器猜的路径不读作人的决定。
只有四类可豁免：`no-geometry`（确无 version/model.stl）、`printed-in-place`（在 `printInPlace` 对里，自动覆盖）、
`subassembly`（在子装配节点下）、`no-solid`（网格不可扫；check 会读网格，watertight 实体签 no-solid
会被拒绝，不能拿它把实体从扫掠里藏掉）；`by` 只能是 `user`，有网格的件不能因为"找不到路径"而豁免。单零件装配短路为 `free`（`clearedAt: 0`），仍然要求一条路径。

**子装配单元（递归）。** 任何非 root 的 assembly 都是它父级里的一个单元：它需要一条 `insertions`
（只能用世界 `axis`，assembly 没有 datum），它的**直接子**（part 或更内层 assembly）在它自己的层里
各自需要 path/waiver；单元按嵌套 `transform`（rotate/translate/pose）用 `merge_solids` 合成一个刚体，
在父层像一件一样扫。检查递归到每一层：root 层看整台子装配的进出，单元层看内部零件怎么装进子装配；
`plan_paths` 也按层出候选，leaf 的 spec 路由到它自己的层。没有单独的 `assemblyStage` 字段——
层级本身就是阶段。单元或内部零件缺路径都计 `missing`。

**成组（`attachedTo`）。** 一个件可以写 `attachedTo: "host"`，表示它**先装到 host 上，随 host 一起进出**：
它不需要自己的顶层路径，覆盖计数是 `grouped`。组是传递的，只有根 host 真正移动；成员不能再声明
`insertions`/`insertionWaived`，不能成环，也不能和 `printInPlace` 重复建模。check 用 `merge_solids` 把
host+成员并成一个世界坐标刚体再扫；`plan_paths` 也只对 host 出候选，不会给成员单独出路径。

"清空"是相对整个装配的包络盒，不是逐对零件：一个件待在有间隙的空腔里时与谁都不接触，但它仍在
盒子里面——所以"零相交"不等于"在外面"，只有离开包络盒才算。

**四种结论。**

| 结论 | 含义 | 后果 |
|---|---|---|
| `free` | 装配位姿下，声明轴的那一侧全程无阻挡 | 通过 |
| `blocked-until` | 位姿下不通，但拆卸序列的某一步沿**同一轴**可通 | 报告**最小**见证顺序；**不是缺陷** |
| `blocked` | 任何一步都不通 | 硬失败：run 变红，交付被 `latest-assembly-check-failing` 挡住 |
| `skipped` | 无网格 / 不可放置的 pose / datum 缺失 / travel 太短 | 不算覆盖；交付审计 `insertion-skipped` |

`blocked-until` 是必要的：横档是独立件时，装配位姿下同样插不进，但"先轴、后横档"是合法顺序；
`order.removedBefore` 会被最小化（1-minimal：集合里每个件都是必需的；`minimized` / `checks` 说明结果），
不会把 base 这类没必要的件列进见证。
把它报成失败会否掉正确设计。**只有 `blocked` 需要改设计**，报告会给出每个受阻侧最近的阻挡件与距离。

**它承诺什么。** 只承诺"在 manifest 记录的装配位姿下、沿该轴的直线段"。转体、多段、顺序最优、
公差、柔性、重力、压配力学都不测；`free` 不是"一定能装"，只是这条路径上没有几何障碍。报告里的
`insertionScope` 原样带着这句话。

**压装座（`pressFit`）。** 有些座本来就该过盈（压入、热装）。声明
`pressFit: { kind: "press" | "thermal", bandMm, maxVolumeMm3 }`：只允许在距装配位 `bandMm` 以内、
体积不超过 `maxVolumeMm3` 的干涉。

| 情形 | 结论 |
|---|---|
| 全程干涉 ≤ 0.5mm³ | 通过（接触噪声） |
| 只在 band 内、声明了、≤ 上限 | 通过，回显实测体积 |
| 只在 band 内、声明了、> 上限 | **警告，不阻断**（"声明 5，实测 24.1"） |
| 只在 band 内、没声明 | **阻断**（提示 declare pressFit） |
| 越出 band（路径中段） | **阻断**（声明范围不成立，不是数值不准） |
| band 内干涉比装配位姿还大（往实体里压） | **阻断**（那是撞，不是座） |

带 `twistDeg` 时，`pressFit` 也覆盖**锁止位姿**（压紧面顶住邻件的预载）——静态预载不是瞬态，`snapFit` 盖不住它。
体积上限和 band 都是**人给的**，引擎不发明产品阈值；0.5mm³ 只是测量噪声容差。超上限的警告
会以 `insertion-warning`（warn）出现在 `cad_deliver audit`，不阻断交付。

**让路位姿（`openedBy`）。** 有些路径要先转开一个关节（风扇叶片后面的螺丝）：叶片不拆、只转。
声明 `openedBy: [{ joint: "J_blade", part: "blade", angleDeg: -90 }]`，`joint` 是 manifest 里的
`转动副`/`滑动副` 接口 id，`part` 是它的一个端点。检查分两步：

1. **位姿本身**：转过去之后先验它不与其他件干涉（撞到外壳的"让开"是假的）；
2. **路径**：在该位姿下扫目标件的轴。

| 情形 | 结论 |
|---|---|
| 位姿合法、路径清空 | 通过，并回显 `openedBy` |
| 角度不对、路径仍被挡 | 不通过（free 之外的任一态） |
| 位姿自身干涉 | **阻断**（"the pose itself interferes"） |
| joint/端点/datum 找不到 | `skipped`，不猜 |
| 被一个有转动副/滑动副的件挡住、但没声明 | 阻断（若该件可拆则是 `blocked-until`），提示声明 `openedBy` |

结果里的 `needsPose: true` 表示这条路径**必须**先进位姿（拆卸顺序/爆炸图要先摆位姿）。
v1 只支持"每个件一个位姿、纯旋转"；边转边拆（拧三圈转三圈）不建模。

**装配顺序 `assemblySequence`（2026-12-16）。** 每个 assembly 节点（root / 子装配）可声明
`assemblySequence: ["housing", "bearing_bottom", ...]`：该层参与装配的直接子节点 id，按**安装先后**
排列。只列可安装步骤（`free` / `blocked-until` 的零件或子装配单元），不列 `attachedTo` 成员、
`printInPlace` 件、`insertionWaived` 件、`blocked` / `skipped` 件；子装配在父层占一项，内部顺序写在
该子装配节点自己的 `assemblySequence`。写契约时结构校验（assembly 节点、数组、去重、直接子节点），
`check_assembly` 校验它恰好覆盖所有可安装步骤一次，且满足 `blocked-until` 的 `order.removedBefore`
逆序约束（B 的 `removedBefore` 含 R ⇒ 安装顺序 B 在 R 前）；不合法直接 fail。
报告必带 `assemblySequence: { source: "declared" | "check", steps: [{step, part}], issues? }`：
声明合法即 `declared`；未声明则由检查器按已验证的拆卸 `sequence` 反转得到并标 `check`；声明被拒时
带 `issues`（判定 fail）。旧报告没有该字段时面板才回退推导并注明。
报告还保留逐层结构 `assemblyLevels: [{ id, parent?, children, assemblySequence? }]`（root 在前，
子装配按树列出；每层有自己的顺序与直接子节点），每条 `insertions[]` 行带
`levelId`（所属层的 id；root id 表示顶层）。旧报告缺少 `assemblyLevels` / `levelId` 时仍按
root 平面回退，面板标为旧报告；新报告的装配视图可按组件独立或连续总装播放，契约零件台按
装配步骤组分显示（可展开到组内零件）——这些展示不改变检查/交付门的证据规则。

**操控可达性 `operatorAccess`（MOT-01，2026-12-21）。** 顶层可选数组，独立于 `simulate_motion`：
运动干涉为 0 不代表手能握住或从外部伸进去。每个手动操控件声明一个握柄圆柱、手部净空、前臂
通道和操控行程；`check_assembly` 用精确几何逐姿态检查，结果进装配检查报告（`operatorAccess[]`
与 `summary.operatorAccess`），失败让装配检查 fail，跳过让它保持 check，不新增 claim 类型。

```json
"operatorAccess": [{
  "id": "crank",
  "part": "crank",
  "grip": { "datum": "握柄中心", "axis": [0, 1, 0], "radiusMm": 6.5, "lengthMm": 20, "offsetMm": 7 },
  "hand": { "radialClearanceMm": 25, "lengthMm": 40 },
  "forearm": { "direction": [0, -1, 0], "radiusMm": 35 },
  "sweep": { "type": "revolute", "anchorMm": [56, 56, 56], "axis": [0, 1, 0], "from": 0, "to": 360 },
  "samples": 36
}]
```

- `grip.datum` 是该 part 版本 `datums.json` 里的 datum（point / axis / plane / cylinder）；datum 为
  point 时必须给世界方向 `grip.axis`，axis/cylinder 可直接取自身轴向，plane 取法向。`offsetMm` 沿
  握柄轴向平移圆心。
- `hand` 是握柄圆柱外的同轴环形净空：外半径 `grip.radiusMm + radialClearanceMm`，轴向
  `hand.lengthMm`；`forearm` 从握持中心沿世界 `direction` 延伸到整机 AABB 之外，半径 `radiusMm`。
  两者都减去握柄圆柱；检查时 `part` 及其 `attachedTo` 成员随 `sweep` 运动，其余零件固定在清单位姿。首次相交会
  报 `firstCollision: { at, part, volumeMm3 }`；`samples` 取 24–240（默认 36），低于下限的清单
  会在校验阶段被拒。
- 通过只表示声明的刚体净空规在声明行程内没有被挡住；不建模手指关节、握力、舒适度、其他零件
  同时运动或操作者体型。它**不要求手柄必须伸出外壳**（凹在开口内且手/前臂通道畅通也可 pass），
  也不改变 `brief.limits` 的整机包络约束。电气/LED/USB 等“能不能发电”仍是台架项，不由本检查或
  motion 证据证明。旧示例不因新增声明而自动获得结论；需要手动声明并重跑检查。

**爆炸图用哪条路径？** 整机演示会读最新的 assembly check 报告：声明了 `insertions` 且
`free` / `blocked-until` 的件，按出向（`removalDirection`，缺省用 `axisWorld` 与 `entrySides`）和
`max(clearedAt, 自身沿向外尺寸)` 飞出；`openedBy` 的服务位姿随爆炸滑块从 0 转到声明角度；
`printInPlace` 的件保持不动（和谁一起打印就一起留在原位）。爆炸视图与装配视图（面板机器栏的
「爆炸视图」「装配视图」）共用同一个路径提取（`assembly-path.ts`）；装配视图按 `assemblySequence`
把路径倒放成步骤动画（含 `retract` / `unseat` / `twist` 的逆序阶段）。没有报告时回退到按包围盒猜的
几何爆炸。

**打印成形（`printInPlace`）。** 有些件是**打印出来就已经装在一起**的（销在套里、铰链），不需要装配。
在 manifest 根部声明：

```json
"printInPlace": [{ "a": "销", "b": "套", "gapMinMm": 0.2 }]
```

- 它们是**一个打印件**：不进拆卸顺序、不能为了给别的件让路而被拆掉；
- `gapMinMm` 是工艺最小值（来自工艺 profile，由人写进契约）；检查测两件的最小距离，小于它
  → **fail**（会熔在一起），相交 → fail（打印成一坨）；
- 这也就是"不可拆"的表达：被打印件挡住的件判 `blocked`，不是 `blocked-until`。

**旋锁/卡口（`twistDeg`）。** 护网、电机仓盖这类"先转再拔"的件：`{ along, travelMm, twistDeg }`。
检查先绕同一 datum 轴采样旋转（8 段）确认转动本身不撞，再把转到位的件沿轴扫出去；转错方向/不转
→ 不通过；转动途中撞到筋 → 阻断。爆炸图按滑块比例先转、再沿轴移出。

**预行程（`unseatMm`）。** 预紧/压紧的关节常常要先让开一点：`unseatMm` 沿同一轴预走（正 = 向外
拉、负 = 向里推），再旋锁/拔出。检查先验预走后的位姿不干涉（撞住 → 阻断），再验旋锁/拔出；
爆炸图先预走、再转、再拔。

**两段缩回（`retract`）。** 径向定位销这类件要先侧向缩回、再轴向拔出：
`retract: { along|axis, distanceMm, note? }`。检查先烘缩回位姿并验它本身不干涉（撞住 → blocked），
再从该位姿沿主轴扫出去；结果带 `retract`。与 `unseatMm` 互斥（都是预行程）；`axis` 要写 `note`。
只有一段 retract，不建模折线/绕障。

**弹性卡扣（`snapFit`）。** 有些关节转动**或直插**时靠弹性变形越过卡点：声明
`snapFit: { maxVolumeMm3, by: "user" | "assumed" }`，允许转动/直插途中的瞬时干涉不超过这个体积。
`by` 必填：这是工艺决定，agent 只能标 `assumed`，审计会把它列出来。检查报告实测峰值，**应变不验**
（几何算不了）；起点与锁止/拔出终点必须仍然清空；超过上限是警告（不阻断），未声明仍阻断。
审计**始终回显 `cap / measured`**；`assumed` 或 `cap > 10 × measured` 各给一条 warn——不是新的
pass/fail 阈值，只是让“声明 1000、实测 49”这种差距可见。

**静态接触（`validate_assembly` 的 `contacts`）。** 座面/滑配/夹紧面本来就比工艺间隙小：
`contacts: [{a, b}]` 声明这些 pair 是**有意接触**，`too_tight` 改成 `ok`（`contact:true`），但**干涉仍 fail**，
`clearanceThreshold` 保持调用者的选择。不要用“把阈值降到 0”来表达接触——那是把判据一起关掉。

**路径怎么搜？** `cad_assembly` 的 `plan_paths` 动作：agent 给候选（datum/axis、侧、twist/unseat/snap），
引擎**一次调用**返回 `free/blocked`、`clearedAt/blockedAt`、`blockers`、twist 峰值。连续参数归引擎，
agent 只选路与解释；`free` 仍只是必要条件，选中的路径要写进契约再跑一遍 check。

**什么时候必须声明。** 每个 part 都必须（见上面的“必选”）：要么一条 `insertions`，要么一条
`insertionWaived`，要么 `attachedTo` 随 host。没有“不声明 = 不检查”这条路。夹具压住基座这类语义用
`cad_check`（`action: "retention"`）的 `ground`，不写进契约。

## Where this sits in the delivery discipline (updated 2026-10-20)

`cad_assembly` (`action: "check"`) is a **delivery tool**: `cad_assembly` (`action: "validate"`) measures, this one judges against
the contract. Read its **`judgement`**, not `overallStatus`:

| what happened | judgement |
|---|---|
| any `hardViolation` | **excluded** — a witness contradicts the contract |
| any `skipped` or `intentFlag` | **difficult** — an interface nobody evaluated, or a soft signal. A skipped check is exactly "unevaluable" and never a pass |
| none of the above | **not-excluded** — no counter-example; never "ok", never "safe" |

`judgedBy` breaks those counts down so the reader does not have to re-count the arrays.

**默认回复被裁过（2026-12-01）。** `cad_assembly` (`action: "check"`) 默认每个列表最多 20 条：`hardViolations` / `intentFlags` / `skipped` / `features` 按清单顺序，`undeclared` 按最小间隙从近到远；各列表给出 `*Omitted`。`includeDetails: true` 回全量，`maxItems` 可调（1–100）。`summary` / `judgement` / `judgedBy` 不变。

**默认回复被裁过（2026-12-01）**：`cad_assembly` (`action: "validate"`) 在超过 8 对时默认只回最差 8 对 + `pairSummary`（总对数、干涉/过紧计数、最差间隙、最大干涉）+ `pairsOmitted`；不超过 8 对时原样返回；`includePairs: true` 才回全量，`maxPairs` 可调（1–50）。完整 `pairs` 仍在 run 的 `report.json`。裁的是 facade，legacy 工具契约不变。

**`cad_deliver` (`action: "preflight"`) runs the assembly job itself** — the same `runAssemblyCheckJob` as
`check_assembly`, reusing a fresh assembly-check witness when the versions and manifest/contract hashes
match the current contract. A missing manifest is not a pass. You can still run `cad_assembly` (`action: "check"`)
yourself and cite it as an `assembly` claim; a claim with no fresh check comes back as
`claim-without-evidence`, which is the gate working, not an error.

## Facts that are not obvious from the tool descriptions

- **`cad_assembly` (`action: "check"`) reports the operator it actually ran.** `check` is the declared `check`, else the type-derived operator: `紧固` runs `diameter-match` (not a blanket `distance`), while `间隙`/`贴合` run `distance`. If you cite a check, cite that field.

- **`cad_assembly` (`action: "check"`) machine-checks seven operators.** `distance` is datum-kind
  aware: **plane/plane → perpendicular plane distance** (lateral anchor offset is
  not a gap), **plane/point → point-to-plane**, anything else → point-to-point.
  `diameter-match` (`datum_cyl`) is pure geometry. `coaxial` measures the
  offset between two axis datums (line-to-line) and flags non-parallel axes —
  the operator for "these two bores line up". `motion-clearance`
  evaluates the static distance AND records whether motion was evidenced, so
  cite the run that proved it: `"evidence": {"runId": "r020"}` (legacy
  `"params": {"runId": "r020"}` is still accepted). A cited run that is missing,
  not a motion run, or not passing turns the interface into a hard-violation. `spring-preload` computes force = stiffness × (free length −
  measured installed length), so it needs `params.freeLengthMm` and
  `params.stiffnessNPerMm` and the spring's **own two ends** as `a` and `b`.
  `spring-behaviour` is the richer axial-spring check: it measures the installed
  length and reports deflection, force, direction, solid-height clash, travel,
  and the force at the travel endpoint (not just the installed preload), plus a
  slenderness attention. Its `elastic` object is the general envelope
  (`behavior`, `standardId`, `direction`, `freeLengthMm`, `stiffnessNPerMm`,
  `solidHeightMm`, `outerDiameterMm`, `guided`, `forceBudgetN`,
  `requiredTravelMm`, `stiffnessTolerancePct`, `source`). `standardId` fills only
  fields the manifest did not declare; explicit fields win. It always reports an
  order-of-magnitude band (`forceDecadeN`, e.g. 18.7 N → `[10, 100]`), plus a
  k-tolerance band when `stiffnessTolerancePct` is declared. It compares against
  the **user-declared** `forceBudgetN` / `tolerance` / `requiredTravelMm`; with none of those it comes
  back `skipped`, not passed. When `direction` + `requiredTravelMm` allow it, it
  reports `forceAtTravelN` and checks that endpoint force too — the installed
  preload is not the force at full press. It never invents child/adult or product
  thresholds.
  `standardId` is a **curated spring seed catalog**, not the 99-item `library/` standard-parts
  catalogue (`docs/llm/library.md`): the seed is deliberately small (the pen spring is the
  first entry). An entry is added only for a purchased, reused part with a source/tolerance;
  self-designed flexures stay formula/family checks; a one-off stays `skipped` + agent.
  Explicit manifest fields win; an unknown id is a validation error, never a
  silent fallback.
  `snap-fit` is the **卡扣** operator: `lobeCount`, `lobeWidthMm`,
  `lobeThicknessMm`, `leverArmMm`, `radialInterferenceMm`, `youngModulusMPa`,
  optional `leadAngleDeg` / `frictionCoeff` / `retentionAngleDeg`, and the
  user-declared `forceBudgetN` (insertion) / `maxStrainPct` / `retentionLoadN`.
  It reports a beam-model radial force, wedge-model insertion force, root strain
  and self-lock; its default output is one headline + worst + `nextLook`, with
  the L2 utilization rows behind `detail: "checks"`. The beam model is an
  upper-bound estimate, not a contact simulation; complex undercuts/self-contact
  are outside its domain. Anything else is reported as `skipped` — and the skip
  text says what would make it checkable. Do not read a green verdict as
  "everything in the manifest was verified"; read the `skipped` list.
- **A meshing angle is a `pose`, not a `transform`.** A part that must sit at a
  engagement/tooth phase (gear in its rack, cam on its lobe) gets
  `"transform": {"pose": {"datum": "<axis datum>", "angleDeg": -40.1}}` in the
  manifest node: the part rotates about its OWN datum axis and the datums follow.
  A whole-part `rotate` would also swing the D-flat, the keyway and every anchor
  with it — microscope3 rejected that route for exactly that reason.
  `cad_assembly` (`action: "validate"`) parts accept the same `pose` argument.
- **A threshold is a choice, so the report states it.** The `clearanceThreshold` of
  `cad_assembly` (`action: "validate"`) (default 0.75mm) decides what counts as "too tight", and
  `adjacencyThresholdMm` on `cad_assembly` (`action: "check"`) decides what counts as "near" in the
  undeclared-pair discovery. A 1.0mm deliberate gap is invisible at 0.75: raise
  the threshold when the design keeps clearance gaps you want listed, and say
  which threshold a verdict came from. Printed threads polygonise: a sub-µm³
  interference residual is discretisation, and `interferenceEpsilonMm3`
  (default 1e-3) tells `cad_assembly` (`action: "validate"`) where residual ends and clash begins.
- **An imported part has no datums until you declare them.** Generated parts get
  them from `datum()` / `datum_cyl()` in their SCAD; an STL carries none, so
  either the `datums` argument of `cad_part` (`action: "import"`) or `cad_assembly` (`action: "datums"`) afterwards makes the
  part an interface endpoint. `cad_assembly` (`action: "datums"`) in write mode creates a NEW version
  (the mesh is copied, not changed) — point the manifest at the returned id.
  Without either, the part is still fully measurable and assemblable, just not
  *addressable* by `cad_assembly` (`action: "check"`).
- **Stock (purchased) parts with a version are ordinary parts.** Give the node a
  version (from `cad_part` (`action: "import"`), a library release, or a copied vendor model) and it
  is measured, checked for interference and usable as an interface endpoint —
  `source: "stock"` only marks it purchased (no printability/process expectations).
  A stock part **without** a version is BOM-only: it has no geometry, cannot be an
  endpoint, and its influence must be folded into the surrounding datums.
- **`features` are CHECK-ONLY declarations.** v1 supports `hole-pattern`:
  `{kind:"hole-pattern", axis:[x,y,z], centerMm:[x,y,z], pcdMm, count,
  diameterMm, toleranceMm?, through?}` on a part node. `cad_assembly` (`action: "check"`) compares
  the declaration with the version's mesh via `cad_inspect` (`action: "features"`) and reports
  missing/off-PCD/wrong-diameter/not-through holes; it **never generates
  geometry** from the declaration. A BOM-only stock part's feature is
  `skipped`, not passed, and a skipped feature makes the judgement `difficult`.
  v1 matches holes that `cad_inspect` (`action: "features"`) reports on **planar faces**; it checks
  count / PCD / diameter / axis / through, **not angular spacing**. A hole whose
  opening is on a curved surface is outside v1, and an even angular distribution
  still needs a datum/coaxial interface if orientation matters.
- **Undeclared adjacency is a feature, not noise.** A warning about a
  near-touching pair that is not in any interface means the manifest has a gap:
  either declare the interface or move the parts apart. It is the one check that
  catches what nobody thought to declare.

## 一个零件一个版本；回退一个零件（2026-12-03）

- **契约里同一零件只能有一个版本。** 节点写的是 `version`，不是 part；零件身份由 `version.partId` 反查。两个节点分别写 v012/v013 会让设计一半新一半旧。`cad_assembly write` 会**硬拒绝**这种契约；交付审计给 `mixed-part-versions` **blocked**（手改文件也拦）。需要两个不同形状，就是两个零件：各自命名、各自版本链。
- **回退单个零件**：`cad_part revert {versionId}`。它不把指针拨回去，而是**追加一个旧几何的新版本**（字节复制、`source.kind="revert"`），并在同一调用里把该零件的**所有**契约节点改指过去。新版本没有任何 run，所以必须重跑检查——回退不豁免门禁，这是它的目的。注销的零件不能回退（重新绘制）；不在契约里的件不叫回退（那是 variant，用 `generate`）；被 merged 体吃掉的版本、或会丢失接口 datum 的版本，都会被拒绝。`dryRun:true` 先看后做。

## Traps that have cost real iterations

- **A coaxial claim checked as two points is not checked.** Two well-chosen
  points pass while one bore is tilted. Interfaces about alignment use
  `"check": "coaxial"` with `datum_axis`/`datum_cyl` endpoints — it measures
  axis-to-axis offset AND flags non-parallel axes.

- **“工艺 X 只能做 Y” 是待确认的约束，不是结论。** 减速器那次没问过可外购件、
  也没问允许哪些工艺，就把 “FDM 就只能蜗杆传动” 当前提开工——方案空间被静默砍掉，
  直到返工才暴露。推断出来的约束要说出它排除了什么，再把选项交回用户；
  `brief.processes` 记的是用户允许的**集合**，不是某一个工艺。

## Early sweep screen (2026-11-25)

- **`cad_check` (`action: "sweep"`) is the pre-motion screen.** Give one moving
  version, the static versions, and a declared joint range (`revolute` degrees or
  `prismatic` mm). It computes a continuous swept AABB envelope, then closest-point
  clearance samples, and refines only where clearance is below `2×minFeatureMm` until
  the arc step is `<= minFeatureMm/2` or `maxSamples` is exhausted.
- **It returns `collision` / `suspect` / `uncovered` / `clean`, not a delivery
  verdict.** `uncovered` means the budget ran out before the target arc step; never
  read it as clean. A positive clearance is not a pass.
- **The declared range is the assumption.** If the real linkage swings less, the
  screen can be conservative; if it swings more, the screen proves nothing. State the
  range, then run `cad_simulate` (`action: "motion"`) for the pass/fail timeline.

## 接口建议（`cad_assembly` action `suggest`，2026-11-25）

装配检查会说“52 对未声明”，但不会说你该用哪个 datum，于是每个接触都要手写。`suggest` 跑同一套邻接扫描，读每个零件的 datum，给出**可直接编辑的接口模板**：distance 接口 + 实测间隙 + 对称容差。

- 模板只是起点：它取每件的第一个 point datum（或第一个 axis/plane/cylinder），所以要复核选中的 datum。
- 它**从不写契约**；写仍走 `cad_assembly` action `write`。
- `skipped` 列的是无法模板化的 pair（缺 datum 等），不是通过。
- 阈值默认 0.75 mm；`maxSuggestions` 默认 20、上限 60。
