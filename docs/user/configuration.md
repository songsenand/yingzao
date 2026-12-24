[English](../en/user/configuration.md) | 中文

# 配置（用户可调项）

| 变量 | 作用 | 默认 |
|---|---|---|
| `CAD_OPENSCAD_BIN` | 指定你自己装的 OpenSCAD 可执行文件 | 系统 2025.06+ 优先，否则用插件下载的快照 |
| `CAD_OPENSCAD_MIRROR` | 覆盖 OpenSCAD 下载镜像地址（内网/区域镜像） | 官方源优先，OSS 兜底 |
| `CAD_OPENSCAD_ARCHIVE` | 本地离线归档，等同 `--from`，完全不走网络 | — |
| `DSH_CAD_PYTHON` | `auto` / `eager` / `off` / `system`——Python 运行时的供给策略；`system` 要求 CPython **3.13** | `auto` |
| `DSH_CAD_PYTHON_ARCHIVE` | 本地 PBS 归档，等同 `--from-python`；解释器不走网络（按锁 sha256 校验），依赖仍需 pip 索引/缓存 | — |
| `DSH_CAD_PYTHON_MIRROR` | 覆盖 PBS 下载镜像（默认 npmmirror 优先，GitHub 兜底） | npmmirror |
| `DSH_CAD_IMAGE_WINDOW` | 置 `1` 时，让**没有预设名**的会话（如 headless）也套用营造模式的 24 张图片窗口；普通会话不受影响 | 关（营造模式会话本身已有 24 张窗口） |

全部环境变量与诊断开关（含内部调试项）见 [DESIGN.md §32](../../DESIGN.md)；这里只列用户日常会碰到的几个。

## 常见组合

- **网络慢/首次启动想省时间**：`DSH_CAD_PYTHON=eager`，启动时后台预热运行时；`dsh-cad-setup` 默认已准备。
- **机器上已有 Python 3.13**：`DSH_CAD_PYTHON=system`，用系统解释器建 venv，依赖仍按锁定版本安装；
  3.12/3.14 会被拒绝（锁只有 cp313 轮子）。
- **解释器离线**：`DSH_CAD_PYTHON_ARCHIVE` 指向本地 PBS 归档（21–34MB，按锁校验），配合 `--python=auto`；Python 依赖仍需 pip 索引或本地缓存。
- **长会话被上游以图片过多拒绝**：确认会话用的是营造模式（预设自带 24 张窗口）；headless 等没有预设名的会话设 `DSH_CAD_IMAGE_WINDOW=1`，让同一窗口生效。
- **内网 / 离线装 OpenSCAD**：`CAD_OPENSCAD_MIRROR` 指向内网镜像，或 `CAD_OPENSCAD_ARCHIVE` 指向本地归档；两者都按固定 sha256 校验。
