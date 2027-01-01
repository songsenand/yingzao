# DSH 版本矩阵（本地）

最后完整运行：**2026-12-31** · Linux x64 · `node:24-bookworm` · kern 0.56.0 · 插件 **`0.2.1-preview.3`（当前工作树）**

> **发布说明**：本矩阵运行于 0.2.1-preview.3 工作树；随后发布的 0.2.2-preview.1 只改版本号与文档，DSH 兼容代码未变。

> **2026-12-31 覆盖运行（0.2.1-preview.3 当前工作树）**：支持范围推进到
> `>=0.2.1-rc.2 <0.4.0`（下界不变；低于下界的旧版本不再新增支持）。按
> `includePrerelease` 当前共有 **26 个**已发布版本，结果 **25 PASS + 1 BLOCKED**；唯一
> BLOCKED 仍是 `0.2.3-alpha.1` 的上游启动失败。本次新增覆盖 `0.3.0-rc.5` 以及
> `0.4.0-alpha.1/2/3`、`0.4.0-rc.1/2`（`agent/request-error` → `agent/request-finish`
> 的分界在 `0.4.0-alpha.1`，`0.3.0-rc.5` 仍是旧事件）；旧范围的全部版本也在同一 Node 24
> 环境下重跑并保持 PASS。
> 原始结果：`.tmp-matrix/dsh-full-2026-12-31/2026-12-31T01-24-02-815Z.{json,md}`。
> **T3 安装路径**同日用 `--t3-only` 在独立联网 box 里对同一批 26 版跑
> `npm pack` → `dsh plugin add` → `--dump-config` 3 个标记：**25 PASS + 1 BLOCKED**
> （仍是 `0.2.3-alpha.1` 的上游启动失败）；原始结果：
> `.tmp-matrix/dsh-t3-full-2026-12-31/2026-12-31T02-20-04-155Z.{json,md}`。
> 本次仍在无 systemd 用户总线的沙箱里用 `KERN_NO_SCOPE=1 KERN_ALLOW_UNCAPPED=1`、
> `--rootfs .tmp-kern/rootfs/node24 --state .tmp-kern`；DSH 0.4.0 要求 Node
> `^24.22.3 || >=26.13.1`。

> **历史：2026-12-22 覆盖运行（0.2.1-preview.3 当前工作树，当时范围 `>=0.2.1-rc.2 <0.3.0`）**：按
> `includePrerelease` 当前共有 **20 个**已发布版本（`0.3.0` 的 alpha/rc 预发布也小于 `0.3.0`，
> 属于范围内）。结果 **19 PASS + 1 BLOCKED**；唯一 BLOCKED 仍是 `0.2.3-alpha.1` 的上游启动失败。
> 20 个版本分三批跑，原始结果：
> - `.tmp-matrix/full-2026-12-22/2026-12-22T13-13-30-830Z.{json,md}`：原 13 版；
> - `.tmp-matrix/inrange-extra-2026-12-22/2026-12-22T13-27-01-630Z.{json,md}`：`0.2.3-alpha.3/4`；
> - `.tmp-matrix/dsh-0.3.0-2026-12-22/`：`0.3.0-alpha.1` 与 `0.3.0-rc.1`–`rc.4`。
> 本次仍在无 systemd 用户总线的沙箱里用 `KERN_NO_SCOPE=1 KERN_ALLOW_UNCAPPED=1`、
> `--rootfs .tmp-kern/rootfs/node22 --state .tmp-kern`。

> **2026-12-03 复跑（0.2.1-preview.1，发版前）**：13 版全矩阵在 kern 里重跑，
> **12 PASS + 1 BLOCKED，整体 exit 0**。唯一 BLOCKED 仍是 `0.2.3-alpha.1` 的上游启动失败
> （`EntryValidationError` 未从 `cordis-plugin-loader` 导出），与插件无关。
> 原始结果：`.tmp-matrix/full-2026-12-03/2026-12-03T00-52-17-300Z.{json,md}`（gitignored）。
>
> **这次复跑抓到一个真兼容性 bug，已修**：`src/host/index.ts` 直接读 `ctx.connection`，而
> `inject` 只声明了 `tools` / `attachments` / `workingDirectory`。0.2.1-rc.2 的 Cordis 对未注入
> 服务是硬错（`cannot get property "connection" without inject`），插件整个不激活，模型请求里
> 只剩 `cad_session`（1/9），`tool-result` 也失败。改成 `ctx.reflect.get('connection')`（同文件
> 第 107 行本来就是这么写的）后，下界恢复 **9/9**。
> **结论：声明下界 `0.2.1-rc.2` 在这次修复之前实际不工作**；修复已进 `0.2.1-preview.1`。
>
> 上一次运行（`0.2.0` 候选构建，2026-11-28）保留在 `.tmp-matrix/sweep-current/2026-11-28T09-16-25-014Z.{json,md}`；
> `0.1.1-preview.1` 的那次在 git 历史与本机 `.tmp-matrix/sweep-all/`。

支持范围以 `dsh-cad-harness/package.json` 的 `engines.dsh` 为准：`>=0.2.1-rc.2 <0.4.0`
（`cad.dshRuntime` 同步）。DSH 的插件管理器用 `semver.satisfies(..., { includePrerelease: true })`
判定；截至 2026-12-31，npm 上满足该范围的共 **26 个版本**（含 `0.3.0` / `0.4.0` 的 alpha/rc
预发布）；本表覆盖全部 26 个。最近一次完整运行：**25 PASS + 1 BLOCKED，整体 exit 0**
（26 版一次跑完；每版约 64 秒，版本卷已预热）。

## 结果

| DSH 版本 | 结果 | 备注 |
|---|---|---|
| 0.2.1-rc.2 | PASS | 声明下界 |
| 0.2.1-rc.3 | PASS | |
| 0.2.1-rc.4 | PASS | |
| 0.2.1-rc.5 | PASS | |
| 0.2.2-rc.1 | PASS | 当前 checked-in preset 的来源版本 |
| 0.2.2-rc.2 | PASS | |
| 0.2.2-rc.3 | PASS | |
| 0.2.2-rc.4 | PASS | |
| 0.2.2-rc.5 | PASS | 0.2.2 rc 线末版 |
| 0.2.2-alpha.2 | PASS | |
| 0.2.2-alpha.3 | PASS | |
| 0.2.3-alpha.1 | **BLOCKED（上游）** | `dsh --version` 本身失败，见下 |
| 0.2.3-alpha.2 | PASS | |
| 0.2.3-alpha.3 | PASS | 2026-12-22 新增纳入 |
| 0.2.3-alpha.4 | PASS | 2026-12-22 新增纳入 |
| 0.3.0-alpha.1 | PASS | 2026-12-22 新增纳入 |
| 0.3.0-rc.1 | PASS | 2026-12-22 新增纳入 |
| 0.3.0-rc.2 | PASS | 2026-12-22 新增纳入 |
| 0.3.0-rc.3 | PASS | 2026-12-22 新增纳入 |
| 0.3.0-rc.4 | PASS | |
| 0.3.0-rc.5 | PASS | 2026-12-31 新增；仍用 `agent/request-error` |
| 0.4.0-alpha.1 | PASS | 2026-12-31 新增；`agent/request-finish` 分界 |
| 0.4.0-alpha.2 | PASS | 2026-12-31 新增纳入 |
| 0.4.0-alpha.3 | PASS | 2026-12-31 新增纳入 |
| 0.4.0-rc.1 | PASS | 2026-12-31 新增纳入 |
| 0.4.0-rc.2 | PASS | 当前最新（预发布） |

T0–T2 的 PASS 表示以下 9 项全部通过：

```text
binary     dsh --version 等于目标版本
engines    目标版本满足 >=0.2.1-rc.2 <0.4.0（includePrerelease）
setup      用该版本自带的 standard.patch.yml 重跑 dsh-cad-setup
compose    dsh --profile matrix --dump-config 含 3 个插件标记
boot       headless 一轮完成，返回 mock 文本
tools      模型请求里出现 9 个 CAD 工具面
tool-call  mock 触发 cad_session{action:"info"}
tool-result 工具返回 completed 且带 kernel
tool-final 第二次模型请求返回 tool-ok
```

## 0.2.3-alpha.1 为什么不算插件失败

该版本安装后连 `dsh --version` 都起不来：

```text
SyntaxError: The requested module '@deepseek-ai/cordis-plugin-loader'
does not provide an export named 'EntryValidationError'
```

0.2.3-alpha.1 的 `dsh-app-boot` 需要 `EntryValidationError`，但它自己解析到的是
`@deepseek-ai/cordis-plugin-loader@1.1.0`；下一版 `0.2.3-alpha.2` 改用 `1.2.0-alpha.1`，
恢复正常。这是上游发布包的依赖范围问题，发生在插件加载之前，不能归因于插件。
矩阵保留该行并标为 BLOCKED，不做“已支持”的推断。`dsh-matrix.json` 的 `knownBlocked`
记录了这个版本和原因；runner 仍会跑它，但把这一行算作已知上游阻塞，不让整轮 exit 1。

## T3：tarball 安装路径

T0–T2 的测试 box 用 `link:` 加载 checkout，不能证明 `npm pack` 后的 tarball 能用
`dsh plugin add` 装进每个 DSH 版本。T3 因此放在**单独的联网 box**（`--net host`），
不改变 T0–T2 test box 的 `--net none`：

1. 在 box 内安装 `pnpm@10.34.11`，并从当前 checkout 执行
   `npm pack --ignore-scripts`；
2. 每个版本建临时 `DSH_HOME`，执行
   `dsh plugin --profile t3 add <tarball>`；
3. 执行 `dsh --profile t3 --dump-config`，要求 3 个标记
   （`cad-harness-host`、`preset-cad`、`cad-skill-filesystem`）全部出现。

结果：**25 PASS + 1 BLOCKED**（同样是 `0.2.3-alpha.1` 的上游失败；它的 `dsh plugin`
也起不来）。`0.4.0-alpha.1/2/3` 与 `0.4.0-rc.1/2` 全部通过。原始结果：
`.tmp-matrix/dsh-t3-full-2026-12-31/2026-12-31T02-20-04-155Z.{json,md}`。

T3 只验证安装与组合；`dsh-cad-setup` 和 headless 一轮仍由 T0–T2 的 link 配置覆盖，
不在 T3 重复。`--t3` 会在同一次 T0–T2 扫描后附带 T3；`--t3-only` 只跑 T3；两者都要求
`--engine kern` 和网络。默认矩阵仍只跑 T0–T2。对应的 npm script 是
`npm run accept:dsh-matrix-t3`（默认版本），完整 26 版仍用 `--versions` 传列表。

## 本次运行的环境差异（2026-12-31）

与之前相同，这次仍在没有 systemd 用户总线、也没有 overlayfs 的沙箱里跑的。测试镜像从
`node:22-bookworm` 换成 `node:24-bookworm`（Node 24.24.0），因为 DSH 0.4.0 要求
`^24.22.3 || >=26.13.1`；旧范围版本也在同一 Node 24 下重跑。开关、抽 rootfs 的命令与盒子
内部的适配（`--python=off`、`toolScope: global`）见下节「在受限环境里跑」——那里是唯一
一份写法说明。

## 未覆盖

- **T4 真实 CAD 验收**：没有跑 OpenSCAD/Python 的几何、装配、运动验收。
- **T5 Web 客户端**：headless 不加载 `lib/client.js`，Web UI 的 client 模块未验证。
- **范围外版本**：`0.2.0-rc.1/2`、`0.2.1-alpha.1–5`、`0.2.1-rc.1` 共 8 个，低于
  `engines.dsh` 下界，不在支持范围；下界固定为 `0.2.1-rc.2`，不再回头补支持。`0.4.0`
  正式版及以上不在当前 `<0.4.0` 范围；`0.4.0` 的 alpha/rc 预发布按 `includePrerelease`
  落在 `<0.4.0` 内，已纳入上表。
- **真实超限图片重试**：T0–T2 不制造 `IMAGE_OFFLOAD_REQUIRED`，因此矩阵本身不验证
  图片超限时的自动 offload/retry。`scripts/accept-image-offload.mjs` 的 4c 段用假 ctx
  固定新旧事件名（`agent/request-finish` / `agent/request-error`）和 payload 形状；
  端到端超限重试仍需单独验收。
- **Windows/macOS**：矩阵只覆盖 Linux x64；原生平台由 CI 负责。

## 复现

```bash
cd dsh-cad-harness
node scripts/accept-dsh-matrix.mjs --versions \
  0.2.1-rc.2,0.2.1-rc.3,0.2.1-rc.4,0.2.1-rc.5,\
0.2.2-rc.1,0.2.2-rc.2,0.2.2-rc.3,0.2.2-rc.4,0.2.2-rc.5,\
0.2.2-alpha.2,0.2.2-alpha.3,0.2.3-alpha.1,0.2.3-alpha.2,\
0.2.3-alpha.3,0.2.3-alpha.4,0.3.0-alpha.1,\
0.3.0-rc.1,0.3.0-rc.2,0.3.0-rc.3,0.3.0-rc.4,0.3.0-rc.5,\
0.4.0-alpha.1,0.4.0-alpha.2,0.4.0-alpha.3,0.4.0-rc.1,0.4.0-rc.2
```

只跑 T3 安装路径（同样默认联网；版本卷复用同一状态，缺失版本会先由 install box 安装）：

```bash
cd dsh-cad-harness
node scripts/accept-dsh-matrix.mjs --t3-only --versions \
0.2.1-rc.2,0.2.1-rc.3,0.2.1-rc.4,0.2.1-rc.5,\
0.2.2-rc.1,0.2.2-rc.2,0.2.2-rc.3,0.2.2-rc.4,0.2.2-rc.5,\
0.2.2-alpha.2,0.2.2-alpha.3,0.2.3-alpha.1,0.2.3-alpha.2,\
0.2.3-alpha.3,0.2.3-alpha.4,0.3.0-alpha.1,\
0.3.0-rc.1,0.3.0-rc.2,0.3.0-rc.3,0.3.0-rc.4,0.3.0-rc.5,\
0.4.0-alpha.1,0.4.0-alpha.2,0.4.0-alpha.3,0.4.0-rc.1,0.4.0-rc.2
```

首次运行会把每个版本装进命名卷，单版约 1 GB；之后每版约 61–64 秒。完整 26 版约
26 GB。默认结果写到 `verification/dsh-matrix/`（已 gitignore）；本次结果见文首列出的
`.tmp-matrix/` 路径（同样 gitignore）。

## 在受限环境里跑（无 systemd 总线 / 无 overlayfs）

2026-12-03 起在 DSH 自己的沙箱里跑通了全矩阵；2026-12-31 的 26 版覆盖仍用同一套受限环境
开关。默认路径（`--image` + systemd scope）在那种
环境里起不来，要换三个开关。记在这里，下次照抄，不用再试错。

**kern 在哪**：先 `command -v kern`，再找 `<--state>/bin/kern`，或用 `KERN_BIN=<绝对路径>`。
本次用的二进制在 `.tmp-kern/bin/kern`；预热好的版本卷（当前 26 个 in-range DSH 版本，约 26 GB）
在
`.tmp-kern/data/kern/volumes/yingzao-dsh-versions`，重复运行不必重新下载。

**没有 systemd 用户总线**：`kern box` 默认给每个盒子建 transient scope，会连用户总线；沙箱里
连不上（`Failed to connect to user scope bus ... No data available`）。用 `KERN_NO_SCOPE=1`
跳过 scope，再用 `KERN_ALLOW_UNCAPPED=1` 接受「内存上限不生效」。

**没有 overlayfs**：`--image` 需要 overlay，报 `mount(overlay): No such device`；
`kern doctor` 会写 `overlayfs not listed in /proc/filesystems`。一次性把镜像抽成 rootfs，
之后用 `--rootfs ... --bind-rootfs`（`accept-dsh-matrix.mjs` 的 `--rootfs`）：

```bash
export KERN_NO_SCOPE=1 KERN_ALLOW_UNCAPPED=1
export XDG_CACHE_HOME=$PWD/.tmp-kern/cache XDG_DATA_HOME=$PWD/.tmp-kern/data XDG_CONFIG_HOME=$PWD/.tmp-kern/config
export KERN_BIN=$PWD/.tmp-kern/bin/kern

$KERN_BIN doctor    # 期望最后一行 "ready - N ok, M warnings. `kern box` will run here."
$KERN_BIN pull docker.m.daocloud.io/library/node:24-bookworm --dest "$PWD/.tmp-kern/rootfs/node24"   # 首次
```

**跑矩阵**（版本卷已预热时每版约 60 秒，26 版约 28 分钟）：

```bash
cd dsh-cad-harness
node scripts/accept-dsh-matrix.mjs \
  --rootfs   "$PWD/../.tmp-kern/rootfs/node24" \
  --state    "$PWD/../.tmp-kern" \
  --out      "$PWD/../.tmp-matrix/full-$(date +%F)" \
  --versions 0.2.1-rc.2,0.2.1-rc.3,0.2.1-rc.4,0.2.1-rc.5,\
0.2.2-rc.1,0.2.2-rc.2,0.2.2-rc.3,0.2.2-rc.4,0.2.2-rc.5,\
0.2.2-alpha.2,0.2.2-alpha.3,0.2.3-alpha.1,0.2.3-alpha.2,\
0.2.3-alpha.3,0.2.3-alpha.4,0.3.0-alpha.1,\
0.3.0-rc.1,0.3.0-rc.2,0.3.0-rc.3,0.3.0-rc.4,0.3.0-rc.5,\
0.4.0-alpha.1,0.4.0-alpha.2,0.4.0-alpha.3,0.4.0-rc.1,0.4.0-rc.2
```

不带 `--versions` 时只跑 `dsh-matrix.json` 默认的 4 个代表版本（下界 `0.2.1-rc.2`、
`0.2.2-rc.5`、`0.3.0-rc.5`、当前最新 `0.4.0-rc.2`）。默认镜像已改为
`node:24-bookworm`。

盒子内部（`accept-dsh-matrix-box.sh`）还替环境做了两处适配，读结果时要记得：测试盒
`--net none`，所以 setup 用 `--python=off`；headless one-shot 不能组合 agent preset，所以
矩阵 profile 的 `cordis.patch.yml` 把 `toolScope` 覆盖为 `global`——**T2 证明的是「这个 DSH
版本能注册 9 个面并完成一次调用」，不证明 preset 门本身**。

## 结论

- **0.2.x rc 线 9/9 通过**：`0.2.1-rc.2` 到 `0.2.2-rc.5` 的每个 rc 都能安装、组合、激活、
  注册 9 个 CAD 工具面并执行一次工具调用。这是 README 支持承诺的主体。
- **预发布通过**：`0.2.2-alpha.2/3`、`0.2.3-alpha.2/3/4`、`0.3.0-alpha.1` 与
  `0.3.0-rc.1`–`rc.5`、`0.4.0-alpha.1/2/3`、`0.4.0-rc.1/2` 全部通过；预发布仍不进入
  support 承诺。`0.2.3-alpha.1` 的上游
  启动失败已单独记录。
- **跨版本事件兼容**：`0.4.0-alpha.1` 起 `agent/request-error` 被 `agent/request-finish`
  取代；插件同时监听两者，旧版本走旧 payload，新版本只对 `error`/`aborted` 的
  `reason.failure` 处理。`accept-image-offload.mjs` 覆盖两条路径，26 版重跑同时验证了
  旧下界到新版本都能完成组合与激活。
- **T3 安装路径**：`--t3-only` 在联网 box 里对 26 版跑 `npm pack` → `dsh plugin add` →
  `--dump-config`，25 PASS + 1 上游阻塞；T0–T2 的 25 个通过版本与 T3 一致（同一
  `0.2.3-alpha.1` 除外）。所以“能装”不再只是宿主机单版本的证据。
- 兼容性结论只覆盖 T0–T2；安装路径、真实几何验收和 Web 客户端仍需 CI 或单独测试。
