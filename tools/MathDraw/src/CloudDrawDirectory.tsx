import { ArrowUp, ChevronDown, ChevronRight, Cloud, CloudUpload, FileText, Folder, FolderOpen,
  FolderPlus, FolderSymlink, MoreHorizontal, Pencil, RefreshCw, Share2, Trash2, X } from "lucide-react";
import "./cloudDirectory.css";
import { drawThumbnail } from "./cloudThumbnail";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { cloudWriteMessage, type CloudVersion, type CloudWrite } from "../../src/CloudPanel";

export type DrawingSnapshot = { title: string; content: string; thumbnail: string };
export type DrawingEntry = { id: string; parent: string | null; name: string; folder: boolean; thumbnail: string; version: CloudVersion | null };
type Response = { items: DrawingEntry[]; warning: string | null };

function rowKey(row: DrawingEntry) { return row.version?.id ?? row.id; }
function entryName(row: DrawingEntry) { return row.name.replace(/ · 并行版本$/, ""); }

function pathTo(folder: string | null, rows: DrawingEntry[]) {
  const path: DrawingEntry[] = [];
  for (let id = folder; id;) {
    const row = rows.find(entry => entry.id === id && entry.folder);
    if (!row || path.some(entry => entry.id === id)) break;
    path.unshift(row);
    id = row.parent;
  }
  return path;
}

export function CloudDrawDirectory({ mode, base, close, snapshot, saved, open, share }: {
  mode: "browse" | "save" | null;
  base: CloudVersion | null;
  close: () => void;
  snapshot: () => Promise<DrawingSnapshot>;
  saved: (content: string, result: CloudWrite) => void;
  open: (content: string, version: CloudVersion) => boolean;
  share: (entry: DrawingEntry, rows: DrawingEntry[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<DrawingEntry | null>(null);
  const previewCache = useRef(new Map<string, string>());
  const [, updatePreview] = useState(0);
  const [rows, setRows] = useState<DrawingEntry[]>([]);
  const [folder, setFolder] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selection, setSelection] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null | undefined>(undefined);
  const [menu, setMenu] = useState<{ entry: DrawingEntry; x: number; y: number } | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [edit, setEdit] = useState<{ kind: "create" | "rename"; entry?: DrawingEntry; name: string } | null>(null);
  const [move, setMove] = useState<{ entry: DrawingEntry; destination: string } | null>(null);
  const [copy, setCopy] = useState(false);

  async function refresh(refresh = true) {
    const result = await invoke<Response>("cloud_draw_tree", { refresh });
    setRows(result.items);
    setFolder(current => current && !result.items.some(row => row.folder && row.id === current) ? null : current);
    return result;
  }

  async function run(work: () => Promise<string | undefined>) {
    setBusy(true);
    setNotice("");
    try { setNotice(await work() ?? ""); }
    catch (cause) { setNotice(String(cause)); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!mode) { dialog.current?.close(); return; }
    setRows([]);
    setMenu(null);
    setEdit(null);
    setMove(null);
    setSelection(null);
    setCopy(false);
    setFolder(null);
    if (!dialog.current?.open) dialog.current?.showModal();
    void run(async () => {
      const result = await refresh();
      const existing = result.items.find(row => row.id === base?.document);
      setFolder(existing?.parent ?? null);
      setExpanded(new Set(pathTo(existing?.parent ?? null, result.items).map(row => row.id)));
      setSelection(existing ? rowKey(existing) : null);
      setName(existing ? entryName(existing) : "");
      return result.warning ?? undefined;
    });
  }, [mode]);

  useEffect(() => {
    if (!mode) return;
    let active = true;
    const missing = rows.filter(row => row.parent === folder && !row.thumbnail && row.version);
    void (async () => {
      for (const row of missing) {
        const id = row.version!.id;
        if (!active) return;
        if (previewCache.current.has(id)) continue;
        try {
          const drawing = await invoke<{ content: string }>("cloud_open_document", { id });
          const thumbnail = await drawThumbnail(drawing.content);
          if (active) {
            previewCache.current.set(id, thumbnail);
            updatePreview(value => value + 1);
          }
        } catch {
          if (active) previewCache.current.set(id, "");
        }
      }
    })();
    return () => { active = false; };
  }, [mode, folder, rows]);

  async function change(entry: DrawingEntry | undefined, target: string | null, name: string, deleted = false) {
    const warning = await invoke<string | null>("cloud_draw_change", { id: entry?.id ?? null, parent: target, name, deleted });
    await refresh(false);
    setMenu(null);
    setEdit(null);
    return warning ? `已保存在本机，待上传。${warning}` : undefined;
  }

  function navigate(target: string | null) {
    setFolder(target);
    setSelection(null);
    setMenu(null);
    setEdit(null);
    setMove(null);
    setExpanded(previous => new Set([...previous, ...pathTo(target, rows).map(row => row.id)]));
  }

  function dragStart(event: DragEvent, entry: DrawingEntry) {
    drag.current = entry;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", entry.id);
  }

  function dragOver(event: DragEvent, target: string | null) {
    if (!drag.current || busy || drag.current.id === target || drag.current.parent === target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTarget(target);
  }

  function drop(event: DragEvent, target: string | null) {
    event.preventDefault();
    event.stopPropagation();
    const entry = drag.current;
    drag.current = null;
    setDropTarget(undefined);
    if (entry && entry.id !== target && entry.parent !== target && !busy)
      void run(() => change(entry, target, entryName(entry)));
  }

  function context(entry: DrawingEntry, x: number, y: number) {
    setSelection(rowKey(entry));
    const bounds = dialog.current?.getBoundingClientRect();
    if (!bounds) return;
    setMenu({ entry, x: Math.max(8, Math.min(x - bounds.left, bounds.width - 155)),
      y: Math.max(8, Math.min(y - bounds.top, bounds.height - 174)) });
  }

  function activate(entry: DrawingEntry) {
    if (entry.folder) { navigate(entry.id); return; }
    if (mode === "save") { setName(entryName(entry)); return; }
    const id = entry.version?.id;
    if (!id) return;
    void run(async () => {
      const item = await invoke<{ content: string; version: CloudVersion }>("cloud_open_document", { id });
      if (open(item.content, item.version)) close();
      return undefined;
    });
  }

  function shareEntry(entry: DrawingEntry) {
    setMenu(null);
    share(entry, rows.map(row => ({ ...row,
      thumbnail: row.thumbnail || (row.version && previewCache.current.get(row.version.id)) || "" })));
  }

  function remove(entry: DrawingEntry) {
    setMenu(null);
    if (!window.confirm(`删除“${entry.name}”${entry.folder ? "及其目录内容" : ""}？`)) return;
    void run(async () => {
      const warning = await change(entry, entry.parent, entryName(entry), true);
      setSelection(null);
      return warning;
    });
  }

  function rename(entry: DrawingEntry) {
    setMenu(null);
    setMove(null);
    setEdit({ kind: "rename", entry, name: entryName(entry) });
  }

  const breadcrumbs = pathTo(folder, rows);
  const children = rows.filter(row => row.parent === folder);
  const selected = rows.find(row => rowKey(row) === selection);

  function tree(parent: string | null): ReactNode {
    return rows.filter(row => row.folder && row.parent === parent).map(row => {
      const nested = rows.some(child => child.folder && child.parent === row.id);
      const isExpanded = expanded.has(row.id);
      const toggle = () => setExpanded(previous => {
        const next = new Set(previous);
        if (isExpanded) next.delete(row.id); else next.add(row.id);
        return next;
      });
      return <li key={row.id}>
        <div className="cloud-tree-line" data-current={folder === row.id} data-drop={dropTarget === row.id}
          onDragOver={event => dragOver(event, row.id)} onDrop={event => drop(event, row.id)}>
          {nested ? <button type="button" className="cloud-tree-arrow" onClick={toggle}
            aria-expanded={isExpanded} aria-label={`${isExpanded ? "收起" : "展开"}${row.name}`}>
            {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button> : <span className="cloud-tree-arrow" />}
          <button type="button" className="cloud-tree-label" aria-current={folder === row.id ? "location" : undefined}
            draggable onDragStart={event => dragStart(event, row)}
            onDragEnd={() => { drag.current = null; setDropTarget(undefined); }}
            onClick={() => navigate(row.id)} onContextMenu={event => { event.preventDefault(); context(row, event.clientX, event.clientY); }}
            onKeyDown={event => {
              if (!nested) return;
              if ((event.key === "ArrowRight" && !isExpanded) || (event.key === "ArrowLeft" && isExpanded)) {
                event.preventDefault();
                toggle();
              }
            }}>
            {folder === row.id ? <FolderOpen size={16} /> : <Folder size={16} />}<span>{row.name}</span>
          </button>
        </div>
        {nested && isExpanded && <ul>{tree(row.id)}</ul>}
      </li>;
    });
  }

  return <dialog className="mathtool-cloud cloud-draw-directory" ref={dialog} aria-labelledby="cloud-draw-heading"
    onClick={event => { if (menu && !(event.target as HTMLElement).closest(".cloud-file-menu")) setMenu(null); }}
    onCancel={event => {
      event.preventDefault();
      if (menu) setMenu(null);
      else if (edit || move) { setEdit(null); setMove(null); }
      else if (!busy) close();
    }}>
    <header className="cloud-directory-header">
      <h2 id="cloud-draw-heading"><Cloud size={21} />{mode === "save" ? "保存到云端" : "云端绘图"}</h2>
      <button className="cloud-directory-icon" aria-label="关闭" title="关闭" disabled={busy} onClick={close}><X size={19} /></button>
    </header>
    <section className="cloud-file-toolbar" aria-label="文件操作">
      <button className="cloud-directory-icon" title="返回上一级" aria-label="返回上一级" disabled={busy || folder === null}
        onClick={() => navigate(breadcrumbs.at(-1)?.parent ?? null)}><ArrowUp size={17} /></button>
      <nav className="cloud-file-path" aria-label="当前路径">
        <button onClick={() => navigate(null)} aria-current={folder === null ? "location" : undefined}>云端绘图</button>
        {breadcrumbs.map(row => <div key={row.id}><ChevronRight size={13} />
          <button onClick={() => navigate(row.id)} aria-current={folder === row.id ? "location" : undefined}>{row.name}</button></div>)}
      </nav>
      <button type="button" disabled={busy} onClick={() => { setMove(null); setEdit({ kind: "create", name: "" }); }}>
        <FolderPlus size={17} />新建文件夹
      </button>
      <button className="cloud-directory-icon" title="刷新" aria-label="刷新" disabled={busy}
        onClick={() => void run(async () => (await refresh()).warning ?? undefined)}><RefreshCw size={17} /></button>
    </section>
    <div className="cloud-file-browser" aria-busy={busy}>
      <aside aria-label="文件夹目录">
        <h3>文件夹</h3>
        <div className="cloud-tree-line" data-current={folder === null} data-drop={dropTarget === null}
          onDragOver={event => dragOver(event, null)} onDrop={event => drop(event, null)}>
          <button className="cloud-tree-label" aria-current={folder === null ? "location" : undefined} onClick={() => navigate(null)}>
            <Cloud size={16} /><span>云端绘图</span>
          </button>
        </div>
        <ul className="cloud-tree">{tree(null)}</ul>
      </aside>
      <div className="cloud-file-content" onClick={e => { if (e.target === e.currentTarget) setSelection(null); }}>
        <div className="cloud-file-columns"><span>名称</span><span>修改时间</span><span aria-hidden="true" /></div>
        {children.length > 0 ? <ul aria-label="当前目录内容">
          {children.map(row => {
            const key = rowKey(row);
            const thumbnail = row.thumbnail || (row.version && previewCache.current.get(row.version.id));
            return <li key={key} data-selected={selection === key} data-drop={dropTarget === row.id}
              onContextMenu={event => { event.preventDefault(); context(row, event.clientX, event.clientY); }}
              draggable={!busy} onDragStart={event => dragStart(event, row)}
              onDragEnd={() => { drag.current = null; setDropTarget(undefined); }}
              onDragOver={event => { if (row.folder) dragOver(event, row.id); }} onDrop={event => { if (row.folder) drop(event, row.id); }}>
              <button className="cloud-file-name" aria-pressed={selection === key} disabled={busy}
                onClick={() => { setSelection(key); if (mode === "save" && !row.folder) setName(entryName(row)); }}
                onDoubleClick={() => activate(row)}
                onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); activate(row); } }}>
                <span className={row.folder ? "cloud-file-folder" : "cloud-file-thumb"} aria-hidden="true">
                  {row.folder ? <Folder size={23} /> : thumbnail ? <img src={thumbnail} alt="" /> : <FileText size={20} />}
                </span><span className="cloud-file-caption">{row.name}</span>
              </button>
              <span className="cloud-file-date">{row.version ? new Date(row.version.time * 1000).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" }) : "—"}</span>
              <button className="cloud-directory-icon" aria-label={`${row.name}的操作`} disabled={busy} onClick={event => {
                event.stopPropagation();
                const button = event.currentTarget.getBoundingClientRect();
                context(row, button.left - 122, button.bottom + 3);
              }}><MoreHorizontal size={18} /></button>
            </li>;
          })}
        </ul> : <div className="cloud-empty-folder"><FolderOpen size={36} /><p>{busy ? "正在读取目录…" : "此文件夹为空"}</p></div>}
      </div>
    </div>
    {menu && <div className="cloud-file-menu" aria-label={`${menu.entry.name}的操作`} style={{ left: menu.x, top: menu.y }}>
      <button onClick={() => { setMenu(null); activate(menu.entry); }}><FolderOpen size={15} />打开</button>
      <button onClick={() => rename(menu.entry)}><Pencil size={15} />重命名</button>
      <button onClick={() => { setMove({ entry: menu.entry, destination: menu.entry.parent ?? "" }); setEdit(null); setMenu(null); }}><FolderSymlink size={15} />移动到…</button>
      <button onClick={() => shareEntry(menu.entry)}><Share2 size={15} />分享</button>
      <button className="cloud-file-delete" onClick={() => remove(menu.entry)}><Trash2 size={15} />删除</button>
    </div>}
    <footer className="cloud-file-footer">
      {edit ? <form className="cloud-file-inline-form" onSubmit={event => {
        event.preventDefault();
        void run(() => change(edit.entry, edit.entry ? edit.entry.parent : folder, edit.name));
      }}>
        <label>{edit.kind === "create" ? "文件夹名称" : "新名称"}<input autoFocus required value={edit.name}
          onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
        <button type="button" disabled={busy} onClick={() => setEdit(null)}>取消</button>
        <button className="cloud-file-primary" disabled={busy}>确认</button>
      </form> : move ? <form className="cloud-file-inline-form" onSubmit={event => {
        event.preventDefault();
        void run(async () => {
          const result = await change(move.entry, move.destination || null, entryName(move.entry));
          setMove(null);
          setSelection(null);
          return result;
        });
      }}>
        <label>目标文件夹<select value={move.destination} onChange={event => setMove({ ...move, destination: event.target.value })}>
          <option value="">云端绘图</option>
          {rows.filter(row => row.folder && !pathTo(row.id, rows).some(ancestor => ancestor.id === move.entry.id)).map(row =>
            <option value={row.id} key={row.id}>{pathTo(row.id, rows).map(ancestor => ancestor.name).join(" / ")}</option>)}
        </select></label>
        <button type="button" disabled={busy} onClick={() => setMove(null)}>取消</button>
        <button className="cloud-file-primary" disabled={busy || (move.destination || null) === move.entry.parent}>移动</button>
      </form> : mode === "save" ? <form className="cloud-file-inline-form" onSubmit={event => {
        event.preventDefault();
        void run(async () => {
          const data = await snapshot();
          const result = await invoke<CloudWrite>("cloud_draw_save", { file: { ...data, name: name.trim() || data.title, parent: folder, base: copy ? null : base } });
          saved(data.content, result);
          if (!result.warning) close();
          else await refresh(false);
          return cloudWriteMessage(result);
        });
      }}>
        <label>文件名<input value={name} placeholder="使用当前绘图名称" onChange={e => setName(e.target.value)} /></label>
        {base && <label className="cloud-save-copy"><input type="checkbox" checked={copy} onChange={e => setCopy(e.target.checked)} />另存为新文件</label>}
        <button type="button" disabled={busy} onClick={close}>取消</button>
        <button className="cloud-file-primary" disabled={busy}><CloudUpload size={17} />保存到此处</button>
      </form> : <div className="cloud-file-status">
        <span>{children.length} 个项目{selected ? ` · 已选中 ${selected.name}` : ""}</span>
        <button className="cloud-file-primary" disabled={busy || !selected} onClick={() => { if (selected) activate(selected); }}>打开</button>
      </div>}
      {notice && <p className="cloud-file-notice" role="status">{notice}</p>}
    </footer>
  </dialog>;
}
