# 0.2.1-preview.3 发布说明

> **状态：已发布（2026-12-06）。** 上一版 `0.2.1-preview.2`（2026-12-03）；npm `latest` 指向本版。
> 发版方式见 [RELEASING.md](RELEASING.md)：tag CI 全绿后由 CI 自动发布。

## 0. 一句话

这一版把「注意力」「装配可装入性」「回放」三条交互/验证链路收口，并修掉上一版 tag 运行里
macOS 与 Windows 的两处红（路径归一化、Windows ESM 加载）。

## 1. 相对 0.2.1-preview.2 的变化

1. **注意力管理（U27）**：`cad_deliver invite` 把一条记录钉到版本；聊天里的 `@pNNN` 点名零件；
   面板「待关注」条与回合尾小条一键定位；重复提醒去重，已读随版本失效。
2. **装配可装入性**：新增 `cad_check` 的 `retention`——按声明的拆卸序列判断零件能不能真的取出
   （封闭腔、被能脱出的件挡住的不算保持）；结果作为 `retention` 类证据进入交付审计，
   `acceptedFree` 显式接受「自由但不动」的件。
3. **回放入口收拢**：导航「仿真」段常驻，`run` 可被点名；整机页新增「回放」页；没有 part 的 run 也能钉住。
4. **交付门与核查回合**：核查回合按「设计是否完成」分流（完成就交付、没完成就 defer）；
   交付门提醒不再读回合文本；已解释的警告不再印成 `UNEXPLAINED`。
5. **示例**：登记压水井 304（泵头 + 台架水管），含装配契约、运动与单相流证据。
6. **`$fn` / 网格**：`$fn` 改为默认值；落盘网格在编译边界归一化。
7. **CI 修复（随本版发布）**：tag 工作流取 tag（发布状态判定）、macOS 临时目录 `realpath`
   归一化、Windows 下 `lib/provision.js` 用 `file://` 加载。

## 2. 兼容性

- 工具面只增不删：新增 `cad_check` 的 `retention` 与 `cad_deliver` 的 `invite`，没有改名或删除。
- 项目/契约沿用 0.2.x 的「读旧、拒新」策略（见 [COMPATIBILITY.md](COMPATIBILITY.md)）；没有迁移脚本。
- 升级：按安装页的 npm 路径重装即可；`dsh-cad-doctor` 自检，旧项目无需动作。

## 3. 证据（本仓库实测）

| 检查 | 结果 |
|---|---|
| `tsc --noEmit` | exit 0 |
| `accept-error-copy`（软链 TMPDIR 模拟 macOS `/var`） | 209 / 0（修前 201 / 8） |
| `accept-error-copy`（普通 TMPDIR） | 209 / 0 |
| `accept-docs-consistency` | 93 / 0 |
| `accept-docs-parity` | OK |
| `accept-provision` / `accept-setup` / `accept-bundle-load` | 22 / 0、11 / 0、4 / 0 |
| `accept-cad-all-surfaces` | PASS |
| `npm publish --dry-run --tag latest` | prepublishOnly → prepack → postpack 通过，685 files / 10.8 MB |
| tag CI（ubuntu + macOS + Windows + CadQuery） | 由 `publish` job 前的验收 job 决定，见运行记录 |

## 4. 已知边界

与本版功能相关的已知限制以 [docs/user/preview.md](../user/preview.md) 为准
（视觉签收、示例复现记录、STEP 完整路径、异步 render/sim、面板 UI 大改仍不在本次范围）。

## 5. 回滚

`latest` 指错时先回退 dist-tag，再修代码发下一版：

```bash
npm dist-tag add dsh-cad-harness@0.2.1-preview.2 latest
```

npm 版本不可变；删 git tag 不会下架 npm 上的版本。
