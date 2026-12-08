import type { DrawingAdapter, DrawingFile } from "./types";
import { downloadBrowserFile, downloadBrowserJson, openBrowserFile } from "./browserFiles";

function recoveryDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("mathdraw-web", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function recovery(file?: DrawingFile): Promise<DrawingFile | null> {
  const database = await recoveryDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("drafts", file ? "readwrite" : "readonly");
      const store = transaction.objectStore("drafts");
      const request = file ? store.put(file, "current") : store.get("current");
      transaction.oncomplete = () => resolve(file ? null : request.result ?? null);
      transaction.onabort = () => reject(transaction.error ?? new Error("无法访问浏览器草稿"));
    });
  } finally {
    database.close();
  }
}

async function rasterize(svg: Blob, width: number): Promise<Blob> {
  const url = URL.createObjectURL(svg);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const height = Math.ceil(width * image.naturalHeight / image.naturalWidth);
    if (height > 16_000 || width * height > 40_000_000) {
      throw new Error("图片尺寸过大，请降低导出宽度");
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法生成 PNG");
    context.drawImage(image, 0, 0, width, height);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG 生成失败")), "image/png");
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const browserDrawingAdapter: DrawingAdapter = {
  recover: () => recovery(),
  recoverSave: async file => { await recovery(file); },
  open: async () => {
    const file = await openBrowserFile(".mathdraw.json");
    return file && { ...file, hash: null };
  },
  save: async (content, path, _hash, saveAs) => {
    const title = (JSON.parse(content) as { title: string }).title.trim();
    const safeTitle = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 160);
    const filename = (!saveAs && path) || `${safeTitle || "未命名绘图"}.mathdraw.json`;
    return { content, path: downloadBrowserJson(content, filename), hash: null };
  },
  export: async (source, format, width) => {
    const svg = new Blob([source], { type: "image/svg+xml;charset=utf-8" });
    if (format === "svg") return downloadBrowserFile(svg, "数学绘图.svg");
    if (format === "clipboard") {
      if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
        throw new Error("此浏览器无法复制图片。请通过导出下载 PNG。");
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": rasterize(svg, width) })]);
      return "clipboard";
    }
    return downloadBrowserFile(await rasterize(svg, width), "数学绘图.png");
  },
};
