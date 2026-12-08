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

## 云同步

在工具箱点「云同步」，填写私有腾讯云 COS 桶的全名、地域、专用前缀和访问密钥。两个人可使用同一个桶，但应各用一套 CAM 子用户密钥、一个不同的前缀。给每个人的凭据只授权其前缀内的列举（GetBucket）、读取（GetObject）和上传（PutObject）。一个人换电脑使用时，填写自己的同一组桶和前缀。SecretKey 由系统凭据库保存。

- ProblemManager 和 PaperManager 打开后自动同步，本机保存题目、试卷和训练记录后会自动提交，导航栏显示实际同步状态和上次成功时间。空闲时只检查版本列表，发现新版本才同步资料。同一账户换电脑时，首次打开会直接采用该资料库最早上传一方的云端版本，并为不同的本机资料保留一份接入前快照。两台已接入的设备都修改了同一份资料时，导航栏仍会提供手动处理入口。
- MathDraw 的「文件」菜单提供「保存到本地」「保存到云端」和「查看云端绘图」。云端目录支持拖动调整层级、重命名、删除和缩略图预览。MathSlides 继续使用课件窗口里的「云同步」。
- 同一个 COS 桶里的账户连接后会自动登记并出现在分享列表中。有待接收的分享时，工具才显示「接收」按钮。
- 如果账号权限按前缀隔离，请保留各自私有目录的权限，并给每个账号补充共享目录 `_mathtool-members/v1/` 的 `GetBucket` 列举权限，以及自己登记文件的 `PutObject` 权限。例如 `mathtool/chuan` 只需要能写 `_mathtool-members/v1/mathtool/chuan.json`。分享还需要发送方能写其他账户的收件目录。例如 `mathtool/chuan` 向 `mathtool/friend` 发送时，允许写 `mathtool/friend/mathtool-v1/incoming/<模块>/mathtool/chuan/*`。模块为 `draw`、`slides`、`problems`、`papers`。

## MathDraw 网页编辑器

- 在项目根目录运行 `npm --prefix tools run drawing:web:dev`，打开终端显示的本地地址。
- 运行 `npm --prefix tools run drawing:web:build` 生成 `tools/MathDraw/web/dist`。将目录内的所有文件部署到 HTTPS 静态站点，首页是 `index.html`。
- 网页沿用平面、立体、表达式和条件作图编辑器。保存时下载 `.mathdraw.json`，草稿保存在当前浏览器。网页使用浏览器字体和图片导出；桌面云目录和题干截图识别需要服务接口。
- 如需上传单个文件，完成网页构建后运行 `node tools/MathDraw/web/pack-single-html.mjs "产物/MathDraw-热铁盒/index.html"`。生成的 HTML 包含脚本、样式、字体和求解线程，可单独上传为站点首页。
