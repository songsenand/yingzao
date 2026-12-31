[English](../en/llm/purchasing.md) | 中文

# 外购件：参考菜单与采购许可

> 长解释参考；短规则在 `skills/cad-toolbox/SKILL.md`。

**核心不存库存。** 它保存用户级「以前批准过哪些外购件」的参考菜单和项目级「本项目允许哪些外购件」的许可。标准件目录有模型，不代表用户买得到、已有或批准。

## 两个不同的东西

| 名字 | 是什么 | 在哪里 | 能决定什么 |
|---|---|---|---|
| **参考菜单** | 以前经用户批准的外购件记录，用于预填和排序 | `$DSH_HOME/cad/reference/purchased-parts.json`（用户级） | 只提供 preference；**不**授予本项目许可 |
| **采购许可** | 本项目对具体外购件的用户决定 | `<project>/cad-data/purchase-approvals.json`（项目级） | 决定本项目外购件能否进入最终交付 |
| **库存** | 现有多少、是否可采购、交期 | 未来独立库存插件 | 核心不拥有；不是参考菜单 |

`stockRef` 只是自由文本，不是许可身份；库内件的身份是 `libraryRef`（`specId` + `catalogVersion`），导入件用源文件 SHA-256，项目内生成/仅有 BOM 的件用项目局部身份。不要用显示名代替身份。

## 调用

```text
cad_deliver({ action: "purchase", args: { op: "menu" | "pending" | "approve" | "reject", ... } })
```

- `menu`：读用户级参考菜单；`query` / `group` / `tag` / `limit` 只用于过滤和排序。
- `pending`：列本项目所有 purchased 节点及状态（approved / pending / rejected）、节点 id、ref 和 `previouslyApproved`。
- `approve` / `reject`：用 `pending` 返回的精确 `refs[]` 记录本次用户决定；可批量。
- 判定沿用清单语义：`role: "purchased"`，或 `source: "stock"` 且未显式声明 role；`reference` 不计入，打印/生成件不计入。BOM-only 的购买件也需要许可。
- 许可按实际外购件身份，不按“同族/差不多”；新规格、新几何版本不自动沿用。数量不是 v1 的审批范围。

只有用户作出许可决定。v1 允许 Agent 在用户**明确确认后**调用 `approve` 代记；平台不验证用户手势，`recordedBy` 记录调用会话。Agent 不得自行批准，不得把 `assumed`、历史或库存状态当作许可。每个项目仍需自己的确认，第二次用同一件也不会免批。

## 交付门

- 许可属于政策门，不是几何证据：不进 `check_assembly`，不进 Evidence Core 的几何义务/见证，许可变化不让几何 run/契约变 stale。
- 设计、检查、渲染、仿真、装配写入都可以在许可 pending 时继续；单个打印件的几何导出也不受其他外购件 pending 影响（整机/项目交付仍受影响）。
- 交付审计对未批准或已拒绝的 purchased 节点产生 `blocked`（`purchase-unapproved` / `purchase-rejected`），并要求补许可或换件；项目许可文件不可读时按 `purchase-approvals-unreadable` 阻断，不能当作已批准。
- 没有外购件时此门 no-op。
- BOM CSV 的 `采购许可` 列显示状态；它不是库存数量，也不是“合格证”。

## 参考菜单怎么长出来

- 只有用户批准才追加；标准件导入、模型使用、BOM 出现都不自动加入。
- 菜单条目保存稳定引用、名称、可选分组/标签和首次/最近批准时间；不保存库存、数量、交期或价格。
- 删除或损坏菜单只会丢失预填，不阻塞设计，也不影响项目许可；损坏的菜单不会被静默覆盖。
- 项目许可读取成功是交付判定的依据；菜单写失败只影响预填，不反向丢掉项目许可。

## 将来接入库存插件

库存插件拥有库存事实和自己的存储，核心只接受可选的只读来源。它不能批准、不能绕过许可、不能自动替换；插件缺席或失败时状态未知，不得阻断设计。参考菜单由核心拥有，不要让库存插件再维护第二份历史菜单。本轮没有实现该接口。

## 不做什么

库存数量/预占、采购下单、供应商/价格/交期、自动选“差不多”的替代件、自动批准或永久白名单、ERP/PLM 同步、团队共享、内建数据库、参考菜单管理 UI。详见 [`docs/dev/PURCHASE-REFERENCE-PLAN.md`](../dev/PURCHASE-REFERENCE-PLAN.md)。
