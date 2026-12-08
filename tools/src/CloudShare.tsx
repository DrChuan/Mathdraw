import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useCloudAccount } from "./cloudAccount";
import "./cloud.css";

export type ShareRequest = { title: string; content: () => Promise<string> };
export type ShareNote = { id: string; from: string; title: string; time: number; digest: string };

export function ShareDialog({ request, close }: { request: ShareRequest | null; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [users, setUsers] = useState<string[]>([]);
  const [user, setUser] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!request) { dialog.current?.close(); return; }
    setUsers([]);
    setUser("");
    setMessage("");
    dialog.current?.showModal();
    let active = true;
    void invoke<string[]>("cloud_share_contacts").then(contacts => {
      if (!active) return;
      setUsers(contacts);
      setUser(contacts[0] ?? "");
      if (!contacts.length) setMessage("暂未发现其他账户。请让对方连接同一个 COS 桶并打开新版工具箱。");
    }).catch(cause => { if (active) setMessage(String(cause)); });
    return () => { active = false; };
  }, [request]);
  if (!isTauri()) return null;
  return <dialog ref={dialog} className="mathtool-cloud" aria-label="分享" onCancel={event => {
    event.preventDefault();
    if (!busy) close();
  }}>
    <header><strong>分享 {request?.title}</strong><button disabled={busy} onClick={close}>关闭</button></header>
    <form onSubmit={event => {
      event.preventDefault();
      if (!request || !user || busy) return;
      setBusy(true);
      setMessage("");
      void request.content().then(content => invoke("cloud_share_send", { recipient: user, title: request.title, content }))
        .then(close, cause => setMessage(String(cause))).finally(() => setBusy(false));
    }}>
      <label>接收用户<select value={user} disabled={busy || !users.length} onChange={event => setUser(event.target.value)}>
        {users.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <button disabled={busy || !user}>发送分享</button>
    </form>
    {message && <p role="status">{message}</p>}
  </dialog>;
}

function shareSummary(content: string): { image?: string; text: string } {
  try {
    const data = JSON.parse(content);
    if (Array.isArray(data)) {
      const drawings = data.filter(item => typeof item.content === "string");
      const image = drawings.find(item => typeof item.thumbnail === "string" && item.thumbnail.startsWith("data:image/png;base64,"))?.thumbnail;
      return { image, text: `${drawings.length} 张绘图 · ${data.length - drawings.length} 个文件夹` };
    }
    if (Array.isArray(data.slides)) return { text: `${data.slides.length} 页课件` };
    if (Array.isArray(data.data?.rows)) {
      const items = data.data.rows;
      const first = items[0]?.question ?? items[0];
      const stem = typeof first?.stem === "string" ? first.stem.slice(0, 220) : "";
      return { text: `${items.length} 道题${stem ? ` · ${stem}` : ""}` };
    }
  } catch { /* A format-specific handler validates the complete payload when receiving. */ }
  return { text: "可接收此分享" };
}

export function ShareInbox({ receive, destinations = ["接收"], closeAfterReceive = false }: {
  receive: (note: ShareNote, content: string, destination: number) => Promise<boolean>;
  destinations?: string[];
  closeAfterReceive?: boolean;
}) {
  const account = useCloudAccount();
  const dialog = useRef<HTMLDialogElement>(null);
  const [notes, setNotes] = useState<ShareNote[]>([]);
  const [preview, setPreview] = useState<{ id: string; content: string } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!account) { setNotes([]); return; }
    if (busy) return;
    let active = true;
    let checking = false;
    const refresh = async () => {
      if (checking) return;
      checking = true;
      try {
        const next = await invoke<ShareNote[]>("cloud_share_inbox");
        if (active) setNotes(next);
      } catch (cause) {
        if (active) setMessage(String(cause));
      } finally { checking = false; }
    };
    void refresh();
    const interval = window.setInterval(() => void refresh(), 15000);
    window.addEventListener("focus", refresh);
    return () => { active = false; window.clearInterval(interval); window.removeEventListener("focus", refresh); };
  }, [account, busy]);

  if (!account) return null;
  return <>
    {notes.length > 0 && <button className="cloud-inbox-button" onClick={() => dialog.current?.showModal()}>
      接收<b className="cloud-inbox-count">{notes.length}</b>
    </button>}
    <dialog className="mathtool-cloud" ref={dialog} aria-label="收到的分享" onCancel={event => { if (busy) event.preventDefault(); }}>
      <header><strong>收到的分享</strong><button disabled={busy} onClick={() => dialog.current?.close()}>关闭</button></header>
      {message && <p role="status">{message}</p>}
      {!notes.length && !message && <p>暂无待接收分享</p>}
      <ul>{notes.map(note => {
        const summary = preview?.id === note.id ? shareSummary(preview.content) : null;
        return <li key={note.id}><div><b>{note.title}</b><small>{note.from} · {new Date(note.time * 1000).toLocaleString("zh-CN")}</small>
          {summary && <div>{summary.image && <img width="100" src={summary.image} alt="绘图预览" />}<small>{summary.text}</small></div>}
        </div>
        <button disabled={busy} onClick={() => {
          if (summary) { setPreview(null); return; }
          setMessage("");
          void invoke<string>("cloud_share_read", { note }).then(content => setPreview({ id: note.id, content })).catch(cause => setMessage(String(cause)));
        }}>{summary ? "收起" : "预览"}</button>
        {destinations.map((label, index) => <button key={label} disabled={busy} onClick={() => {
          setBusy(true);
          setMessage("");
          const payload = preview?.id === note.id ? Promise.resolve(preview.content) : invoke<string>("cloud_share_read", { note });
          void payload.then(async content => {
            if (!await receive(note, content, index)) return;
            setNotes(previous => previous.filter(item => item.id !== note.id));
            await invoke("cloud_share_accept", { id: note.id });
            if (closeAfterReceive) dialog.current?.close();
          }).catch(cause => setMessage(String(cause))).finally(() => setBusy(false));
        }}>{label}</button>)}</li>;
      })}</ul>
    </dialog>
  </>;
}
