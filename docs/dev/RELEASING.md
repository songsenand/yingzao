# 发版（tag CI 即发布门）

> 决策来源：[DECISION-LOG](../DECISION-LOG.md) 2026-12-06「tag CI 就是发布门」。

一个版本只有一个出口：**推 tag → CI 全绿 → 自动 `npm publish`**。
没有"CI 之外手工发"的路径，也不允许在红着的 tag 上发布。

## 0. 一次性设置（npm 认证）

`publish` job 接受两种认证，二选一：

| 方式 | 设置 | 说明 |
|---|---|---|
| Trusted Publishing（推荐） | npmjs.com → 包 `dsh-cad-harness` → Settings → Trusted Publisher：GitHub Actions / `songsenand` / `yingzao` / workflow `preview.yml` | 无长期密钥；job 里 `id-token: write` 已开 |
| NPM_TOKEN | 建 granular token（只对 `dsh-cad-harness` 有 publish 权限）→ `gh secret set NPM_TOKEN` | job 会写 `~/.npmrc`；两条路都不配就会失败（安全方向） |

## 1. 决定版本号

- 新功能 → `0.2.<n>-preview.1`（或下一个 minor）；纯修复 → `0.2.<n>-preview.<m>`。
- npm 版本**不可变**：已发布的版本号不能再发一次，只能发新号。
- 只改 `dsh-cad-harness/package.json`，然后：

```bash
cd dsh-cad-harness
node scripts/sync-root-version.mjs        # 根 shim 的 version + 依赖范围跟着走
```

## 2. 文档翻面

`accept-docs-consistency` 要求这些位置等于 `dsh-cad-harness/package.json` 的版本：

- `README.md` / `README.en.md` 标题、状态 badge、发布状态句；
- `docs/user/preview.md` / `docs/en/user/preview.md` 标题；
- `dsh-cad-harness/README.md` / `README.en.md` 的 "What's new in …"；
- `DESIGN.md` §7 的 `仓库 vX 已发布/准备中`。

发布状态由 **tag 是否存在** 决定：tag 没推之前写「准备中」，推了之后写「已发布」。
所以版本 bump 和文档翻面要在同一个提交里，推 main 与推 tag 一起做（见第 4 步），
否则中间那次 main 运行会按"无 tag"判成"准备中"，把文档判红。

## 3. 本地预检（可选，CI 是权威）

```bash
cd dsh-cad-harness
node scripts/release-preflight.mjs          # 版本同步 / preset / build / accept:release / 文档链接
node scripts/accept-docs-consistency.mjs    # 版本串与发布状态
```

## 4. 推 main + tag（同一批 ref）

```bash
git push github main v0.2.x-preview.y
```

两个 ref 同时创建，`verify` 的 checkout 带 `fetch-tags: true`，所以 main 运行也能看到新 tag；
tag 运行走完整矩阵（ubuntu + macOS + Windows 冒烟 + CadQuery pack）。

## 5. publish job 会做什么

`.github/workflows/preview.yml` 的 `publish`：

1. `needs: [fast, plan, verify, windows-smoke, cadquery]` —— 任何一个红或跳过，它都不跑；
2. 断言 `v<tag>` == `package.json` 版本，否则失败；
3. `npm publish --provenance --tag latest`（预发布按项目惯例也进 `latest`）。

## 6. 发布后

```bash
npx dsh-cad-doctor
npx dsh-cad-verify <example> --advisory
```

## 7. 回滚

- **不要**删 tag、**不要**指望"重发同一版本"：npm 版本不可变，删 tag 也不会下架 npm 上的包。
- `latest` 指错了：`npm dist-tag add dsh-cad-harness@<上一版> latest`，再修代码发下一版。
- 确认有问题的版本：`npm deprecate dsh-cad-harness@<版本> "reason"`（保留可安装，但会警告）。
