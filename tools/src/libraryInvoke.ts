import { invoke } from "@tauri-apps/api/core";

const writes = new Set([
  "save_library", "restore_library", "save_paper_review", "save_paper_question",
  "bind_free_training", "change_paper_trash",
]);

export async function libraryInvoke<T>(...args: Parameters<typeof invoke>): Promise<T> {
  const result = await invoke<T>(...args);
  if (writes.has(args[0]) && result !== null) {
    window.dispatchEvent(new Event("mathtool-library-changed"));
  }
  return result;
}
