import { execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { checkGitee } from "./gitee-release.mjs";
import { listGithubReleases } from "./github-release.mjs";

const args = process.argv.slice(2);
const root = resolve(import.meta.dirname, "..");
const repo = "DrChuan/Mathdraw";
const cache = join(root, ".build-cache");
const pending = join(cache, "toolbox-release-pending.json");
const lockPath = join(cache, "toolbox-release.lock");
const app = join(root, "tools");
const readJson = path => JSON.parse(readFileSync(path, "utf8"));
const run = (script, ...options) => execFileSync(process.execPath,
  [join(import.meta.dirname, script), ...options], { cwd: root, stdio: "inherit" });

function buildPackages() {
  if (process.platform !== "darwin") throw new Error("整套构建请在 macOS 构建机运行。");
  run("build-toolbox.mjs", "--universal", "--signed");
  run("build-toolbox.mjs", "--cross-windows", "--signed");
}

const isVersion = value => typeof value === "string" && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)
  && value.split(".").every(part => Number.isSafeInteger(Number(part)));
const parts = version => version.split(".").map(Number);

function higher(a, b) {
  const x = parts(a), y = parts(b);
  return (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) > 0;
}

function bump(version, index) {
  return parts(version).map((part, i) => i < index ? part : i === index ? part + 1 : 0).join(".");
}

function switchVersion(from, to) {
  const original = new Map();
  const changed = new Map();
  const plan = (relative, transform) => {
    const path = join(app, relative);
    const text = readFileSync(path, "utf8");
    original.set(path, text);
    changed.set(path, transform(text));
  };
  for (const relative of ["src-tauri/tauri.conf.json", "package.json", "package-lock.json"]) {
    plan(relative, text => {
      const config = JSON.parse(text);
      if (![from, to].includes(config.version)) throw new Error(`${relative} 的版本不属于本次发布`);
      config.version = to;
      if (relative === "package-lock.json") {
        if (![from, to].includes(config.packages?.[""]?.version)) throw new Error("package-lock 根包版本不一致");
        config.packages[""].version = to;
      }
      return JSON.stringify(config, null, 2) + "\n";
    });
  }
  plan("src-tauri/Cargo.toml", text => {
    const pkg = text.match(/\[package\][\s\S]*?(?=\n\[|$)/)?.[0];
    const version = `version = "${from}"`;
    if (pkg?.includes(`version = "${to}"`)) return text;
    if (!pkg?.includes(version)) throw new Error("Cargo.toml 版本不一致");
    return text.replace(pkg, pkg.replace(version, `version = "${to}"`));
  });
  plan("src-tauri/Cargo.lock", text => {
    const pkg = `name = "mindgrove"\nversion = "${from}"`;
    if (text.includes(`name = "mindgrove"\nversion = "${to}"`)) return text;
    if (!text.includes(pkg)) throw new Error("Cargo.lock 版本不一致");
    return text.replace(pkg, `name = "mindgrove"\nversion = "${to}"`);
  });
  try {
    for (const [path, text] of changed) if (text !== original.get(path)) writeFileSync(path, text);
  } catch (error) {
    for (const [path, text] of original) writeFileSync(path, text);
    throw error;
  }
}

function checkpoint(state) {
  const file = `${pending}.${process.pid}.tmp`;
  try {
    writeFileSync(file, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
    renameSync(file, pending);
  } finally {
    rmSync(file, { force: true });
  }
}

async function preflight({ version, prepared }, resume) {
  if (!prepared) {
    if (process.platform !== "darwin") throw new Error("整套构建请在 macOS 构建机运行。");
    if (!process.env.TAURI_SIGNING_PRIVATE_KEY && !process.env.TAURI_SIGNING_PRIVATE_KEY_PATH
      && !existsSync(join(cache, "signing/mathdraw.key"))) {
      throw new Error("找不到工具箱更新签名密钥");
    }
  }
  try {
    execFileSync("gh", ["auth", "status", "--hostname", "github.com"], { stdio: "ignore" });
  } catch {
    throw new Error("GitHub 发布需要已登录的 gh。请先运行 gh auth login。");
  }
  const releases = listGithubReleases(repo);
  const tag = `toolbox-v${version}`;
  if (releases.some(release => !release.draft && !release.prerelease
    && release.tag_name.startsWith("toolbox-v")
    && isVersion(release.tag_name.slice(9)) && higher(release.tag_name.slice(9), version))) {
    throw new Error("GitHub 已有更高的工具箱版本，请先同步总版本");
  }
  const existing = releases.find(release => release.tag_name === tag);
  if (existing && (!resume || (!existing.draft && !prepared))) {
    throw new Error(`工具箱版本 ${version} 已有发布记录，不能重新构建覆盖`);
  }
  await checkGitee();
}

async function interactiveRelease() {
  if (!existsSync(join(app, "src-tauri/tauri.toolbox.conf.json"))) throw new Error("找不到工具箱源码");
  if (!process.stdin.isTTY) throw new Error("请双击「发布Mathdraw.command」，在终端中选择版本");
  mkdirSync(cache, { recursive: true });
  let lock;
  let rl;
  try {
    try {
      lock = openSync(lockPath, "wx", 0o600);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const pid = Number(readFileSync(lockPath, "utf8").trim());
      let stale = false;
      if (Number.isSafeInteger(pid) && pid > 0) {
        try { process.kill(pid, 0); } catch (error) { stale = error.code === "ESRCH"; }
      }
      if (!stale) throw new Error("另一个工具箱发布正在运行");
      rmSync(lockPath);
      lock = openSync(lockPath, "wx", 0o600);
    }
    writeFileSync(lock, String(process.pid));
    const current = readJson(join(app, "src-tauri/tauri.conf.json")).version;
    if (!isVersion(current)) throw new Error("工具箱版本必须是三段数字");
    rl = createInterface({ input: process.stdin, output: process.stdout });
    console.log(`数学工具箱一键发布 · 当前版本 ${current} · macOS 通用版 + Windows x64`);
    const resume = existsSync(pending);
    let state;
    if (resume) {
      state = readJson(pending);
      if (!isVersion(state.from) || !isVersion(state.version) || ![state.from, state.version].includes(current)) {
        throw new Error("待发布版本与当前版本不符，请先核对发布记录");
      }
      const choice = (await rl.question(`有未完成的 ${state.version} 发布。Enter 继续，输入 0 取消：`)).trim();
      if (choice) return;
    } else {
      const versions = [0, 1, 2].map(index => bump(current, index));
      console.log(`1. 第一位 → ${versions[0]}\n2. 第二位 → ${versions[1]}\n3. 第三位 → ${versions[2]}\n0. 取消`);
      const choice = (await rl.question("选择升级哪一位 [3]：")).trim() || "3";
      if (choice === "0") return;
      if (!["1", "2", "3"].includes(choice)) throw new Error("请输入 1、2、3 或 0");
      const version = versions[Number(choice) - 1];
      const notes = (await rl.question("更新说明（可留空）：")).trim() || `数学工具箱 ${version}。四个工具随工具箱一起更新。`;
      const answer = (await rl.question(`构建、签名并公开发布工具箱 ${version} 到 GitHub 和 Gitee？[y/N]：`)).trim().toLowerCase();
      if (answer !== "y" && answer !== "yes") return;
      state = { from: current, version, notes, prepared: false };
    }
    rl.close();
    rl = undefined;
    await preflight(state, resume);
    checkpoint(state);
    switchVersion(state.from, state.version);
    if (!state.prepared) {
      buildPackages();
      run("publish-toolbox.mjs", "--notes", state.notes);
      state.prepared = true;
      checkpoint(state);
    }
    run("publish-toolbox.mjs", "--prepared", "--publish", "--notes", state.notes);
    rmSync(pending, { force: true });
    console.log(`数学工具箱 ${state.version} 已发布并同步 Gitee。`);
  } catch (error) {
    console.error(`发布未完成：${error.message}`);
    if (existsSync(pending)) console.error("再次双击发布脚本即可继续同一版本。");
    process.exitCode = 1;
  } finally {
    rl?.close();
    if (lock !== undefined) {
      closeSync(lock);
      rmSync(lockPath, { force: true });
    }
  }
}

if (args.includes("--interactive")) {
  await interactiveRelease();
} else {
  if (!args.includes("--reuse")) buildPackages();
  run("publish-toolbox.mjs", ...args.map(arg => arg === "--reuse" ? "--prepared" : arg));
}
