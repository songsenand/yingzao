# 半拉子工程审计（2026-12-01）

> 由「检查 subagent 外包实现」会话引出的一次**横向排查**：既然外包只做到一半，
> 还有没有别的「烂尾楼」。
>
> 本文是**只读审计**，不改代码、不改 TODO 状态。所有数字都附复现命令（§6）。
> 状态口径与排序仍以 [TODO.md](TODO.md) 为准；本文只回答「哪里停在半路」。

---

## 0. 口径

本文说的「烂尾」是四类，**不含**「TODO 里标 `planned`、还没开工」——那是 backlog：

| 类 | 定义 | 为什么危险 |
|---|---|---|
| **A. 未接线** | 代码/资产已经存在，但没有生产入口（工具/路由/UI） | 看起来有，实际用不上 |
| **B. 停在半路** | 一个功能只做了显式的一部分，另一半没有 owner | 反复讨论、反复返工 |
| **C. 门禁失效** | 验收脚本长期红，或新工作不在跑的那条链上 | **新回归被旧红淹没** |
| **D. 状态漂移** | TODO/文档说「没做」，代码已做；或反过来 | 计划失真，重复劳动 |

**先说好消息**：本次没有发现「死代码」。`src/` 的 192 个模块从 7 个生产入口
（host、4 个 CLI、client）做可达性分析，只有 `pearls/` 下 3 个模块不在生产图里：
`prompt.ts`（被 `scripts/pearl-prompt.mjs` 用）、`repair-loop.ts` 与
`repair-history.ts`（只被 `accept-repair-loop.mjs` 用）。`src/` 里也没有
`TODO` / `FIXME` / `throw new Error('not implemented')` 之类的占位实现。
所以问题不在「没人写」，在「写完了没人验、没人收」。

---

## 1. 一句话结论

**最危险的不是 A/B 类半成品，而是 C 类：门禁曾长期红、CI 跑的是更窄的链。**
它让「已签收」的 C2/C3 实际上没有自动保护，也让本轮 C3 引入的一个真实回归
在「反正一直红」的列表里躺了 14 分钟，最后是人工审计而不是门禁发现的。
（`52b99c1` 已把 boundary 修绿；第 2 条——CI 覆盖——仍未解决。）

---

## 2. A/B 类：有代码或设计，停在半路

### 2.1 珍珠执行层——决策说「V1 绿后再删」，至今没删也没登记

| 项 | 事实 |
|---|---|
| 体量 | `src/host/pearls/` **21 个文件 / 2,495 行**，另有模板、schema、文档约 1,690 行 |
| 决策 | [DECISION-LOG 2026-11-06](../DECISION-LOG.md#L5539)：「执行器/契约/模板/repair 先降级、**V1 绿后再删**」 |
| 现状 | V1（`verify`）早已可用；但 `runTemplateRepairLoop` 仍**只被 `scripts/accept-repair-loop.mjs` 调用**，宿主/`preflight`/`pearl_run` 都不调用 |
| 现状 | `writeNecklaceContract` 仍只在 CLI / 验收里写；宿主从不写、从不查 stale |
| 现状 | 模型面还剩一个 `cad_deliver.pearl`（工具描述自称 DEPRECATED），`src/client/**` 对 pearl 的引用 **0**，`skills/**` 引用 **0**（**已于 2026-12-02 删除**，见 DECISION-LOG） |
| 登记 | **TODO 没有对应行**；只有已归档的 `X6`「珍珠执行层 / 降级 / 不恢复」 |

**判断**：这是最典型的一座「烂尾楼」——不是没做完，是**做完又被降级，然后忘了拆**。
它不直接影响当前主流程，但它占着冻结工具面（`cad_deliver.pearl`）、让
`docs/llm/pearls.md` 对模型讲一套不可达的 repair 流程，并且每次工具面审计都要为它解释一次。

**处置（2026-12-02）**：已删除执行器 14 文件 / 1,284 行与 `cad_deliver.pearl`；
保留 7 个 observer 供 `verify`，重构登记为 TODO `P2-11`。

### 2.2 标准件目录——99 件随包发，但没有工具入口

| 项 | 事实 |
|---|---|
| 资产 | `library/`：99 specs / 14 families / 286 geometry 文件，约 22 MB，随包分发 |
| 缺口 | `cad_part` 仍是 create/generate/import/merge/role/appearance/retire，**没有 list/get/import-by-catalog** |
| 诚实度 | [library/README.md](../../dsh-cad-harness/library/README.md#L9) 和 [docs/llm/library.md](../llm/library.md) 都明确写「不要描述成可用 API」 |
| 登记 | TODO `L1.13`（partial，2–3d） |

**判断**：这是「**管得住的半拉子**」——资产在、缺口写清、文档不骗人。
风险不是误导，是**沉没成本**：22 MB 随包体积 + 一条长期 partial。

### 2.3 外观前置化 v2（AP1）——P0 落了，Q4/Q6 没做

| 项 | 事实 |
|---|---|
| 已有 | `budget.json` 的 `groups[].exposure` 声明 + `check_appearance` 声明/测量对账（只报不改判） |
| 缺 | Q4 `internal` 组路由与剔除量；Q6 修复路径（style 注入 + 同 PARAMS 重生成） |
| 历史 | v1 于 2026-11-02 因「判定后置 → 全量返工」暂停；v2 只重启了判定侧 |
| 登记 | TODO `AP1`「已开工（P0 已落，Q4–Q7 待签收）」 |

**判断**：**这是一座已经停过一次的楼**，现在只把地基重打了。Q6（修复路径）不做，
「外观不过 → 全量返工」的原始问题就没有闭环。它被登记了，但「已开工」这个状态
容易让人以为只差收尾。

### 2.4 装配可装入性（P2-10）——只判了静态不可达

已有：`cnc-access.ts` 六方向不可达面积（封闭腔/倒扣）；缺：**全序列插入检查**
（按装配顺序逐件检查插入路径）。登记为 partial。

### 2.5 动画导出（U18）——其实已完成 2/3，但 TODO 写 `planned`

| 子项 | 代码事实 |
|---|---|
| 0→100% 播放/暂停 | `src/client/playback.ts` 已有 `playing` / 关键帧暂停 / 拖动 seek |
| 导出 GIF/WebM | `src/client/anim-export.ts` + `gif-encoder.ts` 已实现并接到回放窗口（`downloadAnimation`） |
| 重开预览保持爆炸状态 | **没做**：`machineStageExplode` 只是 `useState`，panel 只持久化 `cad.bodyH` 与最近地址 |

**判断**：这是 D 类（状态漂移）——功能 2/3 已上线，TODO 却写 `planned`。
按 TODO 排期会把它当新功能重做。

### 2.6 结构化请求（U16）——有一半的零件，但没登记为 partial

已有：标注框（`annotations`）、截图 caption 带版本/相机/bbox、请求草稿输入框。
缺：草稿里的**区域 bbox + 实测 + 目标值**结构化字段，以及「一键发进会话」的请求对象。
TODO 写 `planned`，实际是 partial。

### 2.7 项目执行计划 / subagent 并行（G1–G3、C4–C5）——只有设计，没有代码

- `cad_session` 目前只有 bind/info/init/kernel/review，**没有 `plan`**；
- `cad_part` 没有 `brief`；
- 没有 delegate 工具（这是**刻意**的：插件只产出 brief + parallelGroups，不派 agent）。

这部分是「设计完成、入口已定、未开工」，属于正常 backlog；列在这里是为了和
「半成品」区分——**它不是烂尾，是下一期**。

---

## 3. C 类：门禁失效（本次最该处理的一类）

### 3.1 `npm run accept` 曾长期红：9 项失败，其中 1 项是 C3 引入的真实回归

> **2026-12-01 22:22 复核：已修绿。** `52b99c1` 补了 fixture 的 `reason` /
> `expectedRevision` / seal，runtime 用 symlink overlay 把 `tmp/worker` 落到可写目录，
> parity 断言改成「surface 不得丢 legacy key」（单向：允许 trim 新增字段）。
> 实跑 `accept-tool-boundary` **256 PASS / 0 FAIL**。下面保留原始记录，因为它说明了
> 风险是怎么发生的。

2026-12-01 22:15 实跑：

| # | 失败 | 性质 |
|---|---|---|
| 1–3 | `write_assembly` fixture 缺 `reason`（3 条） | 测试滞后于 HEAD 的契约 |
| 4–5 | `check_assembly` / `check_appearance` 找不到 manifest | 上面 fixture 没写成的级联 |
| 6–8 | `merge_parts` / `validate_assembly` / `simulate_fluid` 写 `~/.dsh` 遇 `EROFS` | 环境（只读 home） |
| **9** | **`cad_deliver.plan`：facade 与 legacy 键不同** | **C3 的 trim 造成，真实回归** |

第 9 条的原因很直接：`accept-tool-boundary` 当时断言「surface 返回与 legacy 同形状」，
而 C3 给 `deliver.plan` 加了默认裁剪
（[surface-trim.ts:509](../../dsh-cad-harness/src/host/surface-trim.ts#L509)），
surface 多出 `rowCounts` / `rowGroups` / `rowsOmitted`。**这是设计变更，不是 bug**——
但测试假设没跟着改，于是它变成了「第 9 个红」。

**真正的危险**：前 8 个红是环境/历史问题，第 9 个是真回归；两者混在一个
「反正一直红」的列表里，**没有人会去看第 9 个**。它从 C3 落地（22:08）躺到修复
（22:22），**不是被门禁发现的，是这次审计去跑那条链才发现的**。这正是烂尾楼最典型的
伤害方式：一个永远红的门禁，等于没有门禁。

### 3.2 CI 和发布门跑的是更窄的链，C2/C3 的验收不在里面

- CI（[.github/workflows/preview.yml](../../.github/workflows/preview.yml#L161)）跑 `npm run accept:preview`；
- `accept:release` = `accept:preview` + `accept:step-validation`；
- `accept:preview` **不包含**：`accept-tool-contracts`、`accept-tool-output`、
  `accept-tool-params`、`accept-skill-tools`、`accept-return-shape`、
  `accept-versions-index`、`accept-tool-boundary`、`accept-appearance-exposure`。

也就是说：**C2/C3 的 57 + 22 项验收只存在于 `npm run accept`；这条链现在是绿的，
但 CI 不跑它。**「已签收」在流程上有记录，在 CI 上没有落点。

### 3.3 59 个 accept 脚本没有入口

`scripts/` 下 208 个 `accept-*.mjs`，其中 **59 个**既不在 `package.json` 的任何脚本里，
也不被其他脚本/CI 调用。2026-12-02 逐个跑完：**48 PASS / 7 ENV / 4 FAIL**。
分类与处置见 [ACCEPT-ENTRY-AUDIT-2026-12-02.md](ACCEPT-ENTRY-AUDIT-2026-12-02.md)：
8 个过期已归档，3 个 FAIL 已 triage，39 个快组接进 `accept:extended`（CI 非阻塞），
2 个慢有效进 `accept:parity`，5 环境 + 2 慢进 `accept:env`。

所以它们不是坏测试，是**没人跑的测试**。其中一些还是近期功能的唯一测试
（`accept-part-role`、`accept-design-exception`、`accept-cad-inspect-surface`、
`accept-tool-groups`）。这类测试会随时间静默失效——改坏了没人知道。

---

## 4. D 类：状态/文档漂移

| 位置 | 写的是 | 实际是 |
|---|---|---|
| TODO `U18` | `planned`（含导出 GIF/WebM） | 播放 + GIF/WebM 已实现；只缺爆炸状态持久化 |
| TODO `U16` | `planned` | 标注/caption/草稿已有一半 |
| [RELEASE-0.2.0.md](RELEASE-0.2.0.md) §1.1 注 | 「细网格仍可能外泄（F1b 未做）」 | F1b 已于 2026-11-27 提交（`eb4b5b8`） |
| [RELEASE-0.2.0.md](RELEASE-0.2.0.md) §1.3 | 「`COMPATIBILITY.md` 生效」 | 文件不存在，也没有 `accept-compat` |
| TODO `C3` 注 | 「57 项 PASS」 | 属实（`accept-return-shape` 本次实跑 PASS） |

另：3 项门禁是「已实现 · 未签收」——`C2`（`cad_inspect versions`）、
`Q1`（A/B 未跑）、`U21`（真机未测）。它们不是烂尾，是**等人**，但已经等了 4 天。

---

## 5. 建议处置顺序

### P0（本周）

1. ~~**修 `accept-tool-boundary`，让它重新能绿**~~ —— **已完成（`52b99c1`，256 PASS / 0 FAIL）**。
2. **把新验收接进 `accept:preview`**（至少 `accept-tool-contracts`、`accept-tool-output`、
   `accept-tool-params`、`accept-skill-tools`、`accept-return-shape`、
   `accept-versions-index`）。出口：CI 能看到 C2/C3 与契约回归。
3. ~~**给珍珠层登记去留**~~ —— **已完成（2026-12-02）**：删执行器、留 observer，重构见 `P2-11`。

### P1（0.2.0 发布前）

4. `U18` / `U16` 状态改成 `partial` 并写清余项，避免被当新功能重排。
5. `Q3`：写 `COMPATIBILITY.md` + `accept-compat`（release 门禁 1.3 的硬要求）。
6. 3 项未签收排一次人肉时间（清单已存在：`CHECKLIST-0.2.0-signoff.md`）。

### P2（清理）

7. ~~**59 个无入口 accept 脚本**~~ —— **已完成（2026-12-02）**：8 归档、39 接 `accept:extended`、2 进 `accept:parity`、7 进 `accept:env`。
8. 修正 `RELEASE-0.2.0.md` 的过期注记（F1b）。

---

## 6. 复现命令

```bash
cd dsh-cad-harness

# 1) 主验收链的红
node scripts/accept-tool-boundary.mjs | grep '^FAIL'

# 2) 哪些验收不在 CI/发布链
python3 - <<'PY'
import json,re
p=json.load(open('package.json'))['scripts']
def names(c):
    s={m.replace(':','-') for m in re.findall(r"npm run ([a-z0-9:-]+)",c)}
    s|={m for m in re.findall(r"node scripts/(accept-[a-z0-9-]+)\.mjs",c)}
    return s
print(sorted(names(p['accept'])-names(p['accept:preview'])))
PY

# 3) 没有任何入口的 accept 脚本
python3 - <<'PY'
import os,json
pkg=json.dumps(json.load(open('package.json'))['scripts'])
fs=[f for f in os.listdir('scripts') if f.startswith('accept') and f.endswith('.mjs')]
blobs={f:open('scripts/'+f,errors='ignore').read() for f in fs}
un=[f for f in fs if f not in pkg and not any(f in t for g,t in blobs.items() if g!=f)]
print(len(fs),'total;',len(un),'unwired'); print('\n'.join(un))
PY

# 4) 珍珠层可达性（只被验收脚本调用）
grep -rn "runTemplateRepairLoop" src scripts
grep -rn "pearl" src/client skills | wc -l   # 期望 0 0

# 5) 生产模块可达性（无死代码）
#   见本次审计的方法：从 7 个 esbuild 入口做模块图，仅 pearls/repair-* 不可达。
```

---

## 7. 本次没有发现的东西

- 没有 `src/` 死代码（除 `pearls/repair-loop.ts` / `repair-history.ts`）；
- 没有 `TODO`/`FIXME`/`not implemented` 占位实现；
- 没有「工具声明了但没注册」的 op（`accept-tool-surface` / `accept-cad-all-surfaces` 绿）；
- 没有 client 模块未接线（全部从 `client/index.ts` 或 panel/playback 可达）；
- 没有模型文档引用不存在的 `cad_x.op`（对 `docs/llm/*.md` 扫过）。
