import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkGitee, publishGitee } from "./gitee-release.mjs";
import { createGithubRelease, editGithubRelease, listGithubReleases, releaseById, uploadGithubAsset } from "./github-release.mjs";

const root = resolve(import.meta.dirname, "..");
const app = [join(root, "app"), join(root, "apps/mindmap-notes")]
  .find(path => existsSync(join(path, "src-tauri/tauri.toolbox.conf.json")));
if (!app) throw new Error("找不到工具箱源码");
const readJson = path => JSON.parse(readFileSync(path, "utf8"));
const { version } = readJson(join(app, "src-tauri/tauri.conf.json"));
const { pubkey } = readJson(join(app, "src-tauri/tauri.toolbox.conf.json")).plugins.updater;
const args = process.argv.slice(2);
const option = name => {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`缺少 ${name} 参数`);
  return value;
};
if (args.includes("--help")) {
  console.log("node scripts/publish-toolbox.mjs [--mac-dir 路径] [--windows-dir 路径] [--notes 说明] [--prepared] [--publish]");
  process.exit();
}
const tag = `toolbox-v${version}`;
const repo = "DrChuan/Mathdraw";
const feed = "latest-toolbox.json";
const base = join(root, "产物/toolbox", version);
const dir = join(base, "release");
const prepared = args.includes("--prepared") && existsSync(join(dir, feed)) ? dir : null;
const macDir = resolve(option("--mac-dir") ?? prepared ?? join(base, "universal-apple-darwin"));
const winDir = resolve(option("--windows-dir") ?? prepared ?? join(base, "x86_64-pc-windows-msvc"));
const macArchive = "MathToolbox.app.tar.gz";
const macZip = `MathToolbox-${version}-universal-apple-darwin.zip`;
const winInstaller = `MathToolbox_${version}_x64-setup.exe`;
const notes = option("--notes") ?? `数学工具箱 ${version}。四个工具随工具箱一起更新。`;
const files = [
  [macZip, macDir], [macArchive, macDir], [`${macArchive}.sig`, macDir],
  [winInstaller, winDir], [`${winInstaller}.sig`, winDir],
];
const assets = new Map(files.map(([name, from]) => [name, readFileSync(join(from, name))]));

const hash = (bytes, algorithm = "sha256") => createHash(algorithm).update(bytes);
const lines = value => Buffer.from(value.trim(), "base64").toString("utf8").trim().split(/\r?\n/);
const publicBytes = Buffer.from(lines(pubkey)[1], "base64");
const key = createPublicKey({
  key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), publicBytes.subarray(10)]),
  format: "der",
  type: "spki",
});
function signedAsset(name) {
  const signature = assets.get(name + ".sig").toString("utf8").trim();
  const [, raw, trusted, global] = lines(signature);
  const bytes = Buffer.from(raw, "base64");
  const comment = trusted?.replace(/^trusted comment: /, "");
  const fields = comment?.split("\t") ?? [];
  if (publicBytes.length !== 42 || bytes.length !== 74 || bytes.subarray(0, 2).toString() !== "ED" ||
      !publicBytes.subarray(2, 10).equals(bytes.subarray(2, 10)) ||
      !fields.includes(`version:${version}`) || !fields.includes(`file:${name}`) ||
      !verify(null, hash(assets.get(name), "blake2b512").digest(), key, bytes.subarray(10)) ||
      !verify(null, Buffer.concat([bytes.subarray(10), Buffer.from(comment)]), key, Buffer.from(global, "base64"))) {
    throw new Error(`工具箱更新包签名、文件名或版本无效：${name}`);
  }
  return { url: `https://github.com/${repo}/releases/download/${tag}/${name}`, signature };
}
const mac = signedAsset(macArchive);
const windows = signedAsset(winInstaller);
const platforms = { "darwin-aarch64": mac, "darwin-x86_64": mac, "windows-x86_64": windows };
mkdirSync(dir, { recursive: true });
const feedPath = join(dir, feed);
const previous = existsSync(feedPath) ? readJson(feedPath) : undefined;
const samePackages = previous?.version === version && JSON.stringify(previous.platforms) === JSON.stringify(platforms);
const manifest = samePackages && previous.notes === notes ? previous : {
  version, notes, pub_date: new Date().toISOString(), platforms,
};
assets.set(feed, Buffer.from(JSON.stringify(manifest, null, 2) + "\n"));
const checksums = files.map(([name]) => `${hash(assets.get(name)).digest("hex")}  ${name}`).join("\n") + "\n";
assets.set("SHA256SUMS.txt", Buffer.from(checksums));
for (const [name, bytes] of assets) writeFileSync(join(dir, name), bytes);
console.log(`已校验工具箱 ${version} 的签名并准备更新清单：${dir}`);
if (!args.includes("--publish")) process.exit();

await checkGitee();
const description = `${notes}\n\n- macOS：${macZip}\n- Windows：${winInstaller}\n\n已安装的工具箱可在「更新 → 检查更新」升级。`;
const releases = listGithubReleases(repo);
const compare = (a, b) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("发布版本必须是三段数字");
if (releases.some(release => !release.draft && !release.prerelease &&
  /^toolbox-v\d+\.\d+\.\d+$/.test(release.tag_name) &&
  compare(release.tag_name.slice("toolbox-v".length), version) > 0)) {
  throw new Error("GitHub 已有更高的工具箱版本，拒绝回退更新入口");
}
const release = releases.find(release => release.tag_name === tag) ?? createGithubRelease(repo, tag, `数学工具箱 ${version}`, description);
const verified = (asset, bytes) => asset?.state === "uploaded" && asset.digest === `sha256:${hash(bytes).digest("hex")}`;
for (const [name, bytes] of assets) {
  if (verified(release.assets?.find(asset => asset.name === name), bytes)) continue;
  if (!release.draft) throw new Error(`公开发布的 ${name} 与本地不一致。请使用原发布包重试镜像，或准备新的工具箱版本。`);
  await uploadGithubAsset(repo, release.id, name, join(dir, name));
}
const uploaded = releaseById(repo, release.id);
if ([...assets].some(([name, bytes]) => !verified(uploaded.assets?.find(asset => asset.name === name), bytes)))
  throw new Error("GitHub 发布附件未通过校验");
if (uploaded.draft) {
  const published = editGithubRelease(repo, release.id, { body: description, draft: false, make_latest: "true" });
  if (published.draft || published.tag_name !== tag) throw new Error("GitHub 发布未公开");
}
await publishGitee({
  dir, version, tag, product: "MathToolbox", feed, windowsAsset: winInstaller, macAsset: macArchive,
  names: files.map(([name]) => name), manifest, notes: description,
});
