[English](../en/llm/agreement.md) | 中文

# 设计约定（agreement）

开工前的项目级意图，文件 `<project>/agreement.json`。它回答“动手之前哪些决定已经定了、哪些还没定”，**不是** `assembly.json`（封存契约）、**不是** `cad_deliver.plan`（交付检查清单），也**不是** WBS。

## 什么时候写

- 多零件装配：**在生成第二个不同零件类型之前**。单零件项目不需要；同一零件的新版本不触发。
- 门：`cad_part.generate` 的第二个不同生成件类型在 `agreement` 不是 `ready` 时拒绝；`dryRun` / `preflight` 不触发；`DSH_CAD_AGREEMENT_GATE=off` 关闭。
- 先写草稿也可以：`write` 接受 `incomplete` / `conflict` 的文档，但门只放行 `ready`。

## 四张表

| 表 | 记什么 | 为什么 |
|---|---|---|
| `space` | `facts`（数值 + 单位 + 来源）与 `checks`（可求值的不等式）；或 `noChecks`（理由 + by） | 中心距 vs 半径之和、轴环 vs 轴向堆叠；不用几何就能算 |
| `assembly` | `units`（装配单元）与 `sequence`（插入/拆出/服务顺序） | 先拆谁才能到哪颗螺钉；不把路径/顺序问题留到装配检查 |
| `scope` | `inEvidence` / `notPromised` / `profiles` | 哪些件进证据、哪些 BOM-only、哪个工艺 profile 有效；它是决定，不是检查默认值。证据层把 label 映射为证据 domain（geometry/assembly/motion/strength/flow/retention/manufacturability/appearance/review）或 part id；`notPromised` 优先，范围外的义务仍可见但不算 required |
| `decisions` | `question / answer / by / at` | 用户拍板与 `assumed` 假设分开；失败检查只有命名的用户决定才能豁免 |

`brief` 仍记四件开工决定（processes / verify / buyVsMake / limits）；`agreement` 只记空间、装配、范围与随之而来的决定；`assembly.json` 的 `interfaces` 仍是封存后的契约。不要在 agreement 里复制 brief 或接口清单。

## 读写

```text
cad_session({ action: "agreement", args: { op: "show" } })
cad_session({ action: "agreement", args: { op: "check" } })
cad_session({ action: "agreement", args: {
  op: "write", expectedRevision: 0, reason: "kickoff",
  agreement: { ... }
} })
```

- `show` / `check` 只读，不创建文件；`write` **整体替换**，`expectedRevision` 必填（新建用 0），陈旧值拒绝；每次写入追加一条 `history`。
- `revision`、`updatedAt`、`history` 由工具写；不要手改 `agreement.json`。
- 状态由工具求值，永不手写：`missing` / `invalid` / `incomplete` / `conflict` / `ready`。
  - `invalid`：形状错、未知 fact、表达式非法、单位混用、重复 id、豁免指向非用户决定；
  - `conflict`：检查求值为 fail 且没有用户豁免；
  - `incomplete`：形状对，但四张表还有空项。

## space.checks

`facts` 的 `id` 是表达式里的变量；**同一条 check 里用到的 fact 必须同单位**（`mm` / `deg` / `count` …），混单位直接 invalid。`source` 取 `prompt | user | library | assumed`。

`expr` 只支持数字、fact id、`+ - * /`、括号和**一个比较**（`<= >= < > == != =`）。中文/数学符号 `≤ ≥ × ÷` 会被正规化。不要写函数调用或赋值。每条 check 至少引用一个 fact；`1 >= 1` 这种常量比较不算预算。

```json
"space": {
  "facts": [
    { "id": "center_distance", "value": 42, "unit": "mm", "source": "prompt" },
    { "id": "rotor_radius", "value": 40, "unit": "mm", "source": "prompt" },
    { "id": "crank_shaft_radius", "value": 5, "unit": "mm", "source": "prompt" }
  ],
  "checks": [
    { "id": "crank-clears-rotor",
      "expr": "center_distance >= rotor_radius + crank_shaft_radius",
      "why": "Ø10 crank shaft must not pass through the Ø80 rotor disc plane" }
  ]
}
```

上例求值为 `42 >= 45`，是 `conflict`，不是 pass。要么改设计（缩短轴、移轴、缩盘），要么在 `decisions` 里由用户明确接受并写 `waivedBy`；`assumed` 决定不能豁免。

不写数值预算时用 `space.noChecks`（必须带 `reason` 和 `by`），空 `checks` 不算通过。

## 字段速查

- `goal`：一句话目标；`acceptance`：至少一条可观测验收。
- `decisions[].by`：`user | assumed`；`by: "user"` 必须带 `at`。
- `scope.profiles[].source`：`builtin | project | assumed`；`assumed` 的 profile 会在报告里列为假设。
- `assembly.sequence[].step`：从 1 开始的正整数，唯一；`action` 是非空字符串（`insert` / `remove` / `assemble` / `service` …），`target` 是件名或单元键。

## 例子：先写空间与顺序，再建模

```json
{
  "schemaVersion": 1,
  "goal": "桌面手摇行星减速器 5:1",
  "acceptance": ["输入 5 圈输出 1 圈", "21 件装配 0 blocked"],
  "space": {
    "facts": [
      { "id": "height_envelope", "value": 55, "unit": "mm", "source": "prompt" },
      { "id": "collar_width", "value": 10, "unit": "mm", "source": "library" }
    ],
    "checks": [
      { "id": "collar-fits", "expr": "height_envelope >= collar_width",
        "why": "shaft-collar.10 must fit in the axial stack" }
    ]
  },
  "assembly": {
    "units": [{ "key": "core", "name": "19 件核心装配" }],
    "sequence": [
      { "step": 1, "action": "insert", "target": "carrier", "note": "from below" },
      { "step": 2, "action": "assemble", "target": "housing", "note": "drop over the carrier last" }
    ]
  },
  "scope": {
    "inEvidence": ["geometry", "assembly", "motion"],
    "notPromised": ["torque", "efficiency", "life"],
    "profiles": [{ "process": "fdm", "profile": "fdm-pla-0.4", "source": "builtin" }]
  },
  "decisions": []
}
```

这张表本身不证明轴环放得下（55 >= 10 太松）；它的作用是**强迫写出真实 stack-up**——把 55 换成“轴承 8 + 齿轮 10 + 轴环 10 + 壳体 …”的实际和，冲突会立即出现。

## 边界

- 不产生几何/版本/run；不替代 `brief`、`assembly.json` 或 `cad_deliver.plan`。
- 不自动生成：模型写，用户批，工具校验；不做 WBS/work item/parallelGroups。
- 不替代检查：agreement 里的一个灰色断言不会成为证据；它只是让决定提前。
