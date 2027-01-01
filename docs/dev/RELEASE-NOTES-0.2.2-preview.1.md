# 0.2.2-preview.1 发布说明

> **状态：已发布（2026-12-31）。** 上一版 `0.2.1-preview.3`（2026-12-06）；npm `latest` 指向本版。
> 发版方式见 [RELEASING.md](RELEASING.md)：tag CI 全绿后由 CI 自动发布。

## 0. 一句话

这一版跨了 25 天、202 个提交：补齐 Evidence Core、装配路径规划、LBM 流体和装配台/视口交互，
同时把 DSH 兼容范围推进到 0.4.0 预发布。它仍是预览版，不是 0.2.2 稳定版。

## 1. 相对 0.2.1-preview.3 的变化

1. **DSH 兼容**：支持范围从 `>=0.2.1-rc.2 <0.3.0` 推进到 `>=0.2.1-rc.2 <0.4.0`；26 个已发布版本的
   矩阵为 **25 PASS + 1 上游 BLOCKED**（`0.2.3-alpha.1` 启动失败），T3 tarball 安装路径同样
   **25 PASS + 1 BLOCKED**。新增对 `agent/request-finish`（0.4.0-alpha.1 起）与旧
   `agent/request-error` 的双监听，旧下界仍可激活；默认验证镜像改到 `node:24-bookworm`。
2. **Evidence Core 与交付**：义务/见证/resolver 统一，`run` 记录 checker/profile/manifest
   前提，旧证据会显式标 stale；交付闭包、结构化 waiver、只读 `cad_deliver evidence` 入口，
   以及 `preflight` 复用新鲜装配见证。交付前后都能回答“缺哪条证据、为什么过期”。
3. **装配路径与层级**：装配插入路径 v1（三态扫掠、`plan_paths` 批量候选、两段 retract、
   `twistDeg` 旋锁、`snapFit` 弹性卡扣、`printInPlace`、`needsPose`）；子装配内部路径递归，
   `attachedTo` 成组按刚体检查；每件一条路径或人签豁免成为必选项。
4. **流体**：native LBM 成为默认，支持任意流向、Δp 驱动、多出口、壁面力与 SI 单位层；
   切片、VTK 和流线/死区/回流出流标记可看，流体长跑带进度和取消。外流仍做不了。
   **`simulate_fluid`（MPM，action `fluid`）已弃用**，替代为 `simulate_fluid_lbm`（action
   `lbm-fluid`）；旧入口仍可调用一个 minor，最早 0.3.0 删除。
5. **设计约定与验证**：多零件项目在生成第二个不同零件前先写 `agreement.json`（空间、装配、
   范围与验收；假定标 `assumed`，用户回答标 `user`）；整机验证不再允许用预览或 defer 冒充；
   `defer` 不再是交付；操作者手/前臂净空检查、整机运动覆盖、`validate_assembly` contacts
   与装配快照等一起进入验收。
6. **面板与视口**：零件台、契约台和装配台统一布局与固定顶视；装配演示带回放、逐件成组、
   铭牌跟随、画布/相机交接与爆炸平滑展开；截图直接进入会话输入框（带相机姿态说明）；
   局部聚焦剖切与精确平面剖切；运行下拉截断长标题。
7. **运行环境**：默认 Python 运行时补回 Pillow 13.0.0；项目工艺条目新增 PETG、五轴与
   stock；`dsh-cad-doctor` 对 DSH 版本范围按 package.json 的取值范围判定。
8. **文档**：README 收敛为门面，快速开始合并用法；面板细节移入用户文档，兼容矩阵移入
   `docs/dev/DSH-MATRIX.md`；复杂项目示例提示词放入 `docs/user/examples/`。

## 2. 兼容性与升级

- **DSH**：`engines.dsh` / `cad.dshRuntime` 为 `>=0.2.1-rc.2 <0.4.0`；Node 仍要求 `>=20`。
  0.4.0 正式版及以上不在支持声明内。矩阵运行在 0.2.1-preview.3 工作树；发布为
  0.2.2-preview.1 时只改版本号和文档，DSH 兼容代码未变。
- **工具面**：沿用 0.2.1-preview.1 起的冻结契约，只增不删；没有改名、删除或必填化。
  `simulate_fluid` 的弃用是本版唯一的行为性降级路径，见上。
- **项目格式**：旧项目可打开；未知的新 schemaVersion 仍由 `doctor` 拒绝；没有自动迁移器。
  版本/run 仍然是本地的 `cad-data/`，升级包不搬迁项目语料。
- **安装**：按安装页的 npm 路径重装，再跑 `npx dsh-cad-setup` 和 `npx dsh-cad-doctor`；
  tag CI 的 publish job 是唯一发布出口。没有 npm tag 之外的单独发布脚本。

## 3. 证据

| 检查 | 结果 |
|---|---|
| 2026-12-31 GitHub Actions 全矩阵（提交 `1e59873`） | fast gate、Ubuntu、macOS、Windows 冒烟、CadQuery pack 全 PASS；publish 因非 tag 跳过 |
| 26 版 DSH 矩阵 / T3 tarball 安装（2026-12-31） | 25 PASS + 1 上游 BLOCKED；T3 25 PASS + 1 BLOCKED，详见 [DSH-MATRIX.md](DSH-MATRIX.md) |
| 本版代码本地验收 | `npm run typecheck` exit 0；`accept-doctor` 24/24；`accept-image-offload` 43/43；`accept-run-title` OK；`accept-docs-consistency` 93/0；`accept-docs-parity` OK |
| 发布前构建 | `npm run build` exit 0；`npm publish --dry-run --tag latest` exit 0：832 files / 20.7 MB packed / 66.6 MB unpacked；tag CI 会再跑同一发布门 |

## 4. 已知边界

- **仍是预览版**：0.2.x 稳定版继续推后；17 项稳定门禁中 Q1 token A/B 未签收、Q4/Q5
  待签收、Q6 发布工程未开工。稳定版判定仍以 [TODO.md](TODO.md) §0.1 为准。
- **流体**：只看趋势，不作工业 CFD 验收；外流、旋转机械和自由液面不在本版能力内。
- **长任务**：渲染、运动/物理/应力仿真仍同步；后台 job 覆盖编译和面板发起的流体长跑。
- **示例语料**：当前示例按“进新退旧”维护；示例源码与语料不在 npm 包内，项目语料不随版本迁移。
- **英文**：英文用户文档与模型参考是机器翻译，`docs/dev` 仍以中文为准。

## 5. 回滚

npm 版本不可变；`latest` 指错时先回退 dist-tag，再修代码发下一版：

```bash
npm dist-tag add dsh-cad-harness@0.2.1-preview.3 latest
```

删 git tag 不会下架 npm 上的版本；确认有问题的版本用 `npm deprecate` 标记。
