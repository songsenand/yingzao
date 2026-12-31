[English](../en/user/install.md) | 中文

# 安装与首次准备

## 需要什么

| 需要 | 说明 |
|---|---|
| **dsh**（含 Web GUI） | 插件挂在 dsh 上；推荐 npm 安装，离线可用 tarball，开发用源码路径 |
| **Node ≥ 20 + pnpm** | 安装/运行插件；npm / tarball 用户不需要 build，DSH 内部仍会用 pnpm |
| **OpenSCAD** | `setup` 安装时强制准备；已有 2025.06+ 系统版本则直接用。官方快照优先，官方不可达/持续低于 256 KB/s 才切 OSS。也可用 `CAD_OPENSCAD_BIN` 指定现有二进制 |
| **BOSL2** | 可选 **仅 OpenSCAD 的建模库**（齿轮/螺纹/螺丝/壁），不是 99 标准件目录。从上游自行下载到 `lib/BOSL2/`，包内不包含 |
| **标准件目录 v0** | 随包分发 99 个预生成规范件（fit/visual，STEP/STL），无需安装；用 `cad_part` (`action: "library"`) 的 `list`/`get`/`import` 访问；见 [标准件目录](../llm/library.md) |
| **Python** | **不随包分发**；`dsh-cad-setup` 默认准备内置 CPython 3.13 与依赖（约 350MB，国内走 npmmirror）；也可 `--python=system` 复用系统 3.13 |

**标准件目录随包**；OpenSCAD、BOSL2 和 Python runtime 不随包。

> **OpenSCAD 版本影响速度**：同一个 `plate.scad`，2021.01（CGAL）实测 **2467 ms**，2025.06+（Manifold）**69 ms**；模型越复杂差距越大。低于 2025.06 时 `dsh-cad-doctor` 会报 `degraded` 并给出这组实测。

插件支持的 DSH 版本写在 `dsh-cad-harness/package.json` 的 `engines.dsh`；当前支持范围、逐版本实测结果与容器复现方式见 [DSH 版本矩阵](../dev/DSH-MATRIX.md)（中文）。

## 安装

### 方式 A：npm（推荐，不需要 build）

> npm 装的是已发布最新版；出了新的 preview，用同一命令升级。

```bash
dsh plugin --profile <你的 profile> add dsh-cad-harness
npx dsh-cad-setup                   # 预设 + Python 运行时 + OpenSCAD
npx dsh-cad-doctor
npx dsh-cad-backend --show
```

> 如果当前终端找不到 `npx dsh-cad-setup`：插件命令在 profile 的 `node_modules/.bin` 里（`$DSH_HOME/profiles/<你的 profile>`，默认 `~/.dsh/profiles/...`），先进入该 profile 目录再运行；或使用 `npx --prefix "<profile 目录>" dsh-cad-setup`。

### 方式 B：tarball（离线 / 内网备选，不需要 build）

> tarball 版本号以 release 页为准。

```bash
tar -xzf dsh-cad-harness-<version>.tgz   # 用发布页上的版本号
dsh plugin --profile <你的 profile> add -w "$PWD/package"
cd package
npx dsh-cad-setup
npx dsh-cad-doctor
npx dsh-cad-backend --show
```

### 方式 C：源码 checkout（开发）

```bash
dsh plugin --profile <你的 profile> add -w /path/to/dsh-cad-harness
cd /path/to/dsh-cad-harness && pnpm install && pnpm run build
node scripts/setup.mjs                  # 默认 auto；可选 --python=system、--kernel cadquery
npx dsh-cad-doctor
```

改动 Host 代码后需重新 `pnpm run build` 并重启 dsh（宿主 bundle 不热重载）。npm / tarball 用户不需要这一步。

> 国内网络建议把 npm 源设为 npmmirror；Python 运行时默认优先 npmmirror，OpenSCAD 仍从官方快照或本项目镜像下载（见 [配置](configuration.md)）。
>
> pnpm 12 首次安装会提示 `Agent skills awaiting approval: dsh-cad-harness`——这是对包内 skills 的审批提示，不是安装失败；`pnpm approve` 可以查看。

`npx dsh-cad-setup`（源码目录里的 `node scripts/setup.mjs` 等价）**先**重新生成
`presets/cad/preset.patch.yml`、写入当前机器的 `skills/` 路径，**再**准备两件硬前提：

- **Python 运行时**：内置 CPython 3.13（PBS，约 21–34MB）+ 约 350MB 依赖 venv。国内默认走
  npmmirror 镜像，官方 GitHub 作为兜底；下载后按锁里的 sha256 校验。
- **OpenSCAD**：系统已有 2025.06+ 就直接用；否则下载固定版本（官方源优先，OSS 镜像兜底）。
  OpenSCAD 是渲染/导出的常驻依赖，两个内核都要它。

任一件失败时，**插件仍然已安装**（预设已写），命令退出码为 `3`；修好网络/源后重跑同一条命令即可。
`--python=off` / `--openscad=off` 是明确的跳过开关（CI/离线用）。

`--python=system` 使用系统解释器，**必须是 CPython 3.13**（锁只有 cp313 轮子）；依赖仍按锁定版本装进
`$DSH_HOME/cad/runtime/venv`，不会往系统 Python 里装包。`--from-python <file>` 用本地 PBS 归档（按锁校验；
它只替代解释器下载，Python 依赖仍要能访问 pip 索引或本地缓存）。`--openscad=official|mirror|system` 控制 OpenSCAD 来源。

`--kernel openscad|cadquery` **只记录**作者内核，不下载 pack；`--check` 只检查预设，不写、不下载；
`--fluid=off|native|xlb-test|lettuce` 只记录流体 profile（默认 native，零额外下载）；`xlb-test`/`lettuce`
是重后端，必须同时给 `--fluid-consent`，setup 只记同意、不替你安装。

`--json` 也不下载（给 doctor 用）。**CadQuery pack 约 1.6 GiB，属于后装**：
`npx dsh-cad-provision --cadquery`（加 `--select` 顺便把内核切过去）。改完需重启 dsh。

CadQuery 作者契约、`result` / `show_object`、datum 顺序与错误码见 [CadQuery 指南](../llm/cadquery.md)；端到端示例在 [bracket.py](../../dsh-cad-harness/examples/cadquery/bracket.py)。

> **升级 dsh 之后要重跑一次 `npx dsh-cad-setup` 再重启。** 预设是照着你装的 dsh 的
> `standard.patch.yml` 逐字复制生成的，dsh 在新版本里会删改内部行；预设是整块挂载的，
> 一行对不上，整个「营造模式」就不出现——不报错，只是没有这个模式。`npx dsh-cad-doctor`
> 会报 `preset-standard-drift` 并给出这行修复命令。

再跑一次环境自检：

```bash
npx dsh-cad-doctor          # kind=ok，或有解释的 degraded（例如 OpenSCAD 2021）
npx dsh-cad-backend --show  # kernel=openscad, compileBackend=auto
```

`dsh-cad-backend` 是内核/编译后端的选择入口。0.1.1 提供 **OpenSCAD** 与 **CadQuery**；
`freecad` 仍是 planned，不可选。CadQuery 需要另行显式安装 pack（约 1.6 GiB），安装后再选；
OpenSCAD 始终保留用于四视图渲染和网格导出。

> 具体命令以所用 dsh 版本的 `dsh plugin --help` 为准。

## 开启

新建会话时选预设 **「营造模式」**。大部分时间都用它的话，可以在 **设置 → Agent 预设** 里点「设为新任务默认」，之后新建会话直接就是营造模式。

**为什么必须选它？** CAD 工具**仅对「营造模式」会话可见**：普通编程会话不应为一个未使用的插件承担工具表开销。在标准模式会话中打开面板时，会明确提示“此会话没有 CAD 工具”，而不是呈现一个空列表。

## Python 运行时（约 350MB，setup 已准备）

`dsh-cad-setup` 会把一个**自带的 Python 运行时**准备到 `$DSH_HOME/cad/runtime/`，之后所有项目共用。它是硬前提：
OpenSCAD 的 datum 解析与 CadQuery 都依赖它，所以不放进「可延后的内核」清单。

- **原因**：几何分析、精确测量、物理与机构仿真、流体趋势依赖成熟的科学计算库，而无法假定目标机器上存在干净可用的 Python。
- **默认来源**：内置 CPython 3.13（PBS，约 21–34MB 下载）+ 约 350MB 依赖 venv；国内优先 npmmirror，GitHub 兜底。
- **改用系统解释器**：`--python=system` / `DSH_CAD_PYTHON=system`，要求 **CPython 3.13**（3.12/3.14 会被拒绝，因为锁只有 cp313 轮子）；依赖仍装进私有 venv。
- **解释器离线**：`--from-python <file>` / `DSH_CAD_PYTHON_ARCHIVE`，按锁内 sha256 校验；依赖仍需 pip 索引或本地缓存。
- **预热**：`DSH_CAD_PYTHON=eager` 在启动时后台准备；正常安装路径已由 setup 完成。
- **代价**：约 350MB 磁盘；本机实测 3–11 分钟（取决于网络），可更换镜像/索引源。
- **会话内行为**：在「营造模式」会话里，bash 的 `python` / `python3` 默认指向这套固定运行时（PATH 按会话注入）；`pip` 被快速拒绝，需要额外包时直接告诉 Agent（走 `cad_python` 的 runtime 安装，见 [进阶用法](advanced.md)）。标准模式和其他会话的 PATH 不变。

## BOSL2

`include <BOSL2/std.scad>` 报 “Can't open include file” 时，`OPENSCADPATH` 必须指向**包含 `BOSL2/` 的父目录**（即 `lib/`），而不是 `lib/BOSL2` 本身。可用 `dsh-cad-harness/scripts/accept-bosl2.mjs` 确认接线。

## 验证安装

新建一个「营造模式」会话，说：

> 做一个 20mm 的立方体。

看到一个新版本和四张视图，就说明安装成功。没有的话看 [故障排查](troubleshooting.md)。
