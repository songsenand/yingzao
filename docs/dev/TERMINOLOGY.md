# 术语与动作表（2026-12-18）

本文件是当前用户可见命名与动作 key 的唯一说明。旧决策记录、已发布版本的 release notes
保留历史原文，不按本表回改。

> **2026-12-19 侧栏重做已落地**：四段区域、项目 / 对象两个选择器和五个详情页签见 §1.1。
> 三视图图片导出的投影制式 / 拼版方式和整机打包粒度仍待确认（见 VIEWPORT-CHROME §11.3）。

## 1. 页面 / 功能名

| 概念 | 中文 | English | 不再使用 / 限制 |
|---|---|---|---|
| 整机 3D 页 | 整机演示 | Machine demo | 整机预览（作为页面名 / 截图标题） |
| 契约与装配页 | 契约和装配 | Contract & assembly | 契约（单独作为页面名）、装配视图（作为页面名） |
| 时域仿真视图 | 功能仿真 / 整机仿真 | Functional simulation / Whole-machine simulation | 回放（作为页面 / 页签名；保留为动作说明时可写“仿真回放”）；功能仿真覆盖部分几何节点并标 `n/N`，整机仿真须覆盖清单全部几何零件 |
| 运行证据页 | 证据 | Evidence | — |
| 导出页 | 导出 | Export | — |
| 帮助页 | 用法 | How to use | — |
| 装配检查对象 | 装配契约；检查报告叫装配清单检查 | assembly contract; manifest check | — |
| 零件台里的装配区域 | 装配台 | Assembly table | 不改名「零件台」；装配台是场地右上角的正方形，面积占整个场地（零件排布区+装配台）的 1/7（可调 1/6–1/8） |

`回放` 只描述播放这件事（如“仿真回放”“回放”按钮语义），不再作为页面 / 页签的名字。

机器页 / 零件页 / 运行页下方的阅读页签为 `概览` / `关系` / `证据` / `导出` / `用法`
（未登记文件页保留 `概览` / `用法`）。`功能仿真` / `整机仿真` 只通过顶部导航进入（进入后下方仍
显示各自的运行列表与上方运行选择器），不再有同名下方按钮。

### 1.1 侧栏区域、选择器与页签（2026-12-19 落地）

| 概念 | 中文 | English | 说明 / 不再使用 |
|---|---|---|---|
| 纵向第一段 | 选择栏 | Selection bar | 固定高度；只放项目选择器（下拉）和对象选择器（面包屑按钮，点开导航浮层）；待关注入口作为 chip |
| 第一级选择器 | 项目选择器 | Project selector | 选项是包含 `cad-data/` 的项目；不再使用「子项目选择器」「语料选择器」 |
| 第二级选择器 | 对象选择器 | Object selector | 显示当前对象的面包屑按钮；点开导航浮层（搜索 / 最近 / 机器 / 零件 / 运行 / 已注销 / 未登记 / 版本）；机器段提供 `整机演示` / `契约和装配` / `功能仿真` / `整机仿真`；不再用「零件选择器」作为总称 |
| 容器 | 会话工作区 | Session workspace | 插件运行的工作目录，不是选择器单位 |
| 项目数据 | 项目语料 | project corpus | 项目内的 `cad-data/`，是内部/文档术语，不作为界面标签 |
| 纵向第二段 | 视口 | Viewport | 唯一弹性区域；视口左/右工具列与反馈行都在视口内 |
| 视口左右列 | 视口左工具列 / 视口右工具列 | Viewport tool rails | 用户文档不再用「左 rail / 右 rail」；实现/历史文档可保留 |
| 视口底边提示 | 反馈行 | Feedback line | 测量 / 壁厚 / 剖切等模式提示；固定高度，不占第五个纵向区域 |
| 纵向第三段 | 详情区 | Details | 由「页签栏 + 详情正文」组成 |
| 页签条 | 页签栏 | Tab bar | 固定高度；只切换正文，不改视口 |
| 正文 | 详情正文 | Details body | 内部滚动，可拖拽/展开 |
| 纵向第四段 | 状态栏 | Status bar | 固定单行；旧称「状态带」已退役 |
| 详情页签 | 概览 / 关系 / 证据 / 导出 / 用法 | Overview / Relations / Evidence / Export / Usage | 机器 / 零件 / 运行页统一使用；内容见 VIEWPORT-CHROME §11 |
| 关系页签内分区 | 邻居 | Neighbors | 只作为「关系」页签里的分区名，不是页签总名 |
| 导出项 | 三视图图片 | Three-view images | 待实现：top / front / side 正交渲染图片（可附 iso）；不是「工程三视图 / 工程图」，后者不在当前范围 |

界面层级固定为：**项目（会话工作区下的一个含 `cad-data/` 的目录）→ 对象（零件 / 装配体 / 整机）**。
`会话工作区` 只是容器，不出现在选择器里；`项目` 是第一级下拉，`对象` 是第二级面包屑按钮。版本 / 运行、
机器视图、零件与运行都在对象选择器打开的同一个导航浮层里选择，不占选择栏控件；功能仿真 / 整机仿真的运行选择器
放在视口内。

**默认对象**：项目有可用的整机预览（至少一个已固定且未注销的机器节点）时，首次打开停在 `整机演示`；
没有整机预览时保持第一个活跃零件的原有默认。深链 `?t=`、最近记录和 agent 目标优先于默认。

## 2. 视图模式与动作

- 视图模式：`整机演示`（3D 整机）、`爆炸`（整机内的开关）、`装配演示`（契约和装配页内的
  动画；工具栏按钮仍叫 `装配`，在有装配检查的舞台里作为进入 / 返回开关）。
- 分层装配术语：`组件`（manifest 里的子装配节点）、`装配范围`（连续总装 / 整机（组件间） /
  组件：<名>）、`局部装配台`（组件内部先独立装配的台面）、`装配步骤树`（可展开组件内部真实
  步骤）、`装配步骤组`（契约零件台按步骤分组的列表，标题 `N 组 / M 件`）。无逐层数据的旧报告
  标 `旧报告回退`，不伪造组件层级或内部步骤。
- 操控可达性术语：`operatorAccess`（manifest 顶层声明的手动操控件可达性）、`握柄净空`（握柄
  圆柱外的同轴环形体）、`前臂通道`（从握持中心朝外部延伸到整机包络外、减握柄的圆柱通道）、
  `操控可达性检查`（`check_assembly` 的 `operatorAccess[]` 结果）。它独立于 `运动干涉`，
  不使用人体模型。
- 视口通用动作：`截图`（发给会话）、`存图`（下载 PNG）、`视图`、`背景`、`零件`。
- 能力工具：`标注`、`测量`、`壁厚`、`剖切`、`热力图`、`爆炸`、`装配`。
- 仿真动作：`分析`（曲线 / 关键帧，视口内浮层）、`导出`（详情区「导出」页签里用 GIF / WebM 下拉加导出动作；视口功能条不放导出控件）。

动作 id 是唯一的：“截图” = `shot.send`，“存图” = `shot.save`，“分析” = `analysis`。
对应关系在 `src/client/viewport-actions.ts`，label / title 在 `src/client/i18n.ts`
的 `action.*`。`playback.saveShot`、`playback.more`、`ui.tool.screenshot`、
`ui.tool.shotTitle`、`bench.shot` 等重复文案 key 已删除；不要再为同一个动作新造 namespace。

## 3. 文件 / 截图说明

- 文件名的动作段使用英文 slug：`shot`（图片）、`playback`（动画）。
- 截图保存由 `src/client/capture.ts` 的 `downloadCanvasPng` 生成：
  `subject_action_timestamp.png`；动画由 `downloadAnimation` 复用 `captureStamp()` 和
  `downloadName`。subject 可以包含零件显示名，动作段不跟 UI 语言变化。
- 会话里的截图说明仍由 `shot-caption.ts` 生成，使用同一套对象名（版本 / 运行 / 帧），
  不再由各个视图自己拼一套文案。

## 4. 已退役的 key / 占位词

下列旧 key 已不存在，出现即视为回归：

- `playback.more`、`playback.saveShot`、`playback.saveShotTitle`
- `playback.exportGif`、`playback.exportVideo`、`playback.exporting`、`playback.shot`
- `ui.tool.screenshot`、`ui.tool.shotTitle`
- `bench.shot`
- `ui.machine.backToPreview`、`ui.machine.backToPreviewTitle`
- `ui.machine.assemblyHint`、`ui.nav.machineAssembly`

下列旧文案也不应再出现在当前用户可见页面 / 提示里：

- `整机预览`（页面 / 截图标题；历史文档例外）
- `回放` 作为页面 / 页签的名字
- `data-playback-more`（旧的通用“更多”折叠）

## 5. 检查与维护

- `scripts/accept-terminology.mjs` 校验页面名、action key、退役 key 和 action 注册表。
- `scripts/accept-i18n.mjs` 校验中英 key 集合一致；`scripts/accept-ui-i18n.mjs` 禁止
  UI 代码里出现裸中文（zh 字典是唯一来源）。
- 新增动作时先登记 id 和 label / title，再在视图里引用；不要先写死一个按钮文案。
- 改页名时同步检查：导航、页签、空状态、tooltip、截图 caption、README / DESIGN /
  docs 用户文档；历史 DECISION-LOG 不回改。
