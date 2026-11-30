import { execFileSync } from "node:child_process";
import { resolve, join } from "node:path";

const args = process.argv.slice(2);
const root = resolve(import.meta.dirname, "..");
const run = (script, ...options) => execFileSync(process.execPath,
  [join(import.meta.dirname, script), ...options], { cwd: root, stdio: "inherit" });

if (!args.includes("--reuse")) {
  if (process.platform !== "darwin") throw new Error("整套发布请在 macOS 构建机运行。已有签名包时可用 --reuse。");
  run("build-toolbox.mjs", "--universal", "--signed");
  run("build-toolbox.mjs", "--cross-windows", "--signed");
}
run("publish-toolbox.mjs", ...args.map(arg => arg === "--reuse" ? "--prepared" : arg));
