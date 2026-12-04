import { invoke } from "@tauri-apps/api/core";

export const openExternal = (url: string) =>
  invoke<void>("open_external", { url });
