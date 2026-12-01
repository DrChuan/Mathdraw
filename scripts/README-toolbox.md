# 数学工具箱

双击仓库根目录的「启动数学绘图」脚本打开工具箱。第一次启动或源码有更新时会自动重新构建。工具箱沿用 MathDraw 的版本号。

| 工具 | 功能 | 共用的数据和代码 |
| --- | --- | --- |
| MathDraw | 平面与空间数学绘图 | 绘图文档格式和绘图内核 |
| MathSlides | 课件编辑与放映 | 复用绘图内核。支持导入保存的图稿，也可取用当前已打开的 MathDraw 画板 |
| ProblemManager | 题库、试题篮和试题导出 | 沿用原桌面版的题库数据目录和数据格式 |
| PaperManager | 套卷、训练、复盘和统计 | 与 ProblemManager 使用同一个题库。套卷题目仍可加入总题库 |

源码位于 `tools/MathDraw`、`tools/MathSlides`、`tools/ProblemManager` 和 `tools/PaperManager`。在仓库根目录执行 `npm --prefix tools ci` 安装共用的前端依赖。

在 PaperManager 的「自由训练」中选中一条记录，点击「绑定试卷…」并选择目标试卷。绑定后可在目标试卷的「做题记录」中查看，目标的既有记录一并保留。选中试卷后可将它移入垃圾箱。在左侧「垃圾箱」中可恢复试卷，或确认彻底删除。

每个工具拥有独立的应用进程和图标。macOS 将应用放在工具箱的 `Contents/Helpers`，Windows 安装器将四个可执行文件放在安装目录的 `tools` 中，双击 `.tms` 课件会打开 MathSlides。

在 macOS 或 Windows 执行 `node scripts/build-toolbox.mjs`，产物位于 `产物/toolbox/<版本>/<目标平台>/`。macOS 生成应用和 ZIP，Windows 生成 NSIS 安装器。使用 `--universal` 可生成 macOS 通用版。已有 MathDraw Windows 交叉构建环境的 macOS 也可以执行 `node scripts/build-toolbox.mjs --cross-windows`。脚本生成本地安装包，GitHub 发布由单独流程处理。

ProblemManager 和 PaperManager 直接使用旧版桌面题库的数据目录。若旧版程序正在持有题库写入锁，关闭旧版后即可保存。源码运行时会在首次建立数据副本时查找相邻项目的原题库，也可通过 `PM_PREVIEW_SOURCE` 指定；安装包不包含本机题库。


启动器菜单「设置 → 修改工具箱名称」可同时改窗口标题和首页标题。名称保存在用户配置目录的 `launcher-preferences.json`，更新安装包时沿用。

## 整套更新

启动器在打开时联网检查，可在「更新 → 检查更新」手动检查。四个工具共用工具箱版本，只通过启动器更新。请在安装前保存并退出所有子工具。启动器会校验更新包的签名、版本和名称，然后安装包含四个工具的整套包。

在 Mac 上双击「发布Mathdraw.command」，选择升级第几位版本号，填写可选的更新说明，然后确认一次。脚本自动升总版本、构建并签名 macOS 通用包和 Windows x64 安装器，再发布到 GitHub 和 Gitee。发布中断时，再双击脚本可继续同一版本。准备好的签名包会复用。

产物位于 `产物/toolbox/<版本>/release/`。本机复用原有更新签名密钥，也可通过 `TAURI_SIGNING_PRIVATE_KEY_PATH` 或 `TAURI_SIGNING_PRIVATE_KEY` 指定密钥。GitHub 使用 `toolbox-v<版本>` 标签，Gitee 镜像使用独立的 `latest-toolbox.json`。尚无启动器更新入口的旧安装需要先手动换装一次。

仅准备本地签名包时，可运行 `node scripts/release-toolbox.mjs`。已有签名包且需单独发布时，可运行 `node scripts/release-toolbox.mjs --reuse --publish`。
