<div align="center">

# 营造 · Yingzao

**Agent 负责生成，插件负责闭环。**

dsh 的机械 CAD 插件：Agent 写参数化代码做设计，插件用一组 CAD 工具查配合、运动与可制造性，报告和版本历史在 DSH Web 侧边栏的「模型与验证」里给你看——最终判断留给你。

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)](docs/user/install.md)
[![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey.svg)](docs/user/limits.md)
[![npm](https://img.shields.io/npm/v/dsh-cad-harness?label=npm)](https://www.npmjs.com/package/dsh-cad-harness)
[![Status](https://img.shields.io/badge/status-0.2.1--preview.3-orange.svg)](docs/dev/RELEASE-0.2.0.md)

[English](README.en.md) · [快速开始](#快速开始) · [验证](#验证) · [文档](#文档)

</div>

| 零件 | 装配 | 运动 |
|---|---|---|
| ![M8 螺栓与螺母](docs/images/readme/m8-bolt-nut.png) | ![三级直齿 64:1 减速器](docs/images/readme/reducer-64.png) | ![DN100 球阀 90° 行程](docs/images/readme/ball-valve-90.gif) |
| 真实 **M8×1.25** 螺纹，约 **5.2 圈**啮合 | 24 实例 / 276 对，**0 干涉**，传动比 **64.000** | **0→90°** 行程，24/24 位姿，**0 干涉** |

```bash
dsh plugin --profile <你的 profile> add dsh-cad-harness
```

## 目录

- [适合谁用，不适合谁用](#适合谁用不适合谁用)
- [关于本项目](#关于本项目)
- [示例](#示例)
- [技术栈](#技术栈)
- [快速开始](#快速开始)
- [用法](#用法)
- [验证](#验证)
- [本版变化](#本版变化021-preview3)
- [已知边界](#已知边界)
- [文档](#文档)
- [参与贡献](#参与贡献)
- [许可证](#许可证)

## 适合谁用，不适合谁用

营造的定位是为 Agent 提供场地：以规范、稳定的方式产出机械构件，并保留回看、复算与交付的通道。它不承担提升 Agent 3D 能力的职责。几何能力取决于模型本身，这不是单个插件能够承担的工作。

### 适合

- 你已有明确的设计意图和验收标准，愿意用文字描述需求，并接受 Agent 以参数化代码建模，而非拖拽特征。
- 你需要的是可制造、可装配、功能可实现的零件或装配体，而不只是视觉上成立的渲染图。
- 你主要做装配体，且复杂度处于 Agent 能力范围之内。复杂度越高，收益通常越明显：收益不在于让原本无法设计的对象变得可设计，而在于对“能够设计、却无法制造、无法装配或功能无法实现”的部分进行纠偏，并尽量在交付前发现。
- 你愿意依据证据判断：版本、数值报告、干涉与行程检查；同时接受最终判断仍由人作出。
- 你看重下限：减少 Agent 表现最差的情况，而不是依赖偶发的高水平输出。

### 不适合

- 希望获得“一句话出图”的演示效果，或将 3D 生成能力本身作为卖点。
- 需要原生 CAD 的交互方式：草图约束、特征树、拖拽编辑。
- 需要认证级精度：工业公差、工程图、精确 FEA/CFD、量产 BOM。这里提供趋势判断和边界内的数值，不提供认证。
- 期待插件降低 token 消耗，见下一节。

以上是使用预期，不是准入条件。需求若属于后者，专业工具通常更合适。

### 关于 token：不期待更省，而期待更可预期

（内部实测，样本有限。）同一任务中，使用插件的平均 token 消耗不低于不使用插件，反而略高；但消耗的方差显著更小，单轮成本可以提前估算，不易出现大幅波动。

降低 token 消耗在计划之内，但优先级低于能力建设：不会为了节省 token 而削减验证或必要的检查。合理的预期是成本可预期、投入有效，而不是成本更低。

## 关于本项目

几何生成已经不是瓶颈，**确认结果是否正确**才是。能生成但无法验证的系统，只能产出“看起来对”的结果。

营造把「生成 → 验证 → 迭代 → 交付」做成闭环：

- **生成**：Agent 编写参数化代码（OpenSCAD 或 CadQuery），编译成不可变版本；
- **验证**：尺寸、体积、壁厚、间隙、干涉、运动行程、流体趋势由引擎给出数值，而不是由语言模型“目测”；
- **迭代**：每一版都能浏览、钉住、对比；旧版本和旧运行不会被覆盖；
- **交付**：导出单个版本，或整个项目（每个零件的 STL + 装配清单 + 说明）；也可按装配位姿合并成整机。

它面向的不是聊天框里“画一个零件”的演示。**多模态大模型**负责读写 SCAD/Python、查看渲染图并决定下一步；**DSH 插件**提供 CAD 工具、不可变版本、数值验证和交付门。它不追求全自动建模：重复的生成和检查交给 Agent，设计判断留给你。

## 示例

三个例子分别覆盖基础零件、装配体和运动仿真。

### 基础零件：M8 螺栓与螺母

![M8 螺栓与螺母，真实 M8×1.25 螺纹](docs/images/readme/m8-bolt-nut.png)

> 做一个 M8×30 六角螺栓和 M8 六角螺母；螺纹 M8×1.25，螺母对边 13、厚 6.5；要真实螺纹，不要光孔。

| 检查项 | 结果 |
|---|---|
| 螺纹 | **M8×1.25**，螺母 6.5 mm 高，约 **5.2 圈**啮合 |
| 螺母对边 / 高度 | **13.00 / 6.50 mm** |
| 螺栓 | M8×30，六角头对边 13 |
| 外形包围盒 | 13.00 × 14.88 × 35.50 mm |
| 体积 | **2.44 cm³**（STL 实测） |
| 螺纹几何 | BOSL2 `threaded_rod` / `threaded_nut` 生成的真实螺纹，不是光孔 |

源码：[docs/readme-models/m8-bolt-nut.scad](docs/readme-models/m8-bolt-nut.scad)。渲染脚本：[docs/readme-models/render.py](docs/readme-models/render.py)。

### 装配体：三级直齿 64:1 减速器

![三级直齿 64:1 减速器，6 个齿轮、4 根轴](docs/images/readme/reducer-64.png)

三级直齿串联，齿数比 48:12，总传动比 64.000；6 个齿轮、4 根 Ø5 轴、8 个 685ZZ 轴承，箱体 106×48×42 mm，壳体为 FDM 尼龙，输入与输出位于对侧。

| 检查项 | 结果 |
|---|---|
| 总传动比 | **64.000**（三级，精确） |
| 中心距 | 24.0 mm（三级相同） |
| 齿轮 | 3 × z12 / 3 × z48，m0.8，齿宽 8 |
| 装配规模 | 24 个实例，**276 对** |
| 静态干涉 | **0 干涉、0 过紧** |
| 装配契约 | 23 条接口全部通过，0 硬冲突 |

装配检查只回答静态干涉与接口配合，不回答齿面受力、效率、噪声。

### 运动仿真：DN100 球阀

![DN100 球阀 90° 运动](docs/images/readme/ball-valve-90.gif)

球阀从全开到全关，90° 行程，24 个位姿。

| 检查项 | 结果 |
|---|---|
| 行程 | **0→90°** |
| 采样 | **24/24** |
| 干涉 | **0** |
| 关节漂移 | 0 |

运动检查只回答“转得动、不撞、行程够”，不回答密封、扭矩和压降。

> 示例用于展示能力；材料强度、磨损、噪声、打印方向仍需单独验证。

## 技术栈

| 层 | 使用 |
|---|---|
| 几何内核 | **OpenSCAD** + **Manifold** 后端；可选 **CadQuery**（B-rep，单独 pack）；BOSL2 是可选 **OpenSCAD 建模库**（螺纹/齿轮/螺丝），不是标准件目录 |
| 标准件目录 | **99 specs / 14 families** 随包分发，预生成 STEP/STL（fit/visual）；**0.2.1-preview.1 起**通过 `cad_part` (`action: "library"`) 的 `list`/`get`/`import` 使用，见 [library/README](dsh-cad-harness/library/README.md) |
| 数值检查 | Python、trimesh、manifold3d、numpy、shapely |
| 宿主 | **DeepSeek Harness** 插件；Node.js ≥ 20、TypeScript |
| 面板 | React + WebGL 视口，随 DSH Web GUI 运行 |
| 证据 | 不可变版本、JSON 报告、六类证据、claims / policy / delivery audit |

## 快速开始

`setup` 会准备 OpenSCAD（2021.01 可运行但 `doctor` 报 degraded；推荐 2025.06+ / Manifold）。已有 2025.06+ 系统版本则直接使用；否则优先下载官方快照，官方源不可达或持续低于 256 KB/s 时才切换到 OSS 镜像。Python 运行时也在同一步准备。

**版本不是偏好，是能力**：同一个 `plate.scad`，2021.01（CGAL）实测 **2467 ms**，带 Manifold 的构建 **69 ms**——差 36 倍，模型越复杂差距越大。低于 2025.06 时 `doctor` 会给出这条实测数据，`compile.ts` 也会在首次解析到旧版时提示一次。

网络与离线（三个开关，都不改分发形态）：

| 环境变量 | 作用 |
|---|---|
| `CAD_OPENSCAD_BIN` | 已有二进制，跳过下载 |
| `CAD_OPENSCAD_MIRROR` | 覆盖镜像地址（内网/区域镜像），仍按固定 sha256 校验 |
| `CAD_OPENSCAD_ARCHIVE` | 本地离线归档，等同 `--from`，完全不走网络 |

`LICENSE.GPL-2.0`、`SOURCE-OFFER.md`（GPL-2.0 §3(b) 源码书面要约）和 `manifest.json`（逐文件 sha256）随二进制发布在同一镜像前缀下；仓库里只保留后两者，避免第二个许可证文件干扰 SPDX 识别，见 [dsh-cad-harness/mirror/](dsh-cad-harness/mirror/)。

> `setup` 会准备内置 Python 运行时（约 350MB，国内走 npmmirror）和 OpenSCAD；CadQuery pack 约 1.6 GiB，属于后装。两者都不随 tarball 分发。

### 安装（推荐：npm）

```bash
dsh plugin --profile <你的 profile> add dsh-cad-harness
```

> 离线 / 内网安装用 GitHub Release tarball（`dsh plugin add -w`），步骤见 [安装与首次准备](docs/user/install.md)。

装完后跑一次准备，把预设、Python 运行时和 OpenSCAD 就位：

```bash
npx dsh-cad-setup                   # 预设 + Python 运行时 + OpenSCAD；不提问
npx dsh-cad-doctor                  # kind=ok，或有解释的 degraded
```

> 插件命令装在 profile 的 `node_modules/.bin` 里（`$DSH_HOME/profiles/<你的 profile>`，默认 `~/.dsh/profiles/...`）。如果当前终端找不到 `npx dsh-cad-setup`，先进入该 profile 目录再运行。

`setup` 先写预设，再准备两件硬前提；任一件失败时插件仍然已安装，退出码为 `3`，修好后重跑即可。
Python 默认用内置 CPython 3.13（`--python=system` 可复用系统 3.13，`--from-python` 用本地归档替代解释器下载（依赖仍需 pip 索引/缓存），
`--python=off` 明确跳过）。在**「营造模式」会话**里，bash 的 `python` / `python3` 会默认指向这套固定运行时（PATH 按会话注入；`pip` 被快速拒绝，装包仍走 `cad_python runtime install`），标准模式和其他会话的 PATH 不变。OpenSCAD 系统已有 2025.06+ 就直接用，否则下载固定版本。
作者内核写入 `$DSH_HOME/cad/backend.json`，`--kernel` 只记录选择；**CadQuery pack 约 1.6 GiB，属于后装**：
流体默认 **native**（numpy+numba，无额外下载）；`--fluid=off|native|xlb-test|lettuce` 只记录 profile，
`xlb-test`/`lettuce` 这类重后端还必须加 `--fluid-consent`，setup 不会替你下载。

`npx dsh-cad-provision --cadquery`（加 `--select` 顺便切换内核）。OpenSCAD 仍是四视图渲染/网格导出的常驻依赖。

CadQuery 作者契约、`result`/`show_object`、datum 顺序与错误码见 [CadQuery 指南](docs/llm/cadquery.md)；端到端示例在 [bracket.py](dsh-cad-harness/examples/cadquery/bracket.py)。

**升级 dsh 之后要重跑一次 `npx dsh-cad-setup` 再重启。** 预设是从你装的 dsh 的
`standard.patch.yml` 逐字复制生成的，dsh 在新版本里会删改内部行；预设是整块挂载的，
一行对不上，整个「营造模式」就不出现（不会报错，只是没有这个模式）。`npx dsh-cad-doctor`
会报 `preset-standard-drift` 并给出这行修复命令。

> pnpm 12 首次安装会提示 `Agent skills awaiting approval: dsh-cad-harness`——这是它对包内 skills 的审批提示，不是安装失败；`pnpm approve` 可以查看。

国内网络建议把 npm 源设为 npmmirror，安装会走镜像缓存；Python 运行时默认优先 npmmirror（官方 GitHub 兜底），
OpenSCAD 仍从官方快照或本项目镜像下载（见上文开关）。

### 备选：源码 checkout（贡献者）

```bash
git clone https://github.com/songsenand/yingzao.git
cd yingzao/dsh-cad-harness && pnpm install && npm run build
dsh plugin --profile <你的 profile> add -w "$PWD"
node scripts/setup.mjs
npx dsh-cad-doctor
```

### 开启营造模式

1. 新建会话时选择预设 **「营造模式」**；普通会话看不到 CAD 工具，这是有意为之。
   - **大部分时间都用它的话，可以设为默认**：设置 → **Agent 预设** → 点「营造模式」卡片上的 **「设为新任务默认」**。之后新建的会话出生就是营造模式，不用每次选，也不会因为「预设只作用于当前空白会话」而白选一次。
   - 代价是每个新会话都带上 CAD 工具表；偶尔用一次的话，保持默认的「标准模式」、按需切换更划算。改回来：同一处把「标准模式」设为新任务默认。
2. 在右侧打开 **模型与验证** 标签页。如果标签页不存在，先重启 dsh，再新建一个营造模式会话。
3. 直接描述需求：

> 做一个 60×40×8 的安装板，四角 M3 沉头孔，中心一个 20 mm 通孔。

打开后界面如下（示例为发条青蛙装配，12 个零件 / 12 个版本；截图为早期界面，当前详情页签为「概览 / 关系 / 证据 / 导出 / 用法」）：

![模型预览页面（早期界面截图）：版本选择、装配视口、验证状态和导出入口](docs/images/readme/model-preview.png)

面板里能看到：

- **四段侧栏**：从上到下是**选择栏**（项目下拉 + 对象选择器两个选择器；对象选择器是显示当前对象的面包屑按钮，点开导航浮层，里面保留 `整机演示` / `契约和装配` / `功能仿真` / `整机仿真`、零件、运行与版本）→ **视口** → **详情区**（页签：概览 / 关系 / 证据 / 导出 / 用法）→ **状态栏**。页签只读，不切换 3D 视口；回放的 GIF / WebM 导出放在详情区「导出」页签，视口功能条不再放导出控件。待关注/审核列表、交付审核和截图托盘在详情区内部打开，操作结果显示在状态栏；「⤢」只放大详情区（视口相应变矮），不覆盖视口。项目是包含 CAD 数据（`cad-data/`）的文件夹，根目录和子目录都是同级的独立项目。**默认对象**：项目有可用的整机预览时首次打开停在整机演示，否则落在第一个活跃零件；深链、最近记录与 agent 定位优先。
- **版本历史**：`v001`、`v002`……每次生成/修改都是不可变版本，可以点开对比、钉住、回看；
- **三维视口**：旋转、缩放、平移，旁边给包围盒数字；
- **机器栏固定 4 个入口**：**整机演示** / **契约和装配** / **功能仿真** / **整机仿真**——有数据才显示，缺项不显示、不互换。**整机演示**把装配清单里的 part@version 直接拼成整机并支持爆炸，就在**当前视口里**显示，不弹窗；从零件页打开时用「← 零件」返回。左侧工具列以所有 3D 视口共有的 `📸 截图` / `💾 存图` 开头，随后是 `💥 爆炸` 开关（开启后下方出现滑块，0% 回到装配位），**没有装配按钮**；右侧与其它视口共用同一列 `🧊 视图` / `🎨 背景` / `🧩 零件`，三个 chip 同尺寸、同 4px 间距。**爆炸视图**用同一份装配路径把零件静态炸开；声明路径之外再按包围盒留出间距（同向且横向重叠的件按装配位排序，滑块过程中间隙只张开不闭合），并用带边距的包围盒取景（`openedBy` 的服务位姿随滑块转开，`printInPlace` 保持不动）。**契约和装配**把当前声明和最新装配检查放在同一页：3D 舞台是零件台，左侧工具列是 `📸 截图` / `💾 存图` → `🔧 装配`，右侧同样是 `视图` / `背景` / `零件`；零件列表默认收起为一颗 `🧩 零件` chip，展开才是半透明面板并显示 `26/40` 与未指定/已注销节点说明。零件台保留原名、不另设入口：零件排布区仍按原占地（默认 1000×capD）打包，**装配台按“整个场地面积的 1/7”（可调 1/6–1/8）倒推加入**——场地 = 零件排布区 + 方台，1000×640 基准下场地约扩成 1080×691、方台约 327mm，零件改排进方台外的 L 形区域（极端拥挤时场地与方台按同一比例自动扩大，不缩没零件）；地面和网格按场地 bounds 外加约 4% padding（最小 24mm）绘制，不再跟随取景半径放大；点 `🔧 装配` 后，零件**按装配顺序逐件**从零件台飞到装配台上按序装起来（其余零件留在零件台，轮到自己才飞）；零件台按显示比例陈列，装配成品自动铺满方台：`t = 方台边长 / (1.14 × 装配体真实占地)`，不再限制 `t ≤ 1`（成品包围盒最长边约占方台 87.7%，方形包围盒面积约 77%）；小装配放大到铺满方台，大装配缩小以放进方台；零件飞到远端起点 F 并渐变到显示尺度（`t < 1` 时经过 1:1，`t ≥ 1` 时直接到 `t`），最后沿验证路径插入；自动播放检查确认的装配步骤（下部：上一步 / 自动播放或暂停 / 下一步 / 装配步下拉 / 时间轴 / 速度；时间轴按显示 mm 等速推进、越远飞得越久，基准 500 mm/s，速度倍率 0.5/1/2/4×；路径倒放，有 `retract` / `unseat` / `twist` 时演对应阶段，`blocked` / `skipped` 不进动画并标原因，`printInPlace`、`attachedTo` 成员不单独成步）；再点 `🔧 装配` 回到零件台；装配演示仍保留右侧 `零件` chip/列表。路径需要从台面下方进入的步骤会被限制在台面上显示（数据条标注已裁切的行程）；爆炸视图同样把地面作为固定基准，不让零件穿到地面以下。生产装配顺序可在契约每层写 `assemblySequence`，检查校验后写入检查报告（未声明时由检查推导并标明来源）；旧报告在动画里标「旧报告回退」。机器栏不再保留「← 零件」（从零件页打开时仍保留用于退出），机器名/契约摘要不再悬浮在视口。装配清单不再做主导航（只保留整机演示的「导出 BOM」），`validate_assembly` 的装配体运行归「运行」栏与机器「证据」。
- **契约和装配**：一个入口同时给当前声明（接口 / 公差 / 完整性）和最新装配检查（判定 / 来源 / 报告）；契约页舞台保留最新检查的 3D 零件台（铭牌 / 侧表 / 点击钉住 / 装配演示），声明和检查仍是两份数据，但不再分成两个选择器条目；
- **分层装配**：装配清单里每个组件（`kind:"assembly"` 子装配节点）可以有自己内部的 `assemblySequence` 和插入路径。契约零件台的零件列表按装配步骤组显示（标题 `N 组 / M 件`，可展开到组内零件）。装配视图可选择 **连续总装**（先把各组件在各自局部装配台装好，再搬到主装配台做组件间装配）、**整机（组件间）** 或某个 **组件** 的独立内部装配；步骤树可展开组件的真实内部步骤并跳转时间轴。没有逐层数据的旧报告仍可按平面回退播放，但会显著标“旧报告回退”，重跑装配检查后可获得层级；
- **操控可达性**：装配清单可声明 `operatorAccess`（握柄圆柱、用户声明的手部净空、前臂进入方向/半径、操控行程）。`check_assembly` 逐姿态用真实几何检查手部和前臂净空是否被壳体/零件挡住，并把结果写入装配检查报告和交付证据；它独立于运动干涉检查，不强制手柄伸出外壳，也不使用火柴人或人体骨架。失败会报出首次阻挡的零件与相位；缺少几何/datum 时标为跳过而不是通过；
- **项目跟随会话**：打开面板时项目选择器默认跟随当前会话（绑定项目优先，否则工作目录），也可以在下拉里选其它语料；Agent 的写路径仍要求显式项目；
- **统一的视口控件**：所有 3D 视口共用同一套工具名与顺序（截图 / 存图 → 标注 → 测量 → 壁厚 → 剖切 → 热力图，按能力取子集）；视图 / 背景 / 复原在同一角落；悬浮零件列表静止半透明、指针移入后不透明。旧的「更多（导出 / 显示 / 分析）」折叠条已移除，视口下方不再靠折叠留白；
- **测量与标注**：距离、三点角度、剖面面积、孔径，壁厚与剖切，红框标注问题（每个框内侧角上有 `×` 删掉该框，多个框时视口下方出现「清除全部」）；测量和壁厚的读数贴在模型上，读数旁自带 `×` 就地清除，不在视口下方重复数值或按钮；壁厚按**被点击表面的法向**穿入材料测量（与观看角度无关，不再取视线斜穿的长度）；量过的条目可改名、可删除，并随截图说明带走；
- **截图可复现视角**：侧栏截图的自动说明携带相机姿态（`eye/target/up`、fov、投影、宽高比）和真实剖切平面；整机/回放截图还带隐藏、隔离、爆炸状态。截图对话框里的「复制视角调用」复制一条可直接粘贴的 `cad_see` 调用（零件版本用 `render`，整机静图用 `assembly`），按同一视角/显隐/爆炸状态重渲染。
- **流体进度与取消**：长跑（实测 161s）会显示「已跑步数/总步数」百分比，随时可取消——取消会终止求解进程，而不是假装停下；
- **功能仿真 / 整机仿真**：机构运动、刚体物理、流体趋势的时间线，可以停在某一帧。机器页把仿真按覆盖范围拆开：**功能仿真**列出未覆盖清单全部几何节点的仿真并标 `功能 n/N`；**整机仿真**只列覆盖全部几何节点的仿真（`整机 n/N`）。入口按证据出现：没有整机 run 就没有「整机仿真」行，不会用空态预览冒充该视图。整机 motion 要求一条覆盖全部几何件的 PASS motion/physics 运行，子机构 claim 不能顶替；拥有 2 个及以上几何零件（且至少两个不同几何版本）的项目，**功能仿真和整机仿真都是交付门的必需证据（缺一不可）**：整机 run 不能顶替功能 run，功能 run 也不能顶替整机 run。从顶部导航点「功能仿真」/「整机仿真」会直接选该范围内最新的可播放仿真并开始播放，选中的仿真运行可用视口内的仿真运行选择器切换；下方列表只说明记录，不切换视口。导航的「运行」段也能筛到仿真。详情区页签是 **概览 / 关系 / 证据 / 导出 / 用法**（机器、零件、运行页统一；未登记文件页保留概览 / 用法），只切换下方信息，不重载、不切换 3D 视口（证据表也在视口下方）；两者只在顶部导航里，不再重复一个下方按钮。概览放对象身份、尺寸、工艺和状态摘要；关系放接口、邻居、宿主与装配归属；证据放运行、检查和仿真记录及其过期状态；
- **验证状态**：装配检查、打印性、交付审计的结果和“待复核”提示；
- **导出入口**：单版本 STL/3MF/OBJ/OFF/WRL，或整个项目 ZIP；被交付审计拦住时会弹窗要求确认；
- **跟随主题**：面板的底色、文字和按钮随 DSH Web GUI 的亮/暗色设置切换（含视口上的工具条与回放控制）。三维视口本身的底色仍是「背景」里的场地预设，深色模式想要深底色可在那里改选。

> 面板是**只读视口 + 人的指认通道**：它不替代 Agent 写代码，也不替代引擎给真值；它让人能看见、能量、能指出问题。

下一步：阅读 [从描述到交付](docs/user/workflow.md)，或 [验证能力](docs/user/verification.md)。

## 用法

一次典型的对话分五步：

1. 你描述需求、约束和验收标准；
2. Agent 生成参数化 SCAD，登记为 `v001`；
3. 引擎运行尺寸、壁厚、间隙、打印性、装配等检查，并把结果写成报告；
4. Agent 读渲染图和报告，发现问题后生成 `v002`；
5. 你确认后导出单版本（STL / 3MF 等）或整机装配，也可以交给下游。

版本不可变：`v002` 不会改写 `v001`；检查报告绑定到它实际检查的版本，旧版本的报告不会自动成为当前版本的证据。

### 设计约定（开工前的决定）

多零件项目在生成第二个不同零件类型之前，Agent 会先写一份项目级 `agreement.json`（`cad_session` → `agreement`）。它把开工前该定的四件事摆出来：

- **空间预算**：轴距、半径、轴向堆叠等数值，以及可求值的不等式检查（例如 `42 >= 40 + 5`）；
- **装配顺序**：有哪些装配单元、先拆/先装谁；
- **范围与验收**：哪些不进证据、不承诺什么、用哪个工艺 profile；
- **决定**：你拍板的事和 Agent 的假设分开记录。

检查不通过是 `conflict`，不是通过：要么改设计，要么你明确接受并记录为 `user` 决定。只有状态 `ready` 才能继续生成第二个不同的零件；`DSH_CAD_AGREEMENT_GATE=off` 可以临时关闭这个门。它**不是**交付检查清单 `cad_deliver.plan`——后者回答“交付前还缺哪条证据”。

完整字段和例子见 [docs/llm/agreement.md](docs/llm/agreement.md)。

## 验证

```bash
# tarball 安装后
npx dsh-cad-verify /path/to/project --advisory
npx dsh-cad-verify /path/to/project --block --strict

# 源码 checkout
cd dsh-cad-harness
node scripts/verify.mjs /path/to/project --advisory
```

`verify` 只读：检查 `requirements / model / fit / make / review / delivery`
六行，报告缺失/过期的证据和 claim witness；不跑 CAD、不写 run、不判设计。

- 默认 advisory（exit 0）；`--block` 时 pass 0 / warn 1 / blocked|fail 2 / 用法错误 3；`--strict` 让 warn 也返回 2。
- claims：`<project>/claims.json` 或 `--claims <file>`；policy：`<project>/evidence-policy.json` 或 `--policy <file>`；没有 policy 就是 advisory。
- 单件试打范围：清单恰好一个直接零件、无接口，且 `brief.verify` / claims 的显式范围都不含 `assembly`/`motion`/`retention` 时，`fit` 标 `not-applicable`，不要求 `validate_assembly`；`check_assembly` 仍要覆盖当前版本以验证插入路径，打印性和视觉审图也仍必需。多件但 0 接口仍 blocked。
- 项目特定判据放在 `<project>/checks/<id>/`：先 `npx dsh-cad-check-register` 注册，再用 `--checks` 启用。注册时会跑负样本，负样本通过则拒收；每条判据都要有 finding 或 skipped；检查不得写项目。
- 详见 [docs/llm/verify.md](docs/llm/verify.md)。

### DSH 版本兼容（本地容器矩阵）

支持的 DSH 范围写在 `dsh-cad-harness/package.json` 的 `engines.dsh`：
`>=0.2.1-rc.2 <0.3.0`。按 DSH 的 `includePrerelease` 语义，截至 2026-12-22 范围内共 **20 个版本**，已用**当前工作树（package `0.2.1-preview.3`）**在 kern 容器里逐个实测（19 PASS + 1 上游阻塞，见 [DSH-MATRIX.md](docs/dev/DSH-MATRIX.md)），下表可直接用来挑版本：

| 状态 | DSH 版本 |
|---|---|
| ✅ 可用（9 个 rc，支持承诺覆盖） | `0.2.1-rc.2` `0.2.1-rc.3` `0.2.1-rc.4` `0.2.1-rc.5` `0.2.2-rc.1` `0.2.2-rc.2` `0.2.2-rc.3` `0.2.2-rc.4` `0.2.2-rc.5` |
| ✅ 验证通过（10 个预发布，含 `0.3.0` rc；不承诺） | `0.2.2-alpha.2` `0.2.2-alpha.3` `0.2.3-alpha.2` `0.2.3-alpha.3` `0.2.3-alpha.4` `0.3.0-alpha.1` `0.3.0-rc.1` `0.3.0-rc.2` `0.3.0-rc.3` `0.3.0-rc.4` |
| ❌ 不可用（上游问题，与插件无关） | `0.2.3-alpha.1` |

`0.2.2-rc.1` 是当前 CI 与 checked-in preset 的基准版本。低于下界的 8 个版本
（`0.2.0-rc.1/2`、`0.2.1-alpha.1–5`、`0.2.1-rc.1`）和 `0.3.0` 正式版及以上不在测试范围，既不承诺
也不排斥；`0.3.0` 的 alpha/rc 预发布在 semver 上仍小于 `0.3.0`，已纳入上表。上表每一行都跑同一套 T0–T2 断言（安装 → 用该版本自带的 `standard.patch.yml`
重生成 preset → 组合 → 激活 → 9 个 CAD 工具面 → 一次真实 `cad_session` 调用），完整表
与失败原因见 [docs/dev/DSH-MATRIX.md](docs/dev/DSH-MATRIX.md)。

仓库带一个本地可跑的兼容矩阵：用
[kern](https://github.com/getkern/kern)（rootless、无 daemon）在一次性容器里对每个版本跑
**按该版本重生成 preset → 组合 → 激活 → 9 个 CAD 工具面 → 一次真实 `cad_session` 调用**。
它不会全局安装 dsh，也不会写 `~/.dsh`。

```bash
cd dsh-cad-harness
node scripts/accept-dsh-matrix.mjs          # 默认 0.2.1-rc.2 + 0.2.2-rc.5 + 0.2.3-alpha.3/4
node scripts/accept-dsh-matrix.mjs --json
node scripts/accept-dsh-matrix.mjs --engine local   # 调试：在本机跑同一套断言
```

需要先装 [kern](https://github.com/getkern/kern)（rootless 单二进制，无 daemon）：

```bash
curl -fsSL https://raw.githubusercontent.com/getkern/kern/main/install.sh | sh
```

不想装到 `~/.local/bin` 时，把二进制放到 `<--state>/bin/kern` 即可（脚本先找 `PATH`，再找这里；也可用 `KERN_BIN` 指定）。

没有容器运行时可用 `--engine local` 调试，但它用的是宿主机的 Node，不作为版本兼容的证据。

测试 box 会加 `--privileged`（让 DSH 的嵌套 bwrap 能起来）和 `--memory 4g`；仍是 rootless、无 daemon，只挂载仓库与版本卷。安装阶段用 `--net host` 拉包，测试阶段用 `--net none`，模型请求只走 loopback。

首次运行把 DSH 装进一个命名卷（每版约 1.2 GB），之后复用；结果写到
`dsh-cad-harness/verification/dsh-matrix/`。缓存默认在 `~/.cache/yingzao-dsh-matrix`，可用
`--state` 指到仓库内的临时目录，整个目录可直接删除。容器只覆盖 Linux x64，Windows/macOS 的
原生路径仍由 CI 覆盖。

> 必须在普通终端里跑：kern 需要 systemd 用户总线，不能嵌套在 DSH 自己的 bwrap 沙箱里。

## 本版变化（0.2.1-preview.3）

> **0.2.1-preview.3 已发布（2026-12-06）**，npm `latest` 就是它。tarball 文件名以发布页为准。
>
> **0.2.0 不单独发布；0.2.1 线沿用 0.2.0 的 17 项门禁作为预发布门禁。**
>
> 0.2.0 的 17 项门禁中，13 项功能门禁 **12 项收口**；Q1 token A/B 仍是「已实现 · 未签收」，
> 其余项的判定见 [发布计划](docs/dev/RELEASE-0.2.0.md)。

- **注意力管理**：模型可以用 `@pNNN` 点名零件，把一条记录「钉」到某个版本（`cad_deliver invite`）；
  面板多出「待关注」条与回合尾小条，点一下就在视口/面板里定位到那条记录；重复提醒去重，已读随版本失效。
- **装配可装入性（retention）**：`cad_check` 新增 `retention`——按声明的拆卸序列检查零件能不能真的取出
  （封闭腔、被能脱出的件挡住的不算保持）；结论进契约、交付审计与 `verify`/`claim`/`run` 证据，
  `acceptedFree` 可显式接受"自由但不动"的件。
- **回放入口收拢**：导航把仿真并入「运行」段（chip 可筛），`run` 可以被点名；整机页新增「回放」页，列出全部回放类运行，
  点行即在原视口播放；没有 part 的运行也能被钉住。
- **交付门与核查回合**：核查回合加了"设计是否完成"的分支（完成就交付，没完成就 defer）；
  交付门提醒不再读回合文本，已解释的警告不再印成 UNEXPLAINED。
- **压水井 304 示例**：泵头 + 台架水管，带契约、运动与单相流证据。
- **`$fn` 与网格**：`$fn` 改为默认值，落盘网格在编译边界归一化。
- preview.2 已包含的能力（测量四族、视口导航、审计视图、流体进度与取消、检查重跑、BOM CSV、
  零件注销与单件回退、标准件目录、开工闸门）见 [版本说明](docs/user/preview.md)。
- 完整说明、证据与已知问题见 [0.2.1-preview.3 发布说明](docs/dev/RELEASE-NOTES-0.2.1-preview.3.md)。

## 已知边界

- **不是原生 CAD**：没有特征树、草图约束和拖拽编辑，几何源头是代码；STEP 能进，也能按件导出（往返与完整审计仍待补）。
- **起点是个人自用**：效果超出预期后才补文档和验收，早期提交历史比较乱。
- **题库没有正式基线**：`examples/bench` 只有一轮 N=1 探索运行，6 题机检通过数均为 0，03 因服务端配额上限（429）未完成，不是可比较的 benchmark。
- **工具成熟度不齐**：打印性检查 / 装配检查相对成熟，CNC、EDM、钣金、车削、压铸等仍是 `partial`，动态仿真受求解器限制。
- **流体仿真在测试阶段**：内流（任意几何/流向、Δp 驱动、多出口、力）可用；**外流、旋转机械、自由液面做不了**，也没有外部真值可依——趋势可引，绝对值不可引。能做什么、缺什么、为什么冻结、重开顺序见[流体仿真总结](docs/dev/FLUID-SUMMARY-2026-12-09.md)。
- **示例不能全部一键复跑**：`examples/*/cad-data/` 被 gitignore，历史示例只保留文档、源码和渲染。
- **当前示例按“进新退旧”维护**：新示例进入当前表时，等量或更老的示例移到历史表；目录、语料与证据不删除，只是不再作为当前示例展示。
- **长任务**：后台 job 覆盖 OpenSCAD 编译任务和面板发起的流体长跑（带进度与取消）；渲染、运动/物理/应力仿真仍同步。
- **英文是机器翻译**：英文用户文档、`docs/en/llm`、`HARNESS.en.md` 未经人工润色；客户端 UI 已英文化，模型侧输出仍可能为中文。
- **成本不低**：那一轮探索消耗 81.41M tokens；长任务的上下文成本是真实成本。

## 文档

| 文档 | 讲什么 |
|---|---|
| [docs/user/](docs/user/) | 用户指南：安装、流程、验证、边界、排错 |
| [docs/llm/](docs/llm/) | Agent 参考：引擎边界、陷阱、交付纪律 |
| [docs/dev/](docs/dev/) | 维护者入口：架构、设计、决策、计划、审计 |
| [examples/README.md](examples/README.md) | 样例索引：当前 / 历史 / 夹具 / 题库 / 沙箱 |
| [HARNESS.md](HARNESS.md) | 它是什么、不是什么、边界与取舍原则 |
| [DESIGN.md](DESIGN.md) | 当前设计：架构、模块、接口、环境变量与诊断开关（主要项见 §32，其余散见各节） |
| [docs/README.md](docs/README.md) | 文档地图与“同一事实一个权威”的规则 |

## 参与贡献

- 完整规则见 [CONTRIBUTING.md](CONTRIBUTING.md)：每次提交都要 `git commit -s` 签名（DCO 1.1）；DCO 不是 CLA。
- 提交信息按 [AGENTS.md](AGENTS.md) 写 `Why` / `Verified` / `Risk`（有方向取舍时加 `Decision`）；`Verified` 必须能指名一个可证伪的观察。
- 方向性决策写进 [docs/DECISION-LOG.md](docs/DECISION-LOG.md)（append-only）。
- 题库里的第三方素材一律物化使用、不入库（见 [examples/bench/ATTRIBUTION.md](examples/bench/ATTRIBUTION.md)）。

## 许可证

Apache License 2.0。全文见 [LICENSE](LICENSE)，第三方声明见 [NOTICE](NOTICE)，审计明细见 [docs/THIRD-PARTY-AUDIT.md](docs/THIRD-PARTY-AUDIT.md)。

允许商业使用、修改、闭源再分发与售卖；条件是随分发附上许可证副本、保留版权与 NOTICE 声明，并在修改过的文件中标注改动。另含显式专利授权与专利报复条款。

BOSL2（BSD-2-Clause）**不随仓库分发**：自行下载放到 `lib/BOSL2/`（已 gitignore）。
