[English](../en/llm/README.md) | 中文

# LLM 文档

这是给 **Agent** 看的参考层。用户文档在 `docs/user/`，不要混。

## 调用面（2026-11-16 起）

生产会话只暴露 **9 个 surface / 61 个 op**。调用格式是 `cad_<surface>({ action: "<op>", args: { … } })`；本文档统一用这个写法。旧工具名（如 `generate_part`、`check_assembly`）只是内部 op 名，直接调用会报 `unknown tool`。

| surface | actions |
|---|---|
| `cad_session` | `info` · `init` · `bind` · `review` · `kernel` · `agreement` |
| `cad_part` | `create` · `rename` · `generate` · `import` · `merge` · `role` · `appearance` · `retire` · `revert` · `library` |
| `cad_assembly` | `write` · `validate` · `check` · `datums` · `suggest` · `plan_paths` |
| `cad_check` | `printability` · `sheet2d` · `turning` · `cnc` · `edm` · `parts` · `appearance` · `sweep` · `retention` |
| `cad_simulate` | `physics` · `motion` · `fluid` · `lbm` · `lbm-fluid` · `stress` · `hotspots` |
| `cad_inspect` | `measure` · `features` · `attention` · `analyze` · `versions` |
| `cad_see` | `render` · `section` · `slice` · `assembly` · `review` · `reference` |
| `cad_python` | `run` · `runtime` |
| `cad_deliver` | `plan` · `preflight` · `audit` · `affected` · `retire` · `purchase` · `present` · `defer` · `invite` · `evidence` |

`catalog` / `help` 是每个 surface 自带的两个只读 action：`catalog` 列 op，`help` 给旧参数。`cad_session({ action: "help" })` 不带 `op` 会返回全部 9 个 surface 的紧凑索引（必需字段、可运行 example、process catalog id、shipped profile id 与常见陷阱）；先查它，再查单个 `help`，不要读插件源码来学调用形状。

会话权限由 DSH 的 `仅可查看` / `工作区内修改` / `完全权限` 预设控制：`仅可查看` 下会写项目语料的 action（生成、装配写入、检查/仿真、交付、评审记录等）会以 `[sandbox: read-only]` 被拒绝；纯读 action 和 `cad_session bind`、`cad_deliver invite`、`cad_see reference`/`render`/`assembly` 仍可用。`工作区内修改` 还要求项目位于会话工作区内。`cad_python` 在 `仅可查看` 下被拒，在 `工作区内修改` 下仍以用户权限运行。权限错误不是工具坏了：先请用户切换会话权限，再重试。

2026-11-25 新增的 6 个 action：`cad_session kernel`（切换项目作者内核）、`cad_assembly suggest`（接口建议）、`cad_check sweep`（运动前扫掠筛查）、`cad_simulate hotspots`（重力方向热点）、`cad_deliver affected`（改版后该重跑哪些检查）/ `retire`（退役 run）。参数与返回形状见 `TOOL-CONTRACTS.md`；长解释：`kernel` 见 `cadquery.md`，`suggest` / `sweep` 见 `assembly.md`，`hotspots` 见 `engines.md`，`affected` / `retire` 见 `delivery.md`。

2026-12-01 新增 `cad_inspect versions`：只读项目索引，每件一行（件名 → 最新版本 / 版本数 / 状态），**不含判定、不落盘**。它用于冷启动定位，不替代 `cad_deliver audit`。

2026-12-15 新增 `cad_session agreement`（设计约定）：项目级 `<project>/agreement.json`，四张表（空间预算 / 装配顺序 / 范围验收 / 决策）、可求值的 `space.checks` 和第二个生成件类型前的门。它**不是** `cad_deliver.plan`（交付检查清单）。见 `agreement.md`。

2026-12-16 新增 `cad_deliver evidence`：只读重算证据闭包，返回义务、选中 witness、状态与未闭合原因；不跑检查、不写文件。见 `delivery.md`。

2026-12-24/25/28 本地聚焦截面：`cad_see section` 用 1–3 个零件 + 轴，再给 `center/low/high` 锚点让查看器算站位，或直接给 `stationMm` 切已知平面（例如接缝 x=146），返回带切面定位图、轴尺、图例和 3×3 格的一页；对同调用传 `cell: "A1".."C3"` 把该格放大 3× 成 ROI 页。自动截面未命中时用 `cad_see slice`（轴 + `layer` 1..9）查固定 10%–90% 层，也可带 `cell`；`slice` 仍不接受坐标。没有每会话 4 张唯一图上限，也没有 `feature:*` 特征锚点（尚未验证）。

## 阅读顺序

1. **`skills/cad-toolbox`** —— 先读路由：哪个问题找哪个工具、三组输出各允许说什么。
2. **`docs/llm/`（本目录）** —— 需要深度时读：引擎边界、陷阱、交付纪律、坐标/清单约定。
3. **`dsh-cad-harness/docs/TOOL-CONTRACTS.md`** —— 每个内部 op 的参数与字段权威（生成物，不手改；调用名以上表为准；surface-only `present` / `defer` / `invite` / `evidence` 见 `delivery.md`）。
4. **`HARNESS.md` / `DESIGN.md`** —— 只在问“为什么这样设计”时读。

## 本目录

| 文件 | 内容 | 状态 |
|---|---|---|
| `engines.md` | 运动/物理/流体/LBM/应力的模型边界，以及它们不能回答什么 | 已有 |
| `cadquery.md` | CadQuery 作者契约、`result`/`show_object`、datum 顺序与错误码 | 已有 |
| `assembly.md` | 装配清单形状、七个 operator、pose、阈值、导入件/stock | 已有 |
| `manufacturing.md` | 可打印性清单、工艺档案、信任阶梯、校准、封闭腔/刀具可达 | 已有 |
| `processes.md` | 工艺目录：`allowed` 决策空间 vs `support` 评估器；planned/partial 的分级与 handoff | 已有 |
| `modeling.md` | 导入格式/单位、merge/genus、OpenSCAD 度数/radian、twist、参考图 | 已有 |
| `library.md` | 99 个标准件目录、fit/visual、BOSL2/弹簧 seed 的区分、`cad_part` (`library`) 的 list/get/import 调用 | 已有 |
| `purchasing.md` | 外购件参考菜单与项目采购许可：不是库存，历史不是本项目许可；交付门与未来库存插件的边界 | 已有 |
| `delivery.md` | 交付纪律全文：claim、证据、覆盖、代表件 | 已有 |
| `conventions.md` | mm/z-up、datum、manifest、judge/scan/both、run | 已有 |
| `traps.md` | 长解释型陷阱（rack pitch、pivot、lattice units…） | 已有 |
| `verify.md` | V1 证据验证：六行、状态、claims/新鲜度、policy、退出码 | 已有 |
| `agreement.md` | 设计约定：四张表、可求值检查、修订与门；与 `cad_deliver.plan` 的区分 | 已有 |

## 已删除

珍珠执行层（`cad_deliver.pearl`、模板/契约/repair）已于 2026-12-02 删除；
历史见 [`docs/archive/PEARL-LLM-2026.md`](../archive/PEARL-LLM-2026.md)。

## 写作规则

- **祈使句**：写“做什么 / 不做什么 / 检查什么”，不写“这个工具的历史”。
- **每一行改变一个决策**。只解释“为什么”的，放 `DESIGN.md` / `DECISION-LOG.md`。
- **不写安装、营销、教程**；那是 `docs/user/` 和根 `README.md`。
- **不复制字段表**；字段在 `TOOL-CONTRACTS.md`，这里只写“字段意味着什么、什么时候不能信”。
- **长解释放这里，短规则留 skill**。skill 的每条规则应能指到本目录的一节。

## 权威顺序

| 事实 | 权威 |
|---|---|
| 调用名 / action | 本文档上表 + `skills/cad-toolbox` |
| 参数、字段、返回形状 | `dsh-cad-harness/docs/TOOL-CONTRACTS.md`（生成物，按内部 op 名索引） |
| 哪个工具、什么时候用 | `skills/cad-toolbox` |
| 字段的语义与陷阱 | 本目录 + 工具描述 |
| 当前设计/架构 | `DESIGN.md` |
| 历史取舍 | `docs/DECISION-LOG.md`（append-only） |

一个事实只在一个地方定义；其他位置给链接，不复制。
