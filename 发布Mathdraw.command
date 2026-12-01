#!/bin/zsh
cd -- "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.cargo/bin:$PATH"
node scripts/release-toolbox.mjs --interactive
result=$?
read '?按回车关闭窗口…'
exit "$result"
