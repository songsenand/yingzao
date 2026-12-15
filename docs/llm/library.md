[English](../en/llm/library.md) | 中文

# 标准件目录：`library/` 是什么，以及怎么调用

> 长解释参考；短规则在 `skills/cad-toolbox/SKILL.md`。

**99 个预生成标准件（14 families）随包分发，通过 `cad_part` 的 `library` op 访问。**
当前生产调用面是 9 个 surface / 56 个 op。
它不是 BOSL2，也不是装配清单里弹簧的 `standardId` seed。

## 三个不同的东西

| 名字 | 是什么 | 在哪里 | 怎么用 |
|---|---|---|---|
| **标准件目录 v0** | 99 specs / 14 families，预生成 STEP/STL；`fit` / `visual` 两档 LOD | `library/catalog.json`、`library/parts/<id>/` | `cad_part` (`action: "library"`)：`list` / `get` / `import` |
| **BOSL2** | 可选 **仅 OpenSCAD** 建模库（螺纹、齿轮、螺丝、墙、轴承等） | 用户自行放到 `lib/BOSL2/`，不随包 | 只在 `scadCode` 里 `include <BOSL2/...>` |
| **弹簧 `standardId`** | 装配检查用的 1 条 seed（pen spring） | `src/host/standard-parts.ts` | `cad_assembly` (`action: "check"`) 的 `spring-behaviour` 填充字段 |

“标准件”在本项目里被这三者共用；写文档或回答用户时必须点名是哪一种。

## 三个调用

```text
cad_part({ action: "library", args: { op: "list", family?: "iso4762", package?: "core", query?: "M5", lod?: "fit", limit?: 30 } })
cad_part({ action: "library", args: { op: "get", specId: "iso4762.M5x16" } })
cad_part({ action: "library", args: { op: "import", specId: "iso4762.M5x16", lod?: "fit", part?, userIntent?, render? } })
```

- **`list`**：一行一个 spec（id / spec / package / LOD / datums），加 family 计数；默认 30 行、上限 100。
  先 `list` 再 `get`/`import`，不要猜 id。
- **`get`**：一个 spec 的 params、datums（含 point/dir/normal）、bbox、volume、两档 LOD 的路径与 SHA-256。
- **`import`**：把一档 LOD 变成项目里的一个 **stock version**，返回 `versionId`、`part` 与结构化的
  `libraryRef`：`{ specId, lod, catalogVersion, package, family, stlSha256, stepSha256 }`。

`import` 会把 `part.json` 里的 datums（`axis` / `seat` / `top` …）一起写进版本，所以装配清单可以直接引用；
默认 part 名是语言中性的 `<spec> <standard>`（如 `M5×16 ISO 4762`），不是 `specId`；再次 import 同一 spec 会**迭代同一个 part**（新增版本，不新建零件）。知道用户语言时传 `part` 本地化（`M5×16 内六角圆柱头螺钉` / `M5×16 socket head cap screw`）。
导入前会核对 catalog 里的 SHA-256；不匹配就拒绝，不导入未验证的字节。

## fit 与 visual

- **fit 是契约/装配表示**：名义尺寸，不建螺旋螺纹/滚珠/真实弹簧；装配、碰撞、测量、交付都用 fit。
- **visual 只用于显示**：可以 import 来截图，但版本会带 `libraryRef.lod: "visual"`，并给一条警告；
  **不要**把 visual 版本当 contract/check 的对象。需要检查时 import `lod: "fit"`。
- `visual` 的 bbox 必须在 `fit` 包络内；生成器会因此失败。
- `alias-fit` 的 spec 没有独立 visual 文件，visual 直接复用 fit。

## 目录内容

- `library/catalog.json`：99 specs、14 families、`package`（当前全在 `core`）、
  `frequency.source: "assumed"`、LOD 路径与 SHA-256、family 的 `fitRule` / `visualRule` / datums。
- `library/parts/<id>/part.json`：该 spec 的 datums、bbox、volume、generator、尺寸来源。
- `library/parts/<id>/fit/model.{step,stl}`：装配/契约表示；`visual/model.{step,stl}`：只用于显示。
- ID 是稳定的，例如 `iso4762.M5x16`；**不要把 `core/` 包前缀写进 ID**。

`accept-library-catalog` 校验 99/14、ID、hash、alias、visual bbox 与文件数；
`accept-library-tool` 校验 list → get → import fit → `libraryRef`，以及 catalog datums 被写进版本；E2E 用两个目录件写一条 coaxial interface 并让 `check_assembly` 真的判出偏移。

## 能声称 / 不能声称

- **能**：列出/筛选目录；按 id 取一个 spec；把 fit 或 visual 导入成版本；引用 catalog datums。
- **不能**：声称目录件是“合规认证”（尺寸是 nominal，`source: purchased`，不是实测）；
  把 visual 当检查依据；用 `stockRef` 自由文本代替 `libraryRef`；
  把 BOSL2 或弹簧 `standardId` 说成“目录里的件”。

`assembly.json` 的 `stockRef` 仍是自由文本，不是目录解析器；`elastic.standardId` 只认弹簧 seed。
目录的 `libraryRef` 是版本的稳定身份（`specId + lod + catalogVersion`），路径会随安装位置变化，不要拿路径当身份。

## 还没做

- `full` package（core 之外的 spec）仍是 `planned`；
- `visual` 目前靠“版本标记 + 警告 + 文档规则”约束，不是硬门禁；需要硬拒绝时再加。
