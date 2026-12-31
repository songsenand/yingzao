[中文](../../llm/purchasing.md) | English

# Purchased parts: reference menu and purchase approval

> Long-form reference; the short rule is in `skills/cad-toolbox/SKILL.md`.

**The core stores no inventory.** It stores a user-level reference menu of purchased parts approved before, and project-level permission for the purchased parts in this project. A standard-parts catalogue entry means geometry exists; it does not mean the part is purchasable, on hand, or approved.

## Two different records

| Name | What it is | Where | What it decides |
|---|---|---|---|
| **Reference menu** | Previously user-approved purchased parts, used for prefill and ordering | `$DSH_HOME/cad/reference/purchased-parts.json` (user level) | Preference only; **not** permission for this project |
| **Purchase approval** | The user's decision for specific purchased parts in this project | `<project>/cad-data/purchase-approvals.json` (project level) | Whether purchased parts may enter final delivery |
| **Inventory** | How many exist, availability, lead time | A future inventory plugin | Not owned by the core; not the reference menu |

`stockRef` is free text and is not an approval identity. Catalogue parts use `libraryRef` (`specId` + `catalogVersion`); imported parts use the source file SHA-256; generated or BOM-only parts use a project-local identity. Never use the display name as identity.

## Call

```text
cad_deliver({ action: "purchase", args: { op: "menu" | "pending" | "approve" | "reject", ... } })
```

- `menu`: read the user-level reference menu; `query` / `group` / `tag` / `limit` filter and order it.
- `pending`: list every purchased BOM node in this project with status (approved / pending / rejected), node ids, ref and `previouslyApproved`.
- `approve` / `reject`: record this project's decision using the exact `refs[]` returned by `pending`; batch is allowed.
- Purchase scope follows the manifest: `role: "purchased"`, or `source: "stock"` without an explicit role; `reference` is excluded, as are generated/printed parts. BOM-only purchased nodes also need approval.
- Approval follows the actual purchased-item identity, not "same family / close enough"; a new spec or a new geometry version is not automatically approved. Quantity is not part of v1 approval.

The user makes the permission decision. In v1 an Agent may record it after the user **explicitly confirms**; the platform does not verify a gesture, and `recordedBy` records the calling session. The Agent must not self-approve or treat `assumed`, history or inventory as permission. Every project still needs its own confirmation; reusing a part in another project does not waive it.

## Delivery gate

- Approval is a policy gate, not geometry evidence: it does not enter `check_assembly` or the Evidence Core geometry obligations/witnesses, and changing it does not stale geometry runs or contracts.
- Design, checks, renders, simulations and assembly writes continue while approval is pending; a single printed-part geometry export is also not blocked by other pending purchases (whole-project delivery still is).
- The delivery audit blocks unapproved or rejected purchased nodes with `purchase-unapproved` / `purchase-rejected`, asking for approval or replacement. An unreadable project approval file is `purchase-approvals-unreadable`; it must never be treated as approved.
- No purchased parts means no-op.
- The `采购许可` (purchase approval) column in BOM CSV shows the status; it is not inventory quantity and not a certificate.

## How the reference menu grows

- Only user approval appends an entry; catalogue imports, model use and BOM appearance do not add one.
- An entry stores a stable reference, name, optional group/tags and first/last approval time; it stores no inventory, quantity, lead time or price.
- Deleting or corrupting the menu only loses prefill; it does not block design or affect project approvals. A corrupt menu is not silently overwritten.
- A readable project approval file is the delivery authority; a menu write failure only affects prefill and never removes the approval.

## Future inventory plugin

The inventory plugin owns inventory facts and its own store; the core accepts only optional read-only sources. It cannot approve, bypass approval or auto-substitute. When it is absent or fails, status is unknown and must not block design. The reference menu belongs to the core; do not let the inventory plugin maintain a second history. This round does not implement that interface.

## Not in scope

Inventory quantity/reservations, purchase orders, suppliers/prices/lead times, automatic "close enough" substitution, automatic approval or permanent allow-lists, ERP/PLM sync, team sharing, a built-in database, or a reference-menu management UI. See [`docs/dev/PURCHASE-REFERENCE-PLAN.md`](../../dev/PURCHASE-REFERENCE-PLAN.md).
