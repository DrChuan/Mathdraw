import { spawn, spawnSync } from "node:child_process";
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { drawingSourceHash } from "./local-drawing.mjs";
import { homedir } from "node:os";
import { prepareCachedLlvm, prepareCachedNsis } from "./release-tools.mjs";

const root = resolve(import.meta.dirname, "..");
const drawing = [join(root, "app"), join(root, "apps/mindmap-notes")]
  .find(path => existsSync(join(path, "src-tauri/tauri.drawing.conf.json")));
if (!drawing) throw new Error("找不到 MathDraw 源工程");
const questions = join(drawing, "problem-manager");
const read = path => JSON.parse(readFileSync(path, "utf8"));
const drawingConfig = read(join(drawing, "src-tauri/tauri.drawing.conf.json"));
const drawingBase = read(join(drawing, "src-tauri/tauri.conf.json"));
const launcherBase = read(join(drawing, "src-tauri/tauri.toolbox.conf.json"));
const questionBase = read(join(questions, "src-tauri/tauri.conf.json"));
const { version } = drawingBase;

const flags = new Set(process.argv.slice(2));
const crossWindows = flags.has("--cross-windows");
const mac = process.platform === "darwin" && !crossWindows;
const windows = process.platform === "win32" || crossWindows;
const npm = process.platform === "win32" ? "cmd.exe" : "npm";
const cache = join(root, ".build-cache");
const env = { ...process.env };
if (flags.has("--help")) {
  console.log("node scripts/build-toolbox.mjs [--run | --check-config | --universal | --cross-windows | --signed]");
  process.exit(0);
}
for (const flag of flags) {
  if (!["--run", "--check-config", "--universal", "--cross-windows", "--signed"].includes(flag)) throw new Error(`未知参数：${flag}`);
}
if (!mac && !windows) throw new Error("请在 macOS 或 Windows 上打包");
if (flags.has("--universal") && !mac) throw new Error("--universal 仅适用于 macOS");
if (crossWindows && (process.platform !== "darwin" || flags.has("--run"))) {
  throw new Error("--cross-windows 用于在 macOS 上打包 Windows x64");
}
if (crossWindows) {
  const llvmRoot = join(cache, "llvm/llvm");
  const llvm = existsSync(llvmRoot) ? readdirSync(llvmRoot).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1) : undefined;
  if (!flags.has("--check-config")) {
    prepareCachedNsis(cache);
    prepareCachedLlvm(cache, llvm ? join(llvmRoot, llvm) : undefined);
  }
  env.PATH = [join(cache, "bin"), ...(llvm ? [join(llvmRoot, llvm, "bin")] : []),
    join(homedir(), ".cargo/bin"), "/opt/homebrew/bin", "/usr/local/bin", env.PATH].join(delimiter);
  env.XWIN_ARCH = "x86_64";
  env.XWIN_CACHE_DIR = join(cache, "xwin");
}

function run(command, args, { cwd = root, capture = false, environment = env } = {}) {
  const result = spawnSync(command, args, { cwd, env: environment, encoding: "utf8", stdio: capture ? "pipe" : "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} 执行失败（${result.status ?? result.signal}）`);
  return result.stdout;
}

const target = crossWindows ? "x86_64-pc-windows-msvc" : flags.has("--universal") ? "universal-apple-darwin" :
  run("rustc", ["-vV"], { capture: true }).match(/^host: (.+)$/m)?.[1].trim();
if (!target) throw new Error("无法确定 Rust 编译目标");
const output = join(root, "产物", "toolbox", version, target);
const installed = join(output, mac ? "MathToolbox.app" : "MathToolbox.exe");
const stage = join(output, `.build-${process.pid}`);
const targets = join(drawing, "src-tauri", "target");
const toolBin = join(stage, "tools");
const iconSources = join(root, "scripts", "toolbox-icons");
const iconOutput = join(cache, "toolbox-icons", target);

const launchWindow = {
  label: "launcher", title: "数学工具箱", url: "index.html?launcher=1",
  width: 520, height: 390, minWidth: 420, minHeight: 368, center: true,
  backgroundColor: "#f5f6fa",
};
const entries = [
  {
    project: drawing, name: "MathDraw", binary: "mathdraw",
    config: {
      ...drawingConfig,
      identifier: "lab.chuan.mathtoolbox.mathdraw",
      app: {
        windows: drawingConfig.app.windows,
        appDirectoriesOverride: { config: "$CONFIG/lab.chuan.mathdraw" },
      },
      bundle: { ...drawingConfig.bundle, fileAssociations: [], createUpdaterArtifacts: false },
    },
  },
  {
    project: drawing, name: "MathSlides", binary: "mathslides",
    config: read(join(drawing, "src-tauri/tauri.slides.conf.json")),
  },
  ...["ProblemManager", "PaperManager"].map((name, index) => ({
    project: questions, name, binary: name.toLowerCase(),
    config: {
      identifier: index ? "lab.chuan.mathtoolbox.papermanager" : "lab.chuan.mathtoolbox.problemmanager",
      app: { windows: [{ ...questionBase.app.windows[0], title: name, url: index ? "index.html?papers=1" : "index.html" }] },
      bundle: { createUpdaterArtifacts: false },
    },
  })),
];
const launcher = {
  project: drawing, name: "MathToolbox", binary: "math-toolbox",
  config: {
    ...launcherBase, app: { windows: [launchWindow] },
    bundle: {
      shortDescription: "数学工具箱",
      createUpdaterArtifacts: false,
      macOS: { signingIdentity: "-" },
      resources: null,
    },
  },
};
if (windows) {
  launcher.config.bundle.resources = { [toolBin + "/"]: "tools/" };
  launcher.config.bundle.windows = { nsis: { installerHooks: join(root, "scripts", "toolbox-windows.nsh") } };
}
if (crossWindows) launcher.config.bundle.useLocalToolsDir = true;

function configFor(entry) {
  return {
    ...entry.config,
    bundle: {
      ...entry.config.bundle,
      icon: ["icon.png", "icon.icns", "icon.ico"].map(name => join(iconOutput, entry.name, name)),
    },
    productName: entry.name,
    mainBinaryName: entry.binary,
    version,
    build: { beforeBuildCommand: "" },
  };
}

if (flags.has("--check-config")) {
  console.log(JSON.stringify([...entries, launcher].map(configFor), null, 2));
  process.exit(0);
}

async function openToolbox() {
  if (mac) {
    run("/usr/bin/open", [installed]);
    return;
  }
  await new Promise((resolve, reject) => {
    const child = spawn(installed, [], { stdio: "ignore", detached: true });
    child.once("error", reject);
    child.once("spawn", () => { child.unref(); resolve(); });
  });
}

const hash = createHash("sha256")
  .update(drawingSourceHash(drawing))
  .update(drawingSourceHash(questions))
  .update(readFileSync(import.meta.filename))
  .update(windows ? readFileSync(join(root, "scripts", "toolbox-windows.nsh")) : "");
for (const { name } of [...entries, launcher]) {
  hash.update(readFileSync(join(iconSources, name + ".svg")));
}
const sourceHash = hash.digest("hex");
const hashFile = join(output, "source.sha256");
const signing = flags.has("--signed");
const defaultKey = join(cache, "signing/mathdraw.key");
if (signing && !env.TAURI_SIGNING_PRIVATE_KEY_PATH && !env.TAURI_SIGNING_PRIVATE_KEY) {
  if (!existsSync(defaultKey)) throw new Error("请配置工具箱更新签名密钥");
  env.TAURI_SIGNING_PRIVATE_KEY_PATH = defaultKey;
}
if (signing) env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= "";
if (flags.has("--run") && existsSync(installed) && existsSync(hashFile)
  && readFileSync(hashFile, "utf8") === sourceHash) {
  await openToolbox();
  process.exit(0);
}

function sign(file) {
  const cli = join(drawing, "node_modules/@tauri-apps/cli/tauri.js");
  run(process.execPath, [cli, "signer", "sign", "--app-version", version, file], { cwd: drawing });
}

function build(entry, bundle) {
  const cli = join(entry.project, "node_modules/@tauri-apps/cli/tauri.js");
  const args = ["build", "--ci", "--target", target, "--config", JSON.stringify(configFor(entry))];
  if (crossWindows) args.push("--runner", "cargo-xwin");
  args.push(...(bundle ? ["--bundles", bundle] : ["--no-bundle"]));
  run(process.execPath, [cli, ...args], { cwd: entry.project, environment: { ...env, CARGO_TARGET_DIR: targets } });
}

function seedCrossWindowsBundler() {
  const archive = join(cache, "nsis-3.13-official.zip");
  const plugin = join(cache, "nsis_tauri_utils-v0.5.3.dll");
  if (!existsSync(archive) || !existsSync(plugin)) return;
  const nsis = join(targets, ".tauri/NSIS");
  const additional = join(nsis, "Plugins/x86-unicode/additional");
  mkdirSync(additional, { recursive: true });
  run("/usr/bin/unzip", ["-jo", archive, "nsis-3.13/NSIS.exe", "-d", nsis]);
  cpSync(plugin, join(additional, "nsis_tauri_utils.dll"));
}

function replace(source, destination) {
  const previous = destination + `.previous-${process.pid}`;
  const existed = existsSync(destination);
  if (existed) renameSync(destination, previous);
  try {
    renameSync(source, destination);
  } catch (error) {
    if (existed) renameSync(previous, destination);
    throw error;
  }
  if (existed) rmSync(previous, { force: true, recursive: true });
}

const release = join(targets, target, "release");
const macBundle = name => join(release, "bundle", "macos", name + ".app");

mkdirSync(output, { recursive: true });
const lockPath = join(output, ".build.lock");
let lock;
try {
  lock = openSync(lockPath, "wx");
} catch (error) {
  if (error.code === "EEXIST") throw new Error("此平台已有一个工具箱打包在运行，请稍后重试。");
  throw error;
}
try {
  mkdirSync(toolBin, { recursive: true });
  for (const project of [drawing, questions]) {
    if (!existsSync(join(project, "node_modules/@tauri-apps/cli/tauri.js"))) {
      run(npm, npm === "cmd.exe" ? ["/d", "/c", "npm ci"] : ["ci"], { cwd: project });
    }
    run(npm, npm === "cmd.exe" ? ["/d", "/c", "npm run build"] : ["run", "build"], { cwd: project });
  }

  const drawingCli = join(drawing, "node_modules/@tauri-apps/cli/tauri.js");
  for (const { name } of [...entries, launcher]) {
    run(process.execPath, [drawingCli, "icon", join(iconSources, name + ".svg"),
      "--output", join(iconOutput, name)], { cwd: drawing });
  }

  for (const entry of entries) {
    build(entry, mac ? "app" : undefined);
    if (mac) {
      run("/usr/bin/ditto", [macBundle(entry.name), join(toolBin, entry.name + ".app")]);
    } else {
      cpSync(join(release, entry.binary + ".exe"), join(toolBin, entry.binary + ".exe"));
    }
  }

  if (mac) {
    build(launcher, "app");
    const bundle = join(stage, "MathToolbox.app");
    run("/usr/bin/ditto", [macBundle(launcher.name), bundle]);
    run("/usr/bin/ditto", [toolBin, join(bundle, "Contents", "Helpers")]);
    run("/usr/bin/codesign", ["--force", "--sign", "-", bundle]);
    run("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle]);
    if (signing) {
      const archive = "MathToolbox.app.tar.gz";
      const payload = join(stage, archive);
      // Sign only the final bundle. Tauri has not yet seen its embedded apps
      // when it produces the initial launcher build.
      run("/usr/bin/tar", ["--no-mac-metadata", "-czf", payload, "-C", stage, "MathToolbox.app"]);
      sign(payload);
      replace(payload, join(output, archive));
      replace(payload + ".sig", join(output, archive + ".sig"));
    } else {
      rmSync(join(output, "MathToolbox.app.tar.gz.sig"), { force: true });
    }
    const zip = `MathToolbox-${version}-${target}.zip`;
    run("/usr/bin/ditto", ["-c", "-k", "--keepParent", bundle, join(stage, zip)]);
    replace(join(stage, zip), join(output, zip));
    replace(bundle, installed);
  } else {
    cpSync(join(drawing, "node_modules/katex/dist/fonts"), join(toolBin, "katex-fonts"), { recursive: true });
    if (crossWindows) seedCrossWindowsBundler();
    build(launcher, "nsis");
    const installers = join(release, "bundle", "nsis");
    const installer = readdirSync(installers).find(name => name.startsWith(`MathToolbox_${version}_`) && name.endsWith("-setup.exe"));
    if (!installer) throw new Error("没有生成数学工具箱安装包");
    cpSync(join(installers, installer), join(stage, installer));
    cpSync(join(release, launcher.binary + ".exe"), join(stage, "MathToolbox.exe"));
    if (signing) {
      sign(join(stage, installer));
      replace(join(stage, installer + ".sig"), join(output, installer + ".sig"));
    } else {
      rmSync(join(output, installer + ".sig"), { force: true });
    }
    replace(join(stage, installer), join(output, installer));
    replace(toolBin, join(output, "tools"));
    replace(join(stage, "MathToolbox.exe"), installed);
  }
  writeFileSync(hashFile, sourceHash);
  console.log(`数学工具箱 ${version} 已生成：${output}`);
} finally {
  closeSync(lock);
  rmSync(lockPath, { force: true });
  rmSync(stage, { recursive: true, force: true });
}
if (flags.has("--run")) await openToolbox();
