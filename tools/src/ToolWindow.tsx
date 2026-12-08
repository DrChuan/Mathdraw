import { isTauri, invoke } from "@tauri-apps/api/core";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./tool-window.css";
import { isRecognitionShortcut, recognitionMenuEvent } from "./useRecognitionMenu";

const openWindows = new Set<string>();

export type ToolWindowLayout = "prompt" | "form" | "training" | "review" | "workspace";

const sizes: Record<ToolWindowLayout, readonly [number, number]> = {
  prompt: [420, 210],
  form: [560, 520],
  training: [730, 585],
  review: [970, 735],
  workspace: [1160, 810],
};

function windowSize(layout: ToolWindowLayout) {
  const [width, height] = sizes[layout];
  return {
    width: Math.min(width, screen.availWidth - 48),
    height: Math.min(height, screen.availHeight - 80),
  };
}

export function hasToolWindows() {
  return openWindows.size > 0;
}

export function ToolWindow({ title, onClose, children, layout = "form", focusRequest }: {
  title: string; onClose: () => void; children: ReactNode; layout?: ToolWindowLayout; focusRequest?: number;
}) {
  const [host, setHost] = useState<HTMLElement>();
  const anchor = useRef<HTMLSpanElement>(null);
  const initialLayout = useRef(layout);
  const close = useRef(onClose);
  const currentTitle = useRef(title);
  close.current = onClose;
  currentTitle.current = title;

  useLayoutEffect(() => {
    if (document.documentElement.classList.contains("mathdraw-web")) return;
    const id = crypto.randomUUID().replaceAll("-", "");
    const { width, height } = windowSize(initialLayout.current);
    let child: Window | null;
    try {
      child = window.open(isTauri() ? `about:blank#tool-window=${id}` : "about:blank", "_blank",
        `popup,resizable,scrollbars,width=${width},height=${height}`);
    } catch {
      return;
    }
    if (!child) return;
    openWindows.add(id);
    const source = document;
    const scopes = ["drawing-app", "tms-app"].filter(name => anchor.current?.closest(`.${name}`));
    let target: Document | undefined;
    let root: HTMLElement | undefined;
    let styles: MutationObserver | undefined;
    const refreshTheme = () => {
      if (!target) return;
      const name = source.documentElement.getAttribute("data-toolbox-theme");
      if (name) target.documentElement.setAttribute("data-toolbox-theme", name);
      else target.documentElement.removeAttribute("data-toolbox-theme");
    };
    const theme = new MutationObserver(refreshTheme);
    theme.observe(source.documentElement, { attributes: true, attributeFilter: ["data-toolbox-theme"] });
    const mount = () => {
      if (!child || child.closed) return;
      const doc = child.document;
      if (!doc.body || !doc.head || (target === doc && root?.isConnected)) return;
      styles?.disconnect();
      target = doc;
      doc.title = currentTitle.current;
      doc.documentElement.lang = source.documentElement.lang || "zh-CN";
      const base = doc.createElement("base");
      base.href = source.baseURI;
      doc.head.append(base);
      const copyStyles = (node: Node) => {
        if (node instanceof Element && node.matches('style, link[rel="stylesheet"]')) {
          doc.head.append(doc.importNode(node, true));
        }
      };
      source.head.childNodes.forEach(copyStyles);
      styles = new MutationObserver(entries => entries.forEach(entry => entry.addedNodes.forEach(copyStyles)));
      styles.observe(source.head, { childList: true });
      refreshTheme();
      doc.body.classList.add("tool-window-body");
      root = doc.createElement("div");
      root.id = "root";
      root.dataset.windowId = id;
      root.classList.add(...scopes);
      doc.body.append(root);
      setHost(root);
    };
    const requestClose = (event: Event) => {
      if ((event as CustomEvent<string>).detail === id) close.current();
    };
    window.addEventListener("tool-window-close", requestClose);
    const shortcut = (event: KeyboardEvent) => {
      if (!isRecognitionShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) window.dispatchEvent(new Event(recognitionMenuEvent));
    };
    child.addEventListener("keydown", shortcut, true);
    child.addEventListener("load", mount);
    let closed = false;
    const monitor = window.setInterval(() => {
      if (child.closed) {
        if (!closed) {
          closed = true;
          openWindows.delete(id);
          setHost(undefined);
          close.current();
        }
      } else {
        mount();
      }
    }, 100);
    mount();
    return () => {
      window.clearInterval(monitor);
      window.removeEventListener("tool-window-close", requestClose);
      styles?.disconnect();
      theme.disconnect();
      child.removeEventListener("keydown", shortcut, true);
      child.removeEventListener("load", mount);
      openWindows.delete(id);
      if (isTauri()) void invoke("destroy_tool_window", { id }).catch(() => child.close());
      else child.close();
    };
  }, []);

  useLayoutEffect(() => {
    if (host) host.ownerDocument.title = title;
  }, [title, host]);

  useLayoutEffect(() => {
    if (!host || focusRequest === undefined) return;
    if (isTauri()) void invoke("focus_tool_window", { id: host.dataset.windowId }).catch(console.error);
    else host.ownerDocument.defaultView?.focus();
  }, [host, focusRequest]);

  const resizedLayout = useRef(initialLayout.current);
  useLayoutEffect(() => {
    if (!host || !isTauri()) return;
    const id = host.dataset.windowId;
    if (layout !== resizedLayout.current) {
      resizedLayout.current = layout;
      void invoke("resize_tool_window", { id, ...windowSize(layout) }).catch(console.error);
    }
    if (layout !== "prompt" && layout !== "form") return;
    const content = host.firstElementChild;
    if (!content) return;
    // Wait for the copied styles to settle, then fit the content once. Later
    // resizes belong to the user and must not be undone by the observer.
    let timer: number | undefined;
    const fit = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        observer.disconnect();
        const minHeight = layout === "prompt" ? 160 : 220;
        const maxHeight = Math.min(layout === "prompt" ? 420 : 650, screen.availHeight - 80);
        const height = Math.max(minHeight, Math.min(maxHeight, Math.ceil(content.getBoundingClientRect().height)));
        void invoke("resize_tool_window", { id, height }).catch(console.error);
      }, 130);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(content);
    fit();
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, [host, layout]);

  const content = <div className="tool-window-content" data-window-layout={layout} role="dialog" aria-label={title}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing) {
        event.stopPropagation();
        onClose();
      }
    }}>{children}</div>;
  return <>
    <span ref={anchor} hidden />
    {host ? createPortal(content, host) : <div className="tool-window-fallback">{content}</div>}
  </>;
}
