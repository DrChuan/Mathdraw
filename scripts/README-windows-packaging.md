# Windows 工具箱打包

在 Windows 双击仓库根目录的「打包数学工具箱Windows.cmd」，或在终端运行：

```powershell
node scripts/build-toolbox.mjs
```

安装器打包启动器及四个子工具，版本来自主工程的 Tauri 配置。构建需要 Node.js、Rust、MSVC 和 Windows SDK。首次启动应用需要 WebView2，安装器会按配置处理运行时。

添加 `--signed` 可生成用于整套工具箱更新的签名。macOS 构建机也可使用 `--cross-windows --signed` 生成 Windows x64 安装器。发布方式见[工具箱打包说明](README-toolbox.md)。
