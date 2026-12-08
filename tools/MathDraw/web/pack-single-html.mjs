import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const output = process.argv[2];
if (!output) throw new Error("请指定单文件网页的输出路径。");

const dist = fileURLToPath(new URL("./dist/", import.meta.url));
const html = await readFile(join(dist, "index.html"), "utf8");
const files = await readdir(join(dist, "assets"));
const js = html.match(/<script\b[^>]*\bsrc="(\.\/assets\/[^"]+\.js)"[^>]*><\/script>/);
const css = html.match(/<link\b[^>]*\bhref="(\.\/assets\/[^"]+\.css)"[^>]*>/);
if (!js || !css) throw new Error("找不到网页入口资源，请先运行 drawing:web:build。");

// Inline the Vite output while keeping the normal desktop and web builds.
const asset = name => readFile(join(dist, "assets", basename(name)));
const workers = files.filter(name => /\.worker-[\w-]+\.js$/.test(name));
const workerNames = new Set(workers);
const bundledWorkers = new Set();
let script = (await asset(js[1])).toString("utf8");
script = script.replace(/(["'`])([\w.-]+\.worker-[\w-]+\.js)\1/g, (original, _quote, name) => {
  if (!workerNames.has(name)) return original;
  bundledWorkers.add(name);
  return `mathdrawWorkerUrls[${JSON.stringify(name)}]`;
});
if (bundledWorkers.size !== workers.length || workers.length === 0) {
  throw new Error("有绘图或求解线程未能写入单文件网页。");
}
if (files.some(name => name.endsWith(".js") && name !== basename(js[1]) && !workerNames.has(name))) {
  throw new Error("发现额外的脚本文件，请先检查网页打包设置。");
}
const workerCode = Object.fromEntries(await Promise.all(workers.map(async name => [
  name, (await asset(name)).toString("base64"),
])));
script = `const mathdrawWorkerUrls = Object.fromEntries(Object.entries(${JSON.stringify(workerCode)}).map(([name, source]) => [
  name, URL.createObjectURL(new Blob([Uint8Array.from(atob(source), character => character.charCodeAt(0))], { type: "text/javascript" })),
]));\n${script}`;

const fontTypes = { ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf" };
let style = (await asset(css[1])).toString("utf8");
// The standalone edition targets modern browsers with WOFF2 support.
style = style.replace(/(src:url\(\.\/[\w.-]+\.woff2\)format\("woff2"\)),[^;}]+/g, "$1");
const cssUrls = new Set([...style.matchAll(/url\((\.\/[\w.-]+)\)/g)].map(match => match[1]));
const dataUrls = Object.fromEntries(await Promise.all([...cssUrls].map(async name => {
  const type = fontTypes[extname(name)];
  if (!type) throw new Error(`单文件网页缺少资源类型：${name}`);
  return [name, `data:${type};base64,${(await asset(name)).toString("base64")}`];
})));
style = style.replace(/url\((\.\/[\w.-]+)\)/g, (_original, name) => `url(${dataUrls[name]})`);

const page = html
  .replace(js[0], () => `<script type="module">\n${script.replace(/<\/script/gi, "<\\/script")}\n</script>`)
  .replace(css[0], () => `<style>\n${style.replace(/<\/style/gi, "<\\/style")}\n</style>`)
  .replace('<div id="root"></div>', '<div id="root"><p id="mathdraw-loading">正在打开 MathDraw 网页编辑器…</p><noscript>此编辑器需要启用 JavaScript。</noscript></div>')
  .replace("</body>", `<script>
    setTimeout(() => {
      const loading = document.getElementById("mathdraw-loading");
      if (loading) loading.textContent = "MathDraw 尚未启动。请刷新页面，并确认已启用 JavaScript。";
    }, 8000);
    </script>\n  </body>`);
if (/\b(?:src|href)="\.\/assets\//.test(page)) throw new Error("网页仍依赖外部构建资源。");

const destination = resolve(output);
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, page);
console.log(destination);
