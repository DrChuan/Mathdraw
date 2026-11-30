import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { BookOpen, ClipboardList, DraftingCompass, Presentation } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import version from "../package.json";
import ToolboxUpdate from "./ToolboxUpdate";
import "./toolbox.css";

const tools = [
  { id: "draw", name: "MathDraw", label: "数学绘图", icon: DraftingCompass, color: "blue" },
  { id: "slides", name: "MathSlides", label: "数学课件", icon: Presentation, color: "violet" },
  { id: "problems", name: "ProblemManager", label: "数学题库", icon: BookOpen, color: "green" },
  { id: "papers", name: "PaperManager", label: "套卷管理", icon: ClipboardList, color: "amber" },
] as const;

export default function Toolbox() {
  const [error, setError] = useState("");
  const [opening, setOpening] = useState<string>();
  const [updating, setUpdating] = useState(false);
  const [currentVersion, setCurrentVersion] = useState(version.version);
  useEffect(() => {
    if (isTauri()) void getVersion().then(setCurrentVersion, console.error);
  }, []);
  async function launch(tool: string) {
    setError("");
    setOpening(tool);
    try {
      await invoke("toolbox_launch", { tool });
    } catch (cause) {
      setError(String(cause));
    } finally {
      setOpening(undefined);
    }
  }
  return <main className="toolbox">
    <header><h1>数学工具箱</h1><span>v{currentVersion}</span></header>
    <div className="toolbox-grid">
      {tools.map(({ id, name, label, icon: Icon, color }) => (
        <button key={id} type="button" disabled={updating || opening !== undefined} onClick={() => void launch(id)}>
          <span className={`toolbox-icon ${color}`}><Icon aria-hidden size={24} /></span>
          <strong>{name}</strong><span>{opening === id ? "正在打开…" : label}</span>
        </button>
      ))}
    </div>
    <p className="toolbox-status" role="status">{error}</p>
    <ToolboxUpdate onBusy={setUpdating} />
  </main>;
}
