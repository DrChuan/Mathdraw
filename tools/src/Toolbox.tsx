import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { BookOpen, ClipboardList, DraftingCompass, Presentation } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import tide from "./assets/toolbox/founder-tide.svg";
import clover from "./assets/toolbox/founder-clover.svg";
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
  const [name, setName] = useState("数学工具箱");
  const [renameOpen, setRenameOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [renameError, setRenameError] = useState("");
  const [savingName, setSavingName] = useState(false);
  const renameDialog = useRef<HTMLDialogElement>(null);
  const nameField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let stop: (() => void) | undefined;
    void getVersion().then(value => { if (active) setCurrentVersion(value); }, console.error);
    void invoke<string>("toolbox_get_name").then(value => {
      if (active) setName(value);
    }, error => {
      if (active) setError(`无法读取工具箱名称：${error}`);
    });
    void listen("toolbox-rename", () => setRenameOpen(true)).then(unlisten => {
      if (active) stop = unlisten;
      else unlisten();
    }).catch(console.error);
    return () => { active = false; stop?.(); };
  }, []);

  useEffect(() => { document.title = name; }, [name]);

  useEffect(() => {
    const dialog = renameDialog.current;
    if (!dialog) return;
    if (!renameOpen) {
      setDraft(name);
      if (dialog.open) dialog.close();
    } else if (!dialog.open) {
      setRenameError("");
      dialog.showModal();
      nameField.current?.select();
    }
  }, [renameOpen, name]);

  async function saveName() {
    if (savingName || !draft.trim()) return;
    setSavingName(true);
    setRenameError("");
    try {
      const saved = await invoke<string>("toolbox_set_name", { name: draft });
      setName(saved);
      setRenameOpen(false);
    } catch (cause) {
      setRenameError(String(cause));
    } finally {
      setSavingName(false);
    }
  }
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
    <header><h1>{name}</h1><span>v{currentVersion}</span></header>
    <div className="toolbox-grid">
      {tools.map(({ id, name, label, icon: Icon, color }) => (
        <button key={id} type="button" disabled={updating || opening !== undefined} onClick={() => void launch(id)}>
          <span className={`toolbox-icon ${color}`}><Icon aria-hidden size={24} /></span>
          <strong>{name}</strong><span>{opening === id ? "正在打开…" : label}</span>
        </button>
      ))}
    </div>
    {error && <p className="toolbox-status" role="status">{error}</p>}
    <footer className="toolbox-founders">
      <img src={tide} alt="回潮" width={30} height={30} draggable={false} />
      <img src={clover} alt="四叶草" width={30} height={30} draggable={false} />
    </footer>
    <dialog className="toolbox-rename" ref={renameDialog} aria-labelledby="toolbox-rename-heading"
      onCancel={event => { event.preventDefault(); if (!savingName) setRenameOpen(false); }}>
      <form onSubmit={event => { event.preventDefault(); void saveName(); }}>
        <h2 id="toolbox-rename-heading">修改工具箱名称</h2>
        <label>工具箱名称
          <input ref={nameField} value={draft} onChange={event => setDraft(event.target.value)}
            required disabled={savingName} />
        </label>
        {renameError && <p className="toolbox-status" role="alert">{renameError}</p>}
        <div className="toolbox-update-actions">
          <button type="button" disabled={savingName} onClick={() => setRenameOpen(false)}>取消</button>
          <button type="submit" className="toolbox-update-primary" disabled={savingName || !draft.trim()}>保存</button>
        </div>
      </form>
    </dialog>
    <ToolboxUpdate onBusy={setUpdating} />
  </main>;
}
