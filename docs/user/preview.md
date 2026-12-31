[English](../en/user/preview.md) | 中文

# 0.2.1-preview.3 版本说明

> **已发布（2026-12-06）**：npm 的 `latest` 就是 0.2.1-preview.3（0.2.0 不单独发布）。
> 装已发布版按安装页的 npm 路径；tarball 文件名以发布页为准。
>
> 本页是 preview.3 的发布说明；界面标签与位置按该版本描述，后续代码已调整
> （例如回放导出移到详情区「导出」页签，仿真入口改为「功能仿真」/「整机仿真」）。
> 当前界面见 [面板与视口](panel.md)。

> **这是准生产基线，不是认证/放行系统。** 它已经能装、能自检、能验证、能交付，但不承诺
> 工业级公差、认证精度或长期支持。请把它当"可用的实验仪器"，不是"合格证"。

## 相对 0.2.1-preview.2 的变化

- **注意力管理**：模型可以用 `@pNNN` 点名零件、把一条记录「钉」到某个版本（`cad_deliver invite`）；面板多出「待关注」条与回合尾小条，点一下就在视口或面板里定位到那条记录；重复提醒会去重，已读随版本失效。方案见 [DECISION-LOG](../DECISION-LOG.md) 2026-12-04/05。
- **装配可装入性（retention）**：`cad_check` 新增 `retention`——按声明的拆卸序列检查零件能不能真的取出（封闭腔、被能脱出的件挡住的不算保持）；结论进契约、交付审计与 `verify`/`claim`/`run` 证据，`acceptedFree` 可显式接受"自由但不动"的件。
- **回放入口收拢**：导航「仿真」段常驻，`run` 可以被点名；整机页新增「回放」页，列出全部回放类运行，点行即在原视口播放。没有 part 的运行也能被钉住。
- **交付门与核查回合**：核查回合有了"设计是否完成"的分支（完成就交付，没完成就 defer）；交付门提醒不再读回合文本；已解释的警告不再印成 UNEXPLAINED。
- **压水井 304 示例**：泵头 + 台架水管，带装配契约、运动与单相流证据。
- **`$fn` 与网格**：`$fn` 改为默认值，落盘网格在编译边界归一化。

## 这一版有什么

- 自然语言 → OpenSCAD 或 CadQuery 零件 → 编译、渲染、版本库；
- 模型调用面从当时的 47 个旧工具收成 **9 个作业面**（`cad_session`/`cad_part`/`cad_assembly`/
  `cad_check`/`cad_simulate`/`cad_inspect`/`cad_see`/`cad_python`/`cad_deliver`），
  参数按 `action` 展开；
- 标准件目录 v0：99 个规范件，预生成 STEP/STL（fit / visual 两档），随包分发；用
  `cad_part` (`action: "library"`) 的 `list` / `get` / `import` 访问：显示始终用 visual；import 默认 fit，也可显式选 visual 供仿真/检查/交付使用，
  详见 [标准件目录](../llm/library.md)；这与可选的 BOSL2 建模库不是一回事；
- 五层验证：几何 / 装配 / 刚体与机构 / 流体 / 工艺；
- **生成前门禁**：`cad_part generate` 的 `dryRun` 只编译 + 测量、不落版本；`preflight` 只在网格闭合且单实体时写版本（薄壁只警告）；
- **扫掠筛查与配合包络**：`cad_check` 的 `sweep` 按声明的关节行程先找嫌疑；转动副可声明 `overlapEnvelope` / `fit`，motion 支持 `gear` 比率；
- **悬垂是支撑成本**：默认只报 finding，工艺档案显式 `overhangDeg.hard: true` 才降为 `difficult`；
- **面板**：热力图可切换 融合风险 / 壁厚 / 悬垂 / von Mises；配色跟随宿主亮/暗主题；
- **测量四族 + 历史**：距离 / 三点角度 / 剖面面积 / 孔径，条目可改名、可删除、随截图说明带走；
- **标注框**：在视口中拖框圈出问题区域；每个框内侧角上有 `×` 删掉这一个，框多于一个时视口下方才出现「清除全部 N」；`复原` 也会清掉全部框；
- **测量与壁厚读数**：读数和标注框一样贴在模型上，读数旁自带 `×` 就地清除；视口下方不再重复数值或「清除测量 / 清除壁厚」按钮；多条测量历史仍各自带删除；**壁厚沿点击面的表面法向穿入材料测量**（与相机角度无关，不是视线斜穿的长度；法向没有对面时不报数）；
- **视口导航**：「视图」菜单给前/后/左/右/顶/底 + 等轴，透视↔正交，复原/Home；装配预览可逐件显隐/隔离/高亮；
- **审计视图**：机器页直接回答"哪一步还没跑"，点一行跳到对应的运行或版本；
- **检查可重跑**：制造/装配一键重跑，应力可重放（版本钉到当前版）；旧运行没存参数的会如实拒绝并写明缺什么；
- **流体进度与取消**：长跑显示已跑/总步数，取消会终止求解进程；短粗件的流轴改由内腔决定；
- **BOM CSV**：七列（零件名/版本/数量/材料/工艺/来源/库存编号），未确认工艺会标出来；
- **零件注销**：废弃的一半可以注销（第三态，可恢复）；默认一次密封契约 revision 清掉对应装配节点，面板折叠「已注销」，preflight/审计不再要求它；
- **交付门控**：CAD 文件只能从导出和 `cad_deliver` 的 `present` 两个出口出去；`present` 按 `{versionId, format}` 由插件生成文件并写 sha256 凭证，core `present` 的任意 CAD 路径会被拒绝。硬阻断是 `blocked`，软项进 `warnings`（`difficult` 只是 warning 标签）；**有 warning 必须先用 `evidence-exceptions.json` 的 `finding` + `reason` + `expiresAt` 解释，否则不交付**；通过时留下交付凭证；
- **注意力与回放**：聊天里的 `@pNNN` 直接定位零件；`cad_deliver invite` 把记录钉到版本；整机页「回放」列出全部回放类运行，点行即在原视口播放。
- **装配可装入性**：`cad_check` 的 `retention` 按拆卸序列判断零件能不能真的取出，结论进契约与交付审计。
- **示例**：新增缝纫旋梭与三速后拨（各含 CadQuery 变体）；按“进新退旧”，3 个旧示例移到历史表，目录与语料仍保留；
- 装配契约（BOM + ICD）、交付审计、证据 CLI；
- **整机爆炸视图**：记住上次的开关与百分比，重开预览保持原状态。
- 回放导出：运动回放的工具栏有 **GIF** 和 **WebM** 两个按钮，按**当前视角**导出整段轨迹（浏览器内完成，不上传）；GIF 用自带的 256 色调色板编码器。
- 截图去处：**截图** 把当前帧（含标注框）直接插入当前会话的输入框（待发送）；**存图** 把同一张图存成 PNG 下载。输入框正在提交或不可用时才退回截图对话框。
- 截图的自动说明（**相机姿态** `eye/target/up`、fov、投影、宽高比，真实剖切平面；整机/回放还有隐藏、隔离、爆炸状态）随图插入输入框、可编辑。回退对话框里的 **复制视角调用** 会复制一条可直接粘贴的 `cad_see` 调用（零件版本用 `render`，整机静图用 `assembly`），按同一视角/显隐/爆炸状态重渲染。
- 风险标注导出：交付审计被 blocked 时仍可导出，但会弹窗确认、文件名带 `_UNVERIFIED`、
  并在项目 `exports/<id>/` 留下 manifest 与 findings；
- 环境自检：`dsh-cad-doctor` 一条命令区分"没装好 / 没配好 / 项目坏了 / 能力缺包"。

## 安装

见 [安装与首次准备](install.md)。最小路径：

```bash
dsh plugin --profile <profile> add dsh-cad-harness   # npm；离线可用 tarball，见安装页
npx dsh-cad-setup                 # 写入预设 + 准备 Python/OpenSCAD
npx dsh-cad-backend --show        # 查看当前内核/编译后端
npx dsh-cad-doctor                # kind=ok，或有解释的 degraded
npx dsh-cad-verify <project> --advisory  # 六行证据报告（只读）
# 重启 dsh
```

`setup` 先写预设，再准备 Python 运行时和 OpenSCAD：系统已有 2025.06+ 就直接用，否则下载固定版本
（官方快照优先，OSS 镜像兜底）。2021.01 可跑但 `doctor` 报 degraded。插件不随包分发 OpenSCAD，
也不要求它必须是唯一后端——本版提供 OpenSCAD 与 CadQuery；CadQuery pack 约 1.6 GiB，属于后装
（`npx dsh-cad-provision --cadquery`），FreeCAD 仍显示为 planned、不可选。

## 已知边界

- **审批/回滚**：可以浏览、钉住、对比版本。Agent 可以提议回退，你在面板里批准后生成新版本；没有独立的“版本审批 / 签核”流程。
- **Python 运行时**：首次使用会下载约 350MB，可能需要几分钟；断网会失败并给出下一步。
- **BOSL2**：可选 OpenSCAD 建模库；使用它的螺纹/齿轮/螺丝模块时需要，缺失时报告会说明，不会静默产出空几何。
- **内核**：OpenSCAD + 可选 CadQuery；一个项目一个作者内核，旧版本按自身 pin 不变；OpenSCAD 仍是渲染/导出常驻依赖。
- **长任务**：后台编译 job 已有 submit/status/cancel/timeout/重启恢复；面板发起的流体长跑有进度与取消；渲染、运动/物理/应力仿真仍同步，超时会被报告，不会被当成通过。
- **英文界面**：客户端可见文案已全部走 i18n（zh/en 同 key，`accept:ui-i18n` 校验字面量），
  深层面板也已英文化（0.2.x 起）。host 的模型侧工具输出/诊断仍是中文。
- **英文文档**：英文用户文档已全套（README、install、preview、limits、workflow、verification、configuration、troubleshooting、advanced），HARNESS 也有英文版；`docs/llm` 也有英文版；`docs/dev` 暂时中文。
- **导出**：`_UNVERIFIED` 是提示，不是安全边界；改名不会改变 manifest 里的判定。`difficult` 导出会弹一次警告，但文件名不变。
- **schema/迁移**：旧项目可开；未知的新 schemaVersion 会被 `doctor` 拒绝；没有自动迁移器，迁移前必须备份。
- **CI**：GitHub Actions 已按“快检 / 夜间全量 / tag 发布门”分档运行；tag 前会跑 Ubuntu+macOS 全量、Windows smoke 与 CadQuery pack。本机只实跑 Linux。
- **示例展示**：当前示例按“进新退旧”维护；移到历史表的示例保留目录、语料与证据，只是不再作为当前示例展示。
- **0.2.1 线仍未完成的项**（不进本次门禁）：视觉签收、示例复现记录、STEP 完整路径、异步 render/sim、面板 UI 大改（0.3.0）；视口点选已延后。

## 怎么报告问题

请附上：

1. `npx dsh-cad-doctor --json` 的输出（或至少 `kind` 与失败项）；
2. 操作系统、dsh 版本、OpenSCAD 版本；
3. 复现步骤（哪句话、哪个按钮）；
4. 原始报错文本，不要只写"失败了"。

## 数据放在哪

- 项目语料：项目目录下 `cad-data/`（版本、运行、导出记录 `exports/`）；
- 运行时：`$DSH_HOME/cad/runtime/`；
- 内核/编译后端选择：`$DSH_HOME/cad/backend.json`；
- 卸载插件不会删除项目语料；删项目目录才会删语料，请先备份。

## 这一版之后

下一版按 `0.2.2-preview.1` 准备（尚未发版）。当前优先级见
[`docs/dev/TODO.md`](../dev/TODO.md)；中远期包括装配 v2、判据标定、示例语料重跑与第三个引擎评估。
