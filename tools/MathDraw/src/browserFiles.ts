const maxFileSize = 8 * 1024 * 1024;

export function openBrowserFile(extension: string): Promise<{path: string; content: string} | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = `${extension},application/json`;
    input.hidden = true;
    document.body.append(input);
    input.addEventListener("cancel", () => {
      input.remove();
      resolve(null);
    }, { once: true });
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      input.remove();
      try {
        if (file && file.size > maxFileSize) throw new Error("文件不能超过 8 MB");
        resolve(file ? { path: file.name, content: await file.text() } : null);
      } catch (error) {
        reject(error);
      }
    }, { once: true });
    try {
      input.click();
    } catch (error) {
      input.remove();
      reject(error);
    }
  });
}

export function downloadBrowserFile(blob: Blob, name: string): string {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Give mobile browsers time to hand off the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return name;
}

export function downloadBrowserJson(content: string, name: string): string {
  return downloadBrowserFile(new Blob([content], { type: "application/json" }), name);
}
