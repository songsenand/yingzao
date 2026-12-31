# 前向兼容契约（0.2.1-preview.1 起）

> **一句话：0.2.1-preview.1 之后，工具面与数据格式只增不删；旧项目能开，新项目旧插件不猜。**
>
> 本文是**承诺**，不是愿望清单。每一条都对应一个可复跑的检查（`npm run accept:compat`），
> 不能靠“看起来没坏”。版本线见 [DECISION-LOG 2026-12-02](../DECISION-LOG.md)。

## 1. 适用范围

- **基线版本**：`0.2.1-preview.1`（2026-12-02 冻结）。
- **覆盖**：模型可见的 9 个 surface / 61 个 action（基线冻结时 49 个；之后只增不删）、工具参数、项目数据文件 schema、
  随包 CLI 与环境变量、退出码。
- **不覆盖**：内部模块路径与私有函数、JSON 字段顺序、浮点末位、面板像素布局、
  示例语料内容、run/report 的自由文本。这些可以随时改。

## 2. 四条承诺

### 2.1 工具面：surface / action 只增不删

- 新增 surface/action 永远允许；删除或改名 = **breaking**。
- 要删/改名，必须：
  1. 先在工具 description 与 `docs/llm/` 标 `DEPRECATED`（写清替代调用）；
  2. 至少跨 **1 个 minor** 继续可用（0.2.x 标弃用 → 最早 0.3.0 删）；
  3. 在 DECISION-LOG 与 release notes 写明；`accept-compat` 的快照随之更新。
- 已弃用不等于已删除：调用仍返回结果，只是带弃用提示。

### 2.2 工具参数：只加可选参数

- 允许：新增**可选**参数；新增枚举值；放宽校验。
- 禁止：删除参数、改名、改类型、把可选参数改成必填、改默认值的语义。
- 检查：`docs/dev/compat/tool-contracts-0.2.1-preview.1.json` 冻结每个工具的
  `{surface, action, params: name→type}`；`accept-compat` 要求冻结集是实时集的子集。
  冻结文件**只能在发版时**由维护者重新生成，且一次重新生成就是一次兼容性决策。

### 2.3 项目数据：读旧、拒新

- `cad-data/project.json`、`assembly/assembly.json`、`claims.json`、
  `evidence-policy.json` 的 `schemaVersion`：
  - 缺省 / 更旧 → 可读（legacy），必要时给 warn；
  - 等于当前（1）→ pass；
  - **更新 → 拒绝**，提示升级插件；不猜、不降级、不“先试试”。
- 没有自动迁移器；迁移步骤与备份要求见 [SCHEMA.md](SCHEMA.md)。
- 新增字段必须是**可选**的（例：`libraryRef`），旧项目读不到时按缺省处理。

### 2.4 CLI / 环境变量 / 退出码

- 命令名（`dsh-cad-setup` / `doctor` / `backend` / `verify` / `check-register` /
  `clean` / `provision` / `import-run` / `contract`）在 0.2.x 内不变；新增命令允许。
- 环境变量 `DSH_HOME`、`DSH_CAD_*` 的**含义**不变；新增变量允许；删除/改名 = breaking。
- 退出码：`doctor` 0=ok / 1=degraded / 2=fail；`verify` 的 0/1/2 语义不变。
- 只加新值/新字段，不改旧值的含义。

## 3. 弃用流程（可执行版）

```text
1. 工具 description + docs/llm 标 DEPRECATED，写明替代调用；
2. accept-compat 快照不动（它仍视为“存在”）；
3. 至少一个 minor 内保持可调用；
4. 到删除的 minor：DECISION-LOG 记录 + release notes “removed” + 重新冻结快照；
5. 删除后跑 accept-compat，确认只剩“新增”差异。
```

## 4. 怎么验

```bash
cd dsh-cad-harness
npm run accept:compat
```

它做四件事：

1. **快照只增**：冻结的 49 个工具、surface/action、参数名与类型，实时注册必须全部满足；
   新增工具/参数允许；删除/改名/改类型失败。带**负向自检**（fixture 里删工具、删参数、改类型
   必须被抓到），防止“检查通过是因为没检查”。
2. **0.1.2 golden 项目可开**：`scripts/fixtures/compat/0.1.2/` 是 0.1.2 形状的最小项目
   （`schemaVersion: 1` + 空 versions/parts）；`doctor` 的 `project-schema` / `assembly-schema`
   必须 pass，`projectStores` 能读出空清单。
3. **更新的 schema 被拒**：把 `schemaVersion` 改成 99，`doctor` 的
   `project-schema` / `assembly-schema` 必须 fail，且 detail 含 “newer than this plugin”。
4. **损坏文件大声失败**：截断的 `project.json` 必须 fail（`unreadable`），不能当空项目。

## 5. 已知的“基线之前”变更

- **珍珠执行层**（`cad_deliver.pearl` / 模板 / 契约 / repair）在 2026-12-02 删除，
  发生在基线之前；0.1.2 项目仍能打开（项目 schema 未变），但 0.1.2 时代的
  `pearl_run` 调用不再存在。这是**基线前的例外**，记录在 DECISION-LOG；
  基线之后不得再发生同类删除，除非走 §3 的弃用流程。
- 0.1.2 的 tool catalog 是 44 个工具（无 `cad_deliver.pearl` 之外的 0.2 增量）；
  本契约不要求 0.2.1 恢复它，只要求 0.2.1 之后不再减。

## 6. 变更检查清单（发版前）

- [ ] `npm run accept:compat` 绿（含负向自检）；
- [ ] 新增 action/参数已写进 `TOOL-SURFACE-V1.json` 与 `TOOL-CONTRACTS.md`；
- [ ] 删除/改名有 DECISION-LOG + release notes + 弃用周期；
- [ ] 新增项目字段可选，旧项目能读；
- [ ] `doctor` 对未知 schemaVersion 仍 fail；
- [ ] 快照只在发版时重新冻结，且 diff 只含新增。
