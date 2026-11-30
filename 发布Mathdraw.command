#!/bin/zsh
cd -- "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.cargo/bin:$PATH"
print '数学工具箱发布'
print '1. 构建并签名整套安装包，准备更新清单'
print '2. 发布当前版本的已签名安装包到 GitHub 和 Gitee'
print '0. 取消'
read 'choice?请选择 [1]：'
case "${choice:-1}" in
  1) node scripts/release-toolbox.mjs ;;
  2) node scripts/release-toolbox.mjs --reuse --publish ;;
  0) print '已取消。' ;;
  *) print '无效选项。' ;;
esac
read '?按回车关闭窗口…'
