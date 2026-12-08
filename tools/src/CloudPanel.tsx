import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import "./cloud.css";
import { useCloudAccount } from "./cloudAccount";

export interface CloudVersion {
  profile: string;
  document: string;
  id: string;
  parents: string[];
  title: string;
  digest: string;
  time: number;
}
type Row = CloudVersion & { head: boolean; pending: boolean };
type Listing = { items: Row[]; warning: string | null };
export type CloudWrite = { version: CloudVersion; warning: string | null };

export function CloudPanel({ listing, action, open, extra, disabled, hideTrigger, onOpenChange, showHistory = false }: {
  listing: string;
  action: (run: (work: () => Promise<string>) => void) => ReactNode;
  open: (version: CloudVersion) => Promise<string | undefined>;
  extra?: ReactNode;
  disabled?: boolean;
  hideTrigger?: boolean;
  onOpenChange?: (open: boolean) => void;
  showHistory?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [history, setHistory] = useState(showHistory);
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState("");
  const [notice, setNotice] = useState("");

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setWarning("");
    setNotice("");
    try { await work(); } catch (error) { setWarning(String(error)); }
    finally { setBusy(false); }
  }

  async function reload(refresh = true) {
    const next = await invoke<Listing>(listing, { refresh });
    setRows(next.items);
    setWarning(next.warning ?? "");
  }

  if (!isTauri()) return null;
  return <>
    <button type="button" hidden={hideTrigger} disabled={disabled} onClick={() => {
      setRows([]);
      onOpenChange?.(true);
      dialog.current?.showModal();
      void run(() => reload());
    }}>云同步</button>
    <dialog className="mathtool-cloud" ref={dialog} aria-label="云同步" onClose={() => onOpenChange?.(false)} onCancel={event => {
      if (busy) event.preventDefault();
    }}>
      <header><strong>云同步</strong><button type="button" disabled={busy} onClick={() => dialog.current?.close()}>关闭</button></header>
      <fieldset disabled={busy}>
        <div className="mathtool-cloud-actions">
          {action(work => void run(async () => {
            const note = await work();
            await reload(false);
            setNotice(note);
          }))}
          <button type="button" onClick={() => void run(() => reload())}>刷新并重试上传</button>
        </div>
      </fieldset>
      {extra}
      {warning && <p role="alert">{warning}</p>}
      {notice && <p role="status">{notice}</p>}
      <label><input type="checkbox" checked={history} onChange={event => setHistory(event.target.checked)} /> 显示历史版本</label>
      <ul aria-label="云端版本">
        {rows.filter(row => history || row.head || row.pending).map(row => {
          const branches = rows.filter(candidate => candidate.document === row.document && candidate.head).length;
          return <li key={row.id}>
            <div><b>{row.title || "未命名"}</b><small>
              {new Date(row.time * 1000).toLocaleString("zh-CN")}
              {row.pending ? " · 待上传" : row.head && branches > 1 ? " · 并行版本" : ""}
            </small></div>
            <button type="button" disabled={busy} onClick={() => void run(async () => {
              const result = await open(row);
              if (result) {
                await reload(false);
                setNotice(result);
              } else dialog.current?.close();
            })}>打开本版本</button>
          </li>;
        })}
      </ul>
      {!rows.length && !busy && !warning && <p>暂无云端版本</p>}
    </dialog>
  </>;
}

export function rememberCloudBinding(scope: string, document: string, version: CloudVersion | null) {
  try {
    localStorage.setItem(`mathtool-cloud-${scope}`, JSON.stringify({ document, version }));
  } catch { /* Recovery is still available when the webview cannot store this association. */ }
}

export function recoverCloudBinding(scope: string, document: string): CloudVersion | null {
  try {
    const binding = JSON.parse(localStorage.getItem(`mathtool-cloud-${scope}`) ?? "null");
    return binding?.document === document ? binding.version : null;
  } catch { return null; }
}

export function saveCloudDocument(title: string, content: string, base: CloudVersion | null) {
  return invoke<CloudWrite>("cloud_save_document", { title, content, base });
}

export function cloudWriteMessage(result: CloudWrite) {
  return result.warning ? `已保存在本机，待上传。 ${result.warning}` : "已保存到云端";
}

export function CloudDocuments({ base, setBase, saved, snapshot, load, disabled }: {
  base: CloudVersion | null;
  setBase: (version: CloudVersion) => void;
  saved: (content: string, result: CloudWrite) => void;
  snapshot: () => Promise<{ title: string; content: string }>;
  load: (content: string) => boolean | Promise<boolean>;
  disabled?: boolean;
}) {
  return <CloudPanel listing="cloud_documents" disabled={disabled}
    action={run => {
      async function save(copy: boolean) {
        const { title, content } = await snapshot();
        const result = await saveCloudDocument(title, content, copy ? null : base);
        saved(content, result);
        return cloudWriteMessage(result);
      }
      return <>
        <button type="button" onClick={() => run(() => save(false))}>保存到云端</button>
        {base && <button type="button" onClick={() => run(() => save(true))}>另存云端副本</button>}
      </>;
    }}
    open={async row => {
      const result = await invoke<{ content: string; version: CloudVersion }>("cloud_open_document", { id: row.id });
      if (!await load(result.content)) return "未打开此版本";
      setBase(result.version);
      return undefined;
    }} />;
}

export function CloudLibrary({ reloadLibrary, disabled }: { reloadLibrary: () => Promise<void>; disabled?: boolean }) {
  const account = useCloudAccount();
  const [manualOpen, setManualOpen] = useState(false);
  const [last, setLast] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState("");
  const [probeError, setProbeError] = useState("");
  const busy = useRef(false);
  const stamp = useRef<string | null | undefined>(undefined);
  const deadline = useRef(0);
  const retryAfter = useRef(0);
  const attemptedCloud = useRef<string | undefined>(undefined);
  const localKey = `library-stamp-v2:${location.search}:${account}`;
  const reload = useRef(reloadLibrary);
  reload.current = reloadLibrary;

  async function sync(version: string | null, current?: string | null) {
    if (busy.current) return "正在同步到云端";
    busy.current = true;
    setRunning(true);
    setProbeError("");
    let successful = false;
    try {
      const before = current === undefined ? await invoke<string | null>("cloud_library_stamp") : current;
      const result = await invoke<string>("cloud_sync_library", { version });
      successful = /^已|^本机与云端已同步/.test(result) && !/待上传|待同步|排队/.test(result);
      if (version || result.startsWith("已下载")) await reload.current();
      const empty = result === "本机和云端都没有可同步的资料";
      if (successful || empty) {
        const applied = !!version || result.startsWith("已下载");
        stamp.current = applied ? await invoke<string | null>("cloud_library_stamp") : before;
        try { localStorage.setItem(localKey, JSON.stringify(stamp.current)); } catch { /* The session still remembers the saved state. */ }
        if (successful && result !== "本机与云端已同步") {
          const time = Date.now();
          setLast(time);
          try { localStorage.setItem(`library-sync:${account}`, String(time)); } catch { /* The current session still shows the time. */ }
        }
      } else if (/并行版本|两份均已保留|请打开要采用的版本/.test(result)) {
        stamp.current = before;
      }
      setProblem(successful || empty ? "" : result);
      return result;
    } catch (error) {
      setProblem(String(error));
      return String(error);
    } finally {
      deadline.current = Date.now() + (successful ? 45_000 : 15_000);
      retryAfter.current = successful ? 0 : Date.now() + 15_000;
      busy.current = false;
      setRunning(false);
    }
  }

  useEffect(() => {
    try {
      const stored = localStorage.getItem(localKey);
      stamp.current = stored === null ? undefined : JSON.parse(stored);
    } catch { stamp.current = undefined; }
    deadline.current = 0;
    retryAfter.current = 0;
    attemptedCloud.current = undefined;
    setProblem("");
    setProbeError("");
    try { setLast(account ? Number(localStorage.getItem(`library-sync:${account}`)) || null : null); }
    catch { setLast(null); }
  }, [account, localKey]);

  useEffect(() => {
    if (!account || disabled || manualOpen || !isTauri()) return;
    let active = true;
    let checking = false;
    const check = async () => {
      if (checking || busy.current) return;
      checking = true;
      try {
        const current = await invoke<string | null>("cloud_library_stamp");
        if (!active || busy.current) return;
        const now = Date.now();
        if (stamp.current !== current && now >= retryAfter.current) {
          await sync(null, current);
          return;
        }
        if (now < deadline.current) return;
        deadline.current = now + 45_000;
        const cloud = await invoke<{ signature: string; changed: boolean; pending: boolean }>("cloud_library_probe");
        if (!active || busy.current) return;
        setProbeError("");
        if (cloud.pending || (cloud.changed && cloud.signature !== attemptedCloud.current)) {
          attemptedCloud.current = cloud.signature;
          await sync(null, current);
        }
      } catch (error) {
        if (active) setProbeError(String(error));
      } finally { checking = false; }
    };
    const changed = () => { retryAfter.current = 0; void check(); };
    const online = () => { deadline.current = 0; retryAfter.current = 0; attemptedCloud.current = undefined; void check(); };
    void check();
    const timer = window.setInterval(() => void check(), 1200);
    window.addEventListener("online", online);
    window.addEventListener("mathtool-library-changed", changed);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("online", online);
      window.removeEventListener("mathtool-library-changed", changed);
    };
  }, [account, disabled, manualOpen]);

  if (!account) return null;
  const statusError = problem || probeError;
  return <div className="library-sync-status">
    <span role="status" title={statusError}>{running ? "正在同步到云端"
      : statusError ? "同步需要处理" : last ? `上次同步 ${new Date(last).toLocaleString("zh-CN")}` : "尚无同步记录"}</span>
    {(statusError || running) && last && <small>上次同步 {new Date(last).toLocaleString("zh-CN")}</small>}
    <CloudPanel listing="cloud_library_versions" disabled={disabled || running} hideTrigger={!statusError}
      onOpenChange={setManualOpen}
      extra={<p role="status">{statusError}</p>}
      action={run => <button type="button" onClick={() => run(() => sync(null))}>手动同步</button>}
      open={async row => {
        if (!window.confirm("载入这个云端版本？当前资料会先保留为可恢复版本。")) return "未载入云端版本";
        return sync(row.id);
      }} />
  </div>;
}
