# P0 返回体积审计（2026-11-30）

> **状态：** C1 完成（只读审计，不改任何行为）。后续 C2–C5 见
> [`docs/dev/TODO.md`](TODO.md) §2.1；方向见
> [`docs/DECISION-LOG.md`](../DECISION-LOG.md) 2026-11-30「上下文治理立项」。
>
> **这不是 token 计量。** 它只数字符和图片个数，不给图片、reasoning、系统提示词、
> 工具目录计价。它回答的是插件自己能回答的那个问题：**真实会话里，哪些工具返回在
> 被模型每一步重读**。

## 1. 方法

脚本：`dsh-cad-harness/scripts/audit-return-volume.mjs`（只读会话日志，不改行为）。

- 读 `$DSH_HOME/sessions/**/session.v4.jsonl.zstd`；`zstd -dc` 解压。
- `step/start` 是唯一的全局时钟：事件上的 `step` 字段按 turn 重置，不能直接当全局步号。
- 每条工具返回记 `字符数`、`图片数`；`weighted = chars × 剩余步数`。一个在第 10 步进入、
  共 180 步的 49k 字符报告，不是"49k token"，而是会被后面 170 步各重读一次。
- 面/op 从 `docs/TOOL-SURFACE-V1.json`（revision 4，9 surface / 48 op）取；旧工具名
  （`generate_part` 等）映射到同一 op，便于跨代比较。
- `bash` / `read` / `skill` 不归插件，单独列在 Non-CAD 表里。

选样：5 个 CAD 调用最多的 ToyMarker 会话（按 `cad_` 工具调用数排序；不是按文件大小选的，
按大小会选到大量 `bash`/`web_fetch` 的编程会话）。

| 会话 | 项目 | 步数 | 工具返回 | 文本字符 | 图片 |
|---|---|---:|---:|---:|---:|
| `session-1eb583e4` | 缝纫机旋梭机构设计 | 376 | 511 | 1,236,855 | 8 |
| `session-f954cb61` | 自行车三级变速器（CadQuery） | 303 | 473 | 1,071,064 | 8 |
| `session-369a8f0b` | 冰雪城堡八线手摇绕线器 | 351 | 453 | 952,491 | 19 |
| `session-dfaef19c` | 旋梭机构（CadQuery） | 218 | 288 | 483,641 | 7 |
| `session-f1bf685f` | 自行车三级变速器 | 221 | 250 | 684,875 | 5 |
| **合计** | | **1,469** | **1,975** | **4,428,926** | **47** |

## 2. 结果（按重读加权排序）

| op | 调用 | 总字符 | p50 | p90 | max | 加权占比 |
|---|---:|---:|---:|---:|---:|---:|
| `cad_assembly.validate` | 81 | 822,405 | 5,159 | 34,445 | 41,369 | **15.6%** |
| `cad_simulate.motion` | 114 | 517,701 | 3,802 | 7,912 | 15,591 | **7.2%** |
| `cad_deliver.audit` | 58 | 682,476 | 11,746 | 21,110 | 23,169 | **7.0%** |
| `cad_part.generate` | 465 | 250,480 | 483 | 929 | 1,216 | 5.8% |
| `cad_deliver.plan` | 8 | 169,465 | 5,159 | 38,833 | 49,930 | 3.6% |
| `cad_assembly.check` | 61 | 120,914 | 914 | 3,799 | 8,516 | 2.5% |
| `cad_assembly.write` | 48 | 86,577 | 953 | 3,869 | 12,538 | 1.9% |
| `cad_inspect.measure` | 24 | 35,029 | 590 | 883 | 17,137 | 1.2% |
| `cad_check.parts` | 20 | 55,386 | 1,396 | 6,342 | 7,706 | 1.1% |
| `cad_python.run` | 42 | 56,668 | 626 | 1,654 | 16,850 | 1.0% |
| `cad_check.printability` | 33 | 59,414 | 1,864 | 1,934 | 3,700 | 0.6% |
| `cad_check.cnc` | 33 | 45,941 | 1,354 | 1,492 | 1,572 | 0.5% |

非 CAD 工具（不归插件，单独列出）：

| 工具 | 调用 | 总字符 | p50 | p90 | max | 加权占比 |
|---|---:|---:|---:|---:|---:|---:|
| `bash` | 678 | 1,047,917 | 318 | 4,666 | 49,931 | 37.3% |
| `skill` | 23 | 206,042 | 5,159 | 22,476 | 22,575 | 8.3% |
| `read` | 3 | 8,821 | 2,653 | 2,653 | 4,120 | 0.3% |

## 3. 结论

1. **最大的一块不是 `cad_deliver`，是 `cad_assembly.validate`（15.6%）。**
   81 次调用、平均 10,153 字符、p90 34,445。它按"每一对零件"返回精确干涉/最小间隙；
   20–40 件的装配就是几百对。这是 P2 的第一目标：默认只回"总体判定 + 最差 N 对 +
   总对数 + 完整报告的指针"，不能再把每一对都塞进默认返回。
2. **第二是 `cad_simulate.motion`（7.2%）**，平均 4,541、p90 7,912。motion 报告里的
   逐帧/逐事件表应默认折叠，只留判定、关键帧指针和指标；一次 15,591 字符的 motion
   报告在第 10 步进入，就会被后面每一步重读。
3. **第三是 `cad_deliver.audit`（7.0%）**，平均 11,767 字符。交付门的工作把它变成了
   一个大返回；默认应回"verdict + gaps + 指针"，完整 findings 用 opt-in。
4. **`cad_part.generate` 5.8% 是"次数多、单次小"**（465 次，平均 539）。它不值得
   第一个动；把 validate/motion/audit 砍下来，收益更大且风险更低。
5. **`cad_deliver.plan` 次数少但单次极大**（8 次，平均 21,183，max 49,930）。一次
   plan 可以占掉一整步的上下文；它应该只回"计划摘要 + 阻塞项 + 指针"。
6. **`cad_assembly.check`（2.5%）** 平均 1,982，和 validate 同一类返回（逐对），
   顺手一起收；`cad_assembly.write`（1.9%）平均 1,804，也可以只回 revision + 变更摘要。
7. **`bash` 37.3% 是最大的单项，但不归插件。** 它多半是模型自己 `cat` 大文件；这正好
   说明 `cad_inspect versions`（C2）有必要：给一个便宜的项目索引，替代"自己去读 manifest"。
8. **`skill` 8.3%**：23 次调用、平均 8,958 字符；skill 文档本身是上下文来源，但它不是
   工具返回，P2 不动它，留给文档/加载策略。
9. **旧 10-20 的百分比不能再用。** 当前 5 个会话里，schema 固定成本已经被 Q1 削过，
   reasoning/图片的占比需要另测；插件能控的部分，排序已经和旧报告的直觉不同。

## 4. P2 候选顺序（建议）

| 批次 | op | 默认返回 | 大块 opt-in |
|---|---|---|---|
| 1 | `cad_assembly.validate` | 总体判定 + 最差 N 对 + 总对数 | 全 pair 表 |
| 1 | `cad_simulate.motion` | 判定 + 指标 + 关键帧指针 | 逐帧/逐事件表 |
| 1 | `cad_deliver.audit` | verdict + gaps + 指针 | 完整 findings |
| 1 | `cad_deliver.plan` | 计划摘要 + 阻塞项 + 指针 | 完整 158 行计划 |
| 1 | `cad_assembly.check` | 判定 + 违规清单（限条数） | 全量 pair |
| 2 | `cad_inspect.measure` | 数字 + 位置 + 指针 | 逐点/逐面表 |
| 2 | `cad_python.run` | 退出码 + 末 N 行 + 产物指针 | 全量 stdout |
| 2 | `cad_check.*` | 已有 judge 模式的保持；补默认裁剪 | 逐点场 |
| 3 | `cad_part.generate` | 版本 id + bbox/体积/壁厚 + 指针 | 完整 version JSON |

> 判据沿用 Q1/Q2 的"9 facade / 48 op"事实：裁剪只改 `surface.ts` 路由层 + 一张
> `trim.json`，不碰 54 个 legacy 工具和 ~90 个 accept。P2 的验收是
> `accept-return-shape`：每个 op 的默认返回不含大表/图（布尔断言，不是字数门槛）。

### 4.1 第一批的具体裁法

- **`cad_assembly.validate`**：默认只回 `judgement` / `judgedBy` / 零件水密摘要 /
  `summary`（对数、违规对数、最差间隙、最大干涉）+ 最差 N 对 + `runId`；完整 `pairs`
  用 `includePairs: true` 或 `cad_inspect run <runId>` 取。`pairs` 是它 15.6% 的主要来源。
- **`cad_simulate.motion`**：默认只回判定 + `metrics` + 关键帧指针 + `runId`；逐帧/逐事件
  表用 `frames: true`。当前 p90 7,912，主要是逐帧表。
- **`cad_deliver.audit`**：默认只回 verdict + `gaps`（每条一行）+ 计数 + 报告指针；
  完整 findings 用 `detail: "full"`。当前平均 11,767 字符，大部分是逐条 finding。
- **`cad_deliver.plan`**：默认只回计划摘要（件数/工序数/阻塞项）+ 指针；完整 158 行
  计划用 `detail: "full"`。它只有 8 次调用，但 max 49,930，一次就能占掉一步。
- **`cad_assembly.check`**：默认只回判定 + 违规清单（限条数）+ 总对数 + `runId`；
  全量 pair 用 `pairs: true`。它比 validate 小（2.5%），但同一类返回，顺手一起收。

## 5. 复现

```bash
cd dsh-cad-harness
node scripts/audit-return-volume.mjs \
  --session ~/.dsh/sessions/--home-songsenand-Project-ToyMarker--/session-1eb583e4-a14b-4c2a-8e3e-dc0670490f0a \
  --session ~/.dsh/sessions/--home-songsenand-Project-ToyMarker--/session-f954cb61-343d-45e3-a58e-ff3289c92991 \
  --session ~/.dsh/sessions/--home-songsenand-Project-ToyMarker--/session-dfaef19c-0cde-4893-ad7b-59d33e4e7340 \
  --session ~/.dsh/sessions/--home-songsenand-Project-ToyMarker--/session-f1bf685f-f986-4933-9f8d-6598575359eb \
  --session ~/.dsh/sessions/--home-songsenand-Project-ToyMarker--/session-369a8f0b-f94d-4e89-b8bf-82daf58a3473 \
  --top 20
```

JSON（机读，含每个 op 出现在哪些会话）：

```bash
node scripts/audit-return-volume.mjs --session <dir> --json
```

## 6. 已知边界

- 字符不是 token；图片只计数不折价。
- 加权按剩余步数；`step/start` 是全局时钟，但跨 turn 的 `step` 字段不可直接用。
- 只选 5 个 CAD 会话，不是全部语料；结论是"当前样本里谁最大"，不是"永远谁最大"。
- 没有覆盖 `cad_check.appearance` 的多数场景（只有 3 次调用）；它的单次 11,674 字符
  值得在 C3 时单独看，但样本不足以排进第一批。
