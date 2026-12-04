import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "katex/dist/katex.min.css";
import "./styles.css";
import "./toolboxTheme.css";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { applyToolboxTheme } from "./toolboxTheme";
const App = lazy(() => import("./App"));
const Toolbox = lazy(() => import("./Toolbox"));
const ToolboxRecognition = lazy(() => import("./ToolboxRecognition"));
const mode = new URLSearchParams(window.location.search);
if (isTauri() && (mode.has("drawing") || mode.has("slides"))) {
  void listen<string>("toolbox-theme-changed", event => applyToolboxTheme(event.payload))
    .then(() => invoke<string | null>("toolbox_theme")).then(applyToolboxTheme).catch(console.error);
}
if (mode.has("launcher")) document.title = "数学工具箱";
if (mode.has("standalone")) document.title = "数学绘图 · Mathdraw";
const SlidesApp = lazy(() => import("../MathSlides/src/SlidesApp"));
const DrawingApp = lazy(() => import("../MathDraw/src/DrawingApp"));
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {!mode.has("launcher") && <Suspense fallback={null}><ToolboxRecognition /></Suspense>}
    {mode.has("launcher") ? <Suspense fallback={null}><Toolbox /></Suspense> : mode.has("slides") ? (<Suspense fallback={<div>正在打开 TranMathSlides…</div>}><SlidesApp /></Suspense>) : mode.has("drawing") ? (
      <Suspense fallback={<div>正在打开数学绘图…</div>}>
        <DrawingApp />
      </Suspense>
    ) : (
      <Suspense fallback={null}><App /></Suspense>
    )}
  </React.StrictMode>,
);
