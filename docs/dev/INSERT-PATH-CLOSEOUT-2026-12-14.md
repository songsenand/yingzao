# 装配路径分支收尾清单（2026-12-14）

> 面向接手：`feat/insert-path` 现在到哪、还差什么、怎么复跑。
> 设计细节看 [`INSERT-PATH-SPEC.md`](INSERT-PATH-SPEC.md)，决策理由看
> [`DECISION-LOG.md`](../DECISION-LOG.md)，12-11 的完整报告
> [`INSERT-PATH-REPORT-2026-12-11.md`](INSERT-PATH-REPORT-2026-12-11.md)
> 是当时的快照（其中的提交数、D5/D8、成组/子装配状态已过期）。

## 0. 一句话

契约与检查已收口（必选路径、成组、子装配递归、D4/D5/D8）；浏览器验收
**34/35 PASS + 1 SKIP**（SKIP 是需要 live pin 的 attention），i18n 与生成筛查
两条红灯已修。**未做**：43 件 benchmark、交付证据、合并 main。

## 1. 分支状态

- 分支：`feat/insert-path`，领先 `main`（`8b06a23`）且 0 落后（条数以
  `git rev-list --count main..HEAD` 为准），可快进。
- 工作区：干净；只有用户自己的未跟踪文件（`.tmp-sec2.png`、
  `docs/dev/FLUID-ROADMAP-2026-12-08.md`、`docs/dev/XLB-PLUGIN-ASSESSMENT.md`，
  以及并行会话可能产生的 `examples-next/`），不要随手提交。

## 2. 12-11 之后做完的

| 提交 | 内容 |
|---|---|
| `2126740` 起 | 装配路径改为必选：每件恰好一条 `insertions` 或人签 `insertionWaived`；`insertions: []`、一件多条、整单 `legacy` 都是结构错误 |
| `4dbcc30` | `no-solid` 用网格验（watertight 实体不能装成豁免）；`plan_paths` 支持 pose 件 |
| `f92953d` | `attachedTo` 成组：成员随 host 进出、合并刚体扫、覆盖计 `grouped` |
| `b45a493` | D8：`views: []` 就是“不附图”，不再覆盖成 top+iso |
| `ebec477` | D5：`snapFit.by` 必填、审计回显 `measured/cap`，`assumed` 与 `cap > 10×measured` 各一条 warn |
| `395fad3` | 子装配单元 v1：root 直接子 assembly 作为一条 `axis` 路径的刚体 |
| `9e83651` | 子装配内部路径递归：每一层都是局部装配，内外都检查 |
| `1b832c3` | D4：`blocked-until.order.removedBefore` 做 1-minimal |
| `205bc65` | 浏览器验收：LBM 选择器、剖切深度、测量历史（还剩 2 红） |
| `9f01a0c` | 浏览器验收不再抢跑：夹具改走 `?t=` 深链；剖切时保留测量历史；修两处 `??` 优先级 |
| `9255114` | LBM 面板 10 条中文文案收进 i18n；引擎“能流/发散”改成 locale 无关常量 |
| `55d509b` | 生成筛查夹具声明 FDM 工艺（原来测的是“跳过”） |
| `e2c5a6d` | 视口浮层的 5 条颜色字面量改 token，`accept-tokens` 预算归零 |
| `02dff3c` | 43 件 `plan_paths` benchmark 脚本（138 候选 / 7.9s） |

## 3. 当前验收证据

- `node scripts/accept-ui.mjs`：**34/35 PASS**，1 SKIP（`attention` 需要
  `CAD_SANDBOX_ATTENTION=1` 的 live pin）。修复前 33/35 + 2 FAIL。
- `node scripts/accept-ui-i18n.mjs`：1/1 PASS；`accept-i18n` 18/18。
- `node scripts/accept-generate-screen.mjs --runtime <runtime>`：6/6 PASS。
- `accept-measure-families`、`accept-section-free`、`npm run build` 全绿。
- `npm run accept:preview`：77 个脚本全绿，跑到最后的 `accept:clean-room` OK
  （2026-12-14；中途 `accept-tokens` 的 5 条颜色字面量已随 `e2c5a6d` 清零）。
- 43 件 benchmark（2026-12-14，`node scripts/bench-plan-paths.mjs`）：
  43 件 / 138 个候选 / **7.9s**（57 ms/候选）/ free 5、blocked 114、
  unobserved 19；travel 30mm，只读搜索、契约未写回。

## 4. 还没做

1. **43 件回填**：`examples/ice-castle-winder` 有 43 个 part、**0 条路径**；
   基准已跑（见 §3），但强制策略下 `check` 仍会报 43 missing。要让它变成
   “可检查”的样本，得把 138 个候选里选中的写回契约（或逐件人签豁免）。
2. **交付证据**：`windup-frog` 的审计仍是 `excluded`（visual-review-missing /
   no-claims / versions-uncited）；`ice-castle-winder` 最新打印性 r084 是红的。
   这是内容工作，不是契约代码。
3. **合并 main**：用户控制；前置是上面 1/2 至少有结论 + 全量验收绿。
4. **可选结构能力**：显式 `assemblyStage` 顺序、跨层 `poses`、单元内部
   `attachedTo`。目前“层级本身就是阶段”，v1 没做。
5. **语料回填**：28 份 manifest / 508 个 part 仍 0 条声明；用户已明确“不管他”。
6. **风扇叶片 D 孔/电机轴**：不在本仓库（无该语料），不是这里的待办。

## 5. 复跑命令

```bash
cd dsh-cad-harness

# 浏览器全量（会先重建 sandbox bundle）
node scripts/accept-ui.mjs

# 本次修过的单场景
node scripts/accept-ui.mjs measure-families section-free views big-mesh

# 文案与生成筛查
node scripts/accept-ui-i18n.mjs
node scripts/accept-generate-screen.mjs --runtime /home/songsenand/Project/ToyMarker/.tmp-measure-runtime

# CI 入口
npm run accept:preview
npm run build
```
