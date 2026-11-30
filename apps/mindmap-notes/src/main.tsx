import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "katex/dist/katex.min.css";
import "./styles.css";
const App = lazy(() => import("./App"));
const Toolbox = lazy(() => import("./Toolbox"));
const mode = new URLSearchParams(window.location.search);
if (mode.has("launcher")) document.title = "数学工具箱";
if (mode.has("standalone")) document.title = "数学绘图 · Mathdraw";
const SlidesApp = lazy(() => import("./slides/SlidesApp"));
const DrawingApp = lazy(() => import("./drawing/DrawingApp"));
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {mode.has("launcher") ? <Suspense fallback={null}><Toolbox /></Suspense> : mode.has("slides") ? (<Suspense fallback={<div>正在打开 TranMathSlides…</div>}><SlidesApp /></Suspense>) : mode.has("drawing") ? (
      <Suspense fallback={<div>正在打开数学绘图…</div>}>
        <DrawingApp />
      </Suspense>
    ) : (
      <Suspense fallback={null}><App /></Suspense>
    )}
  </React.StrictMode>,
);
