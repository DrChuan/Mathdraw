# Mathtool 数学工具箱

工具箱包含独立的 MathDraw、MathSlides、ProblemManager 和 PaperManager。

## 下载与启动

已发布的安装包见 [GitHub Releases](https://github.com/DrChuan/Mathdraw/releases)。工具箱统一检查更新，四个工具随整套安装包更新。

从源码运行时，在项目根目录双击 `启动数学工具箱.command`（macOS）或 `启动数学工具箱.cmd`（Windows）。

## 开发与发布

- 构建工具箱用 `node scripts/build-toolbox.mjs`。构建依赖、产物路径和自动更新配置见[数学工具箱说明](scripts/README-toolbox.md)。
- 整套工具箱的发布入口为 `发布数学工具箱.command`，Windows 本机构建入口为 `打包数学工具箱Windows.cmd`。
- 四个工具源码都在 [tools](tools/) 下，分别是 [MathDraw](tools/MathDraw/)、[MathSlides](tools/MathSlides/)、[ProblemManager](tools/ProblemManager/) 和 [PaperManager](tools/PaperManager/)。启动器和共用构建入口在 `tools/src` 和 `tools/src-tauri`。
- [项目接续指南](项目接续.md)和[开发文档索引](docs/README.md)整理了源码入口、求解器和构建发布说明。
- 按条件作图的新声明与条件用法见 [曲线与度量说明](按条件作图-曲线与度量.md)。
- 立体混合作图输入参考：[描述式输入](docs/混合作图中文语法说明书.md)、[函数命令速查](docs/混合作图函数命令速查.md)。
