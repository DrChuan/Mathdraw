# 数学工具箱

双击仓库根目录的「启动数学绘图」脚本打开工具箱。第一次启动或源码有更新时会自动重新构建。工具箱沿用 MathDraw 的版本号。

| 工具 | 功能 | 共用的数据和代码 |
| --- | --- | --- |
| MathDraw | 平面与空间数学绘图 | 绘图文档格式和绘图内核 |
| MathSlides | 课件编辑与放映 | 复用绘图内核。支持导入保存的图稿，也可取用当前已打开的 MathDraw 画板 |
| ProblemManager | 题库、试题篮和试题导出 | 沿用原桌面版的题库数据目录和数据格式 |
| PaperManager | 套卷、训练、复盘和统计 | 与 ProblemManager 使用同一个题库。套卷题目仍可加入总题库 |

每个工具拥有独立的应用进程和图标。macOS 将应用放在工具箱的 `Contents/Helpers`，Windows 安装器将四个可执行文件放在安装目录的 `tools` 中，双击 `.tms` 课件会打开 MathSlides。

在 macOS 或 Windows 执行 `node scripts/build-toolbox.mjs`，产物位于 `产物/toolbox/<版本>/<目标平台>/`。macOS 生成应用和 ZIP，Windows 生成 NSIS 安装器。使用 `--universal` 可生成 macOS 通用版。已有 MathDraw Windows 交叉构建环境的 macOS 也可以执行 `node scripts/build-toolbox.mjs --cross-windows`。脚本生成本地安装包，GitHub 发布由单独流程处理。

ProblemManager 和 PaperManager 直接使用旧版桌面题库的数据目录。若旧版程序正在持有题库写入锁，关闭旧版后即可保存。源码运行时会在首次建立数据副本时查找相邻项目的原题库，也可通过 `PM_PREVIEW_SOURCE` 指定；安装包不包含本机题库。
