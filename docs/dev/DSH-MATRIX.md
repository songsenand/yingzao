# DSH 版本矩阵（本地）

最后完整运行：**2026-12-22** · Linux x64 · `node:22-bookworm` · kern 0.56.0 · 插件 **`0.2.1-preview.3`（当前工作树）**

> **2026-12-22 覆盖运行（0.2.1-preview.3 当前工作树）**：支持范围 `>=0.2.1-rc.2 <0.3.0` 按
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

支持范围以 `dsh-cad-harness/package.json` 的 `engines.dsh` 为准：`>=0.2.1-rc.2 <0.3.0`。
DSH 的插件管理器用 `semver.satisfies(..., { includePrerelease: true })` 判定；截至 2026-12-22，
npm 上满足该范围的共 **20 个版本**（含 `0.3.0` 的 alpha/rc 预发布）；本表覆盖全部 20 个。
最近一次完整运行：**19 PASS + 1 BLOCKED，整体 exit 0**（20 版分三批；每版约 64 秒，版本卷已预热）。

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
| 0.3.0-rc.4 | PASS | 当前最新（预发布） |

PASS 表示以下 9 项全部通过：

```text
binary     dsh --version 等于目标版本
engines    目标版本满足 >=0.2.1-rc.2 <0.3.0（includePrerelease）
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

## 本次运行的环境差异（2026-12-22）

与 2026-12-03 那次相同，这次仍在没有 systemd 用户总线、也没有 overlayfs 的沙箱里跑的。
开关、抽 rootfs 的命令与盒子内部的适配（`--python=off`、`toolScope: global`）见下节
「在受限环境里跑」——那里是唯一一份写法说明。

## 未覆盖

- **T3 安装路径**：矩阵用 profile `link:` 加载插件，没有跑 `dsh plugin add` 从 tarball 安装。
- **T4 真实 CAD 验收**：没有跑 OpenSCAD/Python 的几何、装配、运动验收。
- **T5 Web 客户端**：headless 不加载 `lib/client.js`，Web UI 的 client 模块未验证。
- **范围外版本**：`0.2.0-rc.1/2`、`0.2.1-alpha.1–5`、`0.2.1-rc.1` 共 8 个，低于
  `engines.dsh` 下界，不测试，也不承诺。`0.3.0` 正式版及以上同理；`0.3.0` 的 alpha/rc
  预发布按 `includePrerelease` 落在 `<0.3.0` 内，已纳入上表。
- **Windows/macOS**：矩阵只覆盖 Linux x64；原生平台由 CI 负责。

## 复现

```bash
cd dsh-cad-harness
node scripts/accept-dsh-matrix.mjs --versions \
  0.2.1-rc.2,0.2.1-rc.3,0.2.1-rc.4,0.2.1-rc.5,\
0.2.2-rc.1,0.2.2-rc.2,0.2.2-rc.3,0.2.2-rc.4,0.2.2-rc.5,\
0.2.2-alpha.2,0.2.2-alpha.3,0.2.3-alpha.1,0.2.3-alpha.2,\
0.2.3-alpha.3,0.2.3-alpha.4,0.3.0-alpha.1,\
0.3.0-rc.1,0.3.0-rc.2,0.3.0-rc.3,0.3.0-rc.4
```

首次运行会把每个版本装进命名卷，单版约 1 GB；之后每版约 61–64 秒。完整 20 版约
17 GB。默认结果写到 `verification/dsh-matrix/`（已 gitignore）；本次结果见文首列出的
`.tmp-matrix/` 路径（同样 gitignore）。

## 在受限环境里跑（无 systemd 总线 / 无 overlayfs）

2026-12-03 起在 DSH 自己的沙箱里跑通了全矩阵；2026-12-22 的 20 版覆盖仍用同一套受限环境
开关。默认路径（`--image` + systemd scope）在那种
环境里起不来，要换三个开关。记在这里，下次照抄，不用再试错。

**kern 在哪**：先 `command -v kern`，再找 `<--state>/bin/kern`，或用 `KERN_BIN=<绝对路径>`。
本次用的二进制在 `.tmp-kern/bin/kern`；预热好的版本卷（当前 19 个 in-range DSH 版本，约 16 GB；
`0.3.0-alpha.1` 那次使用临时卷、测完已删除）在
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
$KERN_BIN pull docker.m.daocloud.io/library/node:22-bookworm --dest "$PWD/.tmp-kern/rootfs/node22"   # 首次
```

**跑矩阵**（版本卷已预热时每版约 60 秒，20 版约 21 分钟）：

```bash
cd dsh-cad-harness
node scripts/accept-dsh-matrix.mjs \
  --rootfs   "$PWD/../.tmp-kern/rootfs/node22" \
  --state    "$PWD/../.tmp-kern" \
  --out      "$PWD/../.tmp-matrix/full-$(date +%F)" \
  --versions 0.2.1-rc.2,0.2.1-rc.3,0.2.1-rc.4,0.2.1-rc.5,\
0.2.2-rc.1,0.2.2-rc.2,0.2.2-rc.3,0.2.2-rc.4,0.2.2-rc.5,\
0.2.2-alpha.2,0.2.2-alpha.3,0.2.3-alpha.1,0.2.3-alpha.2,\
0.2.3-alpha.3,0.2.3-alpha.4,0.3.0-alpha.1,\
0.3.0-rc.1,0.3.0-rc.2,0.3.0-rc.3,0.3.0-rc.4
```

盒子内部（`accept-dsh-matrix-box.sh`）还替环境做了两处适配，读结果时要记得：测试盒
`--net none`，所以 setup 用 `--python=off`；headless one-shot 不能组合 agent preset，所以
矩阵 profile 的 `cordis.patch.yml` 把 `toolScope` 覆盖为 `global`——**T2 证明的是「这个 DSH
版本能注册 9 个面并完成一次调用」，不证明 preset 门本身**。

## 结论

- **0.2.x rc 线 9/9 通过**：`0.2.1-rc.2` 到 `0.2.2-rc.5` 的每个 rc 都能安装、组合、激活、
  注册 9 个 CAD 工具面并执行一次工具调用。这是 README 支持承诺的主体。
- **预发布通过**：`0.2.2-alpha.2/3`、`0.2.3-alpha.2/3/4`、`0.3.0-alpha.1` 与
  `0.3.0-rc.1`–`rc.4` 全部通过；预发布仍不进入 support 承诺。`0.2.3-alpha.1` 的上游
  启动失败已单独记录。
- 兼容性结论只覆盖 T0–T2；安装路径、真实几何验收和 Web 客户端仍需 CI 或单独测试。
