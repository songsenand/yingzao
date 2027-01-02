# 用户文档覆盖矩阵（0.2.x 线）

> Q5 的「覆盖矩阵」本体。`accept:docs-parity` 会读这张表：每个主题的**中英文件都存在**，
> 且**关键词在两边都出现**；矩阵缺一行、路径不存在或关键词只出现在一边，都算 FAIL。
>
> 截图只校验**引用可解析**（像素是否过期由发版前的人工走查负责）。

| # | 主题 | 中文文件 | 中文关键词 | English file | English keyword |
|---|---|---|---|---|---|
| 1 | 安装 | `docs/user/install.md` | 安装 | `docs/en/user/install.md` | Install |
| 2 | 首件 | `docs/user/what-is-yingzao.md` | 一个例子 | `docs/en/user/what-is-yingzao.md` | example |
| 3 | 验证 | `docs/user/verification.md` | 五层 | `docs/en/user/verification.md` | Five layers |
| 4 | 视口 | `docs/user/preview.md` | 视口 | `docs/en/user/preview.md` | viewport |
| 5 | 剖切 | `docs/user/workflow.md` | 剖切 | `docs/en/user/workflow.md` | section |
| 6 | 装配 | `docs/user/workflow.md` | 装配 | `docs/en/user/workflow.md` | assembly |
| 7 | 测量 | `docs/user/workflow.md` | 测量 | `docs/en/user/workflow.md` | measurement |
| 8 | 导出 | `docs/user/workflow.md` | 导出 | `docs/en/user/workflow.md` | export |
| 9 | 交付 | `docs/user/workflow.md` | 交付 | `docs/en/user/workflow.md` | Deliver |
| 10 | 升级 | `docs/user/install.md` | 升级 | `docs/en/user/install.md` | upgrade |
| 11 | 排障 | `docs/user/troubleshooting.md` | 还是不行 | `docs/en/user/troubleshooting.md` | still |
| 12 | 标准件 | `docs/user/workflow.md` | 标准件 | `docs/en/user/workflow.md` | Standard parts |

## 不在覆盖范围

`docs/user/examples/` 的示例提示词只维护中文版本：示例随工具和流程迭代很快，翻译会迅速过期，因此不建立英文镜像，也不计入本矩阵。英文用户文档链接这些示例时标注 `(Chinese)`；`accept:docs-parity` 只检查顶层 `docs/user/*.md` 与 `docs/en/user/*.md` 的 11 对文件，不递归 `examples/`。

## 中英配对规则

- 文件集**逐一对应**：`docs/user/*.md` 与 `docs/en/user/*.md` 同名同数量；
- 每对文件都有 `#` 标题，`##` 小节数一致（标题文字可以不同）；
- 每对文件的语义版本串集合一致（例如都写 `0.2.2-preview.1`，不出现一边 0.2.1、一边 0.2.2）；
- 每对文件里的图片引用都能解析到真实文件；
- 上表 12 个主题全部有行，关键词两边都出现。
