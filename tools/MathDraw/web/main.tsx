import { createRoot } from "react-dom/client";
import "katex/dist/katex.min.css";
import "../../src/styles.css";
import "../../src/toolboxTheme.css";
import DrawingApp from "../src/DrawingApp";
import "./mobile.css";

document.documentElement.classList.add("mathdraw-web");
const viewport = window.visualViewport;
if (viewport) {
  const resize = () => document.documentElement.style.setProperty("--web-height", `${viewport.height}px`);
  viewport.addEventListener("resize", resize);
  resize();
}
createRoot(document.getElementById("root")!).render(<DrawingApp />);
