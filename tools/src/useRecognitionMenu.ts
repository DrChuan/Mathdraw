import { useEffect, useRef } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const recognitionMenuEvent = "toolbox-recognition";

export function isRecognitionShortcut(event: KeyboardEvent) {
  return event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.code === "KeyR" && !event.isComposing;
}

export function useRecognitionMenu(open: () => void) {
  const current = useRef(open);
  current.current = open;
  useEffect(() => {
    const show = () => current.current();
    const shortcut = (event: KeyboardEvent) => {
      if (!isRecognitionShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) show();
    };
    let unlisten: (() => void) | undefined;
    let active = true;
    if (isTauri()) {
      void getCurrentWindow().listen(recognitionMenuEvent, show).then(stop => {
        if (active) unlisten = stop;
        else stop();
      }).catch(console.error);
    }
    window.addEventListener(recognitionMenuEvent, show);
    window.addEventListener("keydown", shortcut, true);
    return () => {
      active = false;
      unlisten?.();
      window.removeEventListener(recognitionMenuEvent, show);
      window.removeEventListener("keydown", shortcut, true);
    };
  }, []);
}
