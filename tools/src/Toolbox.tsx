import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { BookOpen, ClipboardList, DraftingCompass, Presentation } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import tide from "./assets/toolbox/founder-tide.svg";
import clover from "./assets/toolbox/founder-clover.svg";
import quoteList from "../../无厘头荒诞句子精选557条.txt?raw";
import version from "../package.json";
import { useCloudWindowTitle } from "./cloudAccount";
import CloudSettings from "./CloudSettings";
import ToolboxUpdate from "./ToolboxUpdate";
import "./toolbox.css";

const tools = [
  { id: "draw", name: "MathDraw", label: "数学绘图", icon: DraftingCompass, color: "blue" },
  { id: "slides", name: "MathSlides", label: "数学课件", icon: Presentation, color: "violet" },
  { id: "problems", name: "ProblemManager", label: "数学题库", icon: BookOpen, color: "green" },
  { id: "papers", name: "PaperManager", label: "套卷管理", icon: ClipboardList, color: "amber" },
] as const;

const quotes = Array.from(quoteList.matchAll(/^\d+\. ([^\r\n]+)$/gm), match => match[1]);
const millisecondsPerMinute = 60_000;
const maxQuoteInterval = Math.floor(2_147_483_647 / millisecondsPerMinute);

export default function Toolbox() {
  const [error, setError] = useState("");
  const [opening, setOpening] = useState<string>();
  const [updating, setUpdating] = useState(false);
  const [currentVersion, setCurrentVersion] = useState(version.version);
  const [name, setName] = useState("数学工具箱");
  const [quoteIndex, setQuoteIndex] = useState(() => Math.floor(Math.random() * quotes.length));
  const [quoteInterval, setQuoteInterval] = useState(30);
  const [setting, setSetting] = useState<"name" | "quoteInterval">();
  const [draft, setDraft] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [saving, setSaving] = useState(false);
  const settingsDialog = useRef<HTMLDialogElement>(null);
  const settingsField = useRef<HTMLInputElement>(null);
  const editingInterval = setting === "quoteInterval";
  const quote = quotes[quoteIndex];

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const stops: (() => void)[] = [];
    void getVersion().then(value => { if (active) setCurrentVersion(value); }, console.error);
    void invoke<string>("toolbox_get_name").then(value => {
      if (active) setName(value);
    }, error => {
      if (active) setError(`无法读取工具箱名称：${error}`);
    });
    void invoke<number>("toolbox_get_quote_interval").then(value => {
      if (active) setQuoteInterval(value);
    }, error => {
      if (active) setError(`无法读取句子更换间隔：${error}`);
    });
    for (const [event, field] of [["toolbox-rename", "name"], ["toolbox-quote-interval", "quoteInterval"]] as const) {
      void listen(event, () => setSetting(current => current ?? field)).then(unlisten => {
        if (active) stops.push(unlisten);
        else unlisten();
      }).catch(console.error);
    }
    return () => { active = false; stops.forEach(stop => stop()); };
  }, []);

  useCloudWindowTitle(name);

  useEffect(() => {
    if (quotes.length < 2) return;
    const timer = window.setInterval(() => {
      const next = Math.floor(Math.random() * (quotes.length - 1));
      setQuoteIndex(current => next >= current ? next + 1 : next);
    }, quoteInterval * millisecondsPerMinute);
    return () => window.clearInterval(timer);
  }, [quoteInterval]);

  useEffect(() => {
    const dialog = settingsDialog.current;
    if (!dialog) return;
    if (!setting) {
      dialog.close();
    } else {
      setDraft(setting === "name" ? name : String(quoteInterval));
      setSettingsError("");
      dialog.showModal();
    }
  }, [setting, name, quoteInterval]);

  async function saveSetting() {
    if (saving || !setting || !settingsField.current?.reportValidity() || !draft.trim()) return;
    setSaving(true);
    setSettingsError("");
    try {
      if (editingInterval) {
        const minutes = Number(draft);
        await invoke("toolbox_set_quote_interval", { minutes });
        setQuoteInterval(minutes);
      } else {
        setName(await invoke<string>("toolbox_set_name", { name: draft }));
      }
      setSetting(undefined);
    } catch (cause) {
      setSettingsError(String(cause));
    } finally {
      setSaving(false);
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
    <header><h1>{name}</h1><CloudSettings /><span>v{currentVersion}</span></header>
    <div className="toolbox-grid">
      {tools.map(({ id, name, label, icon: Icon, color }) => (
        <button key={id} type="button" disabled={updating || opening !== undefined} onClick={() => void launch(id)}>
          <span className={`toolbox-icon ${color}`}><Icon aria-hidden size={24} /></span>
          <strong>{name}</strong><span>{opening === id ? "正在打开…" : label}</span>
        </button>
      ))}
    </div>
    {error && <p className="toolbox-status" role="status">{error}</p>}
    <footer className="toolbox-footer">
      {quote && <p className="toolbox-quote" title={quote}>{quote}</p>}
      <div className="toolbox-founders">
        <img src={tide} alt="回潮" width={30} height={30} draggable={false} />
        <img src={clover} alt="四叶草" width={30} height={30} draggable={false} />
      </div>
    </footer>
    <dialog className="toolbox-settings" ref={settingsDialog} aria-labelledby="toolbox-settings-heading"
      onCancel={event => { event.preventDefault(); if (!saving) setSetting(undefined); }}>
      <form onSubmit={event => { event.preventDefault(); void saveSetting(); }}>
        <h2 id="toolbox-settings-heading">{editingInterval ? "设置句子更换间隔" : "修改工具箱名称"}</h2>
        <label>{editingInterval ? "间隔（分钟）" : "工具箱名称"}
          <input ref={settingsField} value={draft} onChange={event => setDraft(event.target.value)}
            type={editingInterval ? "number" : "text"}
            min={editingInterval ? 1 : undefined} max={editingInterval ? maxQuoteInterval : undefined}
            step={editingInterval ? 1 : undefined} required disabled={saving} />
        </label>
        {settingsError && <p className="toolbox-status" role="alert">{settingsError}</p>}
        <div className="toolbox-update-actions">
          <button type="button" disabled={saving} onClick={() => setSetting(undefined)}>取消</button>
          <button type="submit" className="toolbox-update-primary" disabled={saving || !draft.trim()}>保存</button>
        </div>
      </form>
    </dialog>
    <ToolboxUpdate onBusy={setUpdating} />
  </main>;
}
