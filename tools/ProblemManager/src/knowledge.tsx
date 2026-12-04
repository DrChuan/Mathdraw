import { useState, type DragEvent } from "react";
import { bookOutline, chapterBranch } from "./books";
import { descendants, knowledgeSeparator, toggleValue, uid, type Chapter, type KnowledgeNode } from "./domain";
import { KnowledgeExpansion, Modal } from "./ui";

type DropPosition = "before" | "inside" | "after";
type DropTarget = { id: string | null; position: DropPosition };

type KnowledgeChanges = Map<string, string | undefined>;

function toChapters(tree: KnowledgeNode[]) {
  return tree.flatMap(descendants).map(path => {
    const separator = path.lastIndexOf(knowledgeSeparator);
    return {
      id: path,
      title: separator < 0 ? path : path.slice(separator + knowledgeSeparator.length),
      parent_id: separator < 0 ? null : path.slice(0, separator),
    };
  });
}

export function KnowledgeEditor({ tree, busy, status, close, save }: {
  tree: KnowledgeNode[]; busy: boolean; status: string; close: () => void;
  save: (paths: string[], changes: KnowledgeChanges) => Promise<void>;
}) {
  const [original] = useState(() => toChapters(tree));
  const [nodes, setNodes] = useState(original);
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [error, setError] = useState("");
  const [dragId, setDragId] = useState("");
  const [dropTarget, setDropTarget] = useState<DropTarget>();
  const outline = bookOutline(nodes);
  const paths = new Map<string, string>();
  for (const { chapter } of outline) {
    const parent = chapter.parent_id === null ? undefined : paths.get(chapter.parent_id);
    paths.set(chapter.id, parent ? parent + knowledgeSeparator + chapter.title : chapter.title);
  }
  const active = nodes.find(node => node.id === selected);
  const branch = chapterBranch(outline, selected);
  const dragged = dragId ? nodes.find(node => node.id === dragId) : undefined;
  const draggedBranch = dragged ? chapterBranch(outline, dragged.id) : undefined;
  const siblings = nodes.filter(node => node.parent_id === active?.parent_id);
  const position = siblings.findIndex(node => node.id === selected);
  const deleted = original.filter(node => !paths.has(node.id)).length;
  const search = query.trim().toLowerCase();
  const changed = JSON.stringify(original) !== JSON.stringify(nodes);
  const parents = new Set(nodes.map(node => node.parent_id));
  const hidden = new Set<string>();
  const visible = outline.filter(({ chapter }) => {
    if (chapter.parent_id !== null && (hidden.has(chapter.parent_id) || collapsed.includes(chapter.parent_id))) {
      hidden.add(chapter.id);
      return false;
    }
    return paths.get(chapter.id)?.toLowerCase().includes(search);
  });

  function select(node?: Chapter) {
    setSelected(node?.id ?? "");
    setTitle(node?.title ?? "");
    setError("");
  }

  function apply(node: Chapter, before?: string | null) {
    const label = node.title.trim();
    if (!label || label.includes(knowledgeSeparator) || /[\r\n]/.test(label)) {
      setError("请输入有效的节点名称，名称中不能包含路径分隔符“ / ”。");
      return false;
    }
    if (nodes.some(other => other.id !== node.id && other.parent_id === node.parent_id && other.title === label)) {
      setError("同一级已存在这个名称。");
      return false;
    }
    const next = { ...node, title: label };
    const currentIndex = nodes.findIndex(other => other.id === node.id);
    const remaining = nodes.filter(other => other.id !== node.id);
    const index = before != null ? remaining.findIndex(other => other.id === before)
      : before === undefined && currentIndex >= 0 ? currentIndex : remaining.length;
    remaining.splice(index < 0 ? remaining.length : index, 0, next);
    setNodes(remaining);
    select(next);
    return true;
  }

  function add(parent_id: string | null) {
    if (apply({ id: uid(), title: newTitle, parent_id })) {
      setNewTitle("");
      setQuery("");
    }
  }

  function moveSibling(step: number) {
    const neighbor = siblings[position + step];
    if (!active || !neighbor) return;
    setNodes(current => current.map(node => node === active ? neighbor : node === neighbor ? active : node));
  }

  function dropPosition(event: DragEvent<HTMLElement>, target?: Chapter): DropTarget {
    if (!target) return { id: null, position: "inside" };
    const bounds = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientY - bounds.top) / bounds.height;
    return { id: target.id, position: fraction < 0.25 ? "before" : fraction > 0.75 ? "after" : "inside" };
  }

  function dragOver(event: DragEvent<HTMLElement>, target?: Chapter) {
    if (busy || !dragged) return;
    const { id, position } = dropPosition(event, target);
    if (id !== null && draggedBranch?.has(id)) {
      setDropTarget(undefined);
      return;
    }
    event.preventDefault();
    const parent = target && position !== "inside" ? target.parent_id : id;
    if (nodes.some(other => other.id !== dragged.id && other.parent_id === parent && other.title === dragged.title)) {
      event.dataTransfer.dropEffect = "none";
      setDropTarget(undefined);
      return;
    }
    event.dataTransfer.dropEffect = "move";
    setDropTarget(current => current?.id === id && current.position === position ? current : { id, position });
  }

  function endDrag() {
    setDragId("");
    setDropTarget(undefined);
  }

  function drop(event: DragEvent<HTMLElement>, target?: Chapter) {
    if (busy || !dragged) return;
    event.preventDefault();
    const { id, position } = dropPosition(event, target);
    endDrag();
    if (id !== null && draggedBranch?.has(id)) return;
    const parent = target && position !== "inside" ? target.parent_id : id;
    const destination = nodes.filter(node => node.id !== dragged.id && node.parent_id === parent);
    const before = target && position === "after"
      ? destination[destination.findIndex(node => node.id === target.id) + 1]?.id
      : position === "before" ? target?.id : undefined;
    if (apply({ ...dragged, parent_id: parent }, before ?? null) && parent !== null) {
      setCollapsed(current => current.filter(id => id !== parent));
    }
  }

  function dragLeave(event: DragEvent<HTMLElement>, id: string | null) {
    if (event.relatedTarget instanceof event.currentTarget.ownerDocument.defaultView!.Node &&
        event.currentTarget.contains(event.relatedTarget)) return;
    setDropTarget(current => current?.id === id ? undefined : current);
  }

  return <Modal title="编辑知识点" layout="review" onClose={close}>
    <div className="modal-content knowledge-editor">
      <div className="knowledge-editor-tree">
        <div className="row wrap">
          <input type="search" aria-label="搜索知识点" placeholder="查找知识点" value={query}
            onChange={e => {
              setQuery(e.target.value);
              if (e.target.value.trim()) setCollapsed([]);
            }} />
          <KnowledgeExpansion collapse={() => setCollapsed(nodes.filter(node => parents.has(node.id)).map(node => node.id))}
            expand={() => setCollapsed([])} />
        </div>
        <p className="muted knowledge-drag-hint">拖到节点中间成为子节点，拖到上下边缘调整顺序。</p>
        <div className="directory-list scroll knowledge-editor-list">
          {visible.map(({ chapter, depth }) => <div className="directory-row" key={chapter.id}
            style={{ paddingInlineStart: search ? 0 : Math.min(depth, 12) * 16 }}>
            {parents.has(chapter.id) && <button type="button" className="arrow directory-toggle"
              aria-label={(collapsed.includes(chapter.id) ? "展开" : "折叠") + chapter.title}
              aria-expanded={!collapsed.includes(chapter.id)} onClick={() => setCollapsed(current => toggleValue(current, chapter.id))}>
              {collapsed.includes(chapter.id) ? "▸" : "▾"}
            </button>}
            <button type="button" className={chapter.id === selected ? "active" : ""}
              aria-pressed={chapter.id === selected} onClick={() => select(chapter)}
              draggable={!busy} data-dragging={dragId === chapter.id || undefined}
              data-drop={dropTarget?.id === chapter.id ? dropTarget.position : undefined}
              onDragStart={e => {
                e.dataTransfer.setData("text/plain", chapter.id);
                e.dataTransfer.effectAllowed = "move";
                setDragId(chapter.id);
              }}
              onDragOver={e => dragOver(e, chapter)} onDragLeave={e => dragLeave(e, chapter.id)}
              onDrop={e => drop(e, chapter)} onDragEnd={endDrag}>
              {search ? paths.get(chapter.id) : chapter.title}
            </button>
          </div>)}
        </div>
        <div className="knowledge-root-drop" data-drop={dropTarget?.id === null ? "inside" : undefined}
          onDragOver={e => dragOver(e)} onDragLeave={e => dragLeave(e, null)} onDrop={e => drop(e)}>
          拖到这里置为根节点
        </div>
      </div>
      <fieldset className="knowledge-editor-actions" disabled={busy}>
        <form className="knowledge-editor-field" onSubmit={e => { e.preventDefault(); add(null); }}>
          <label>新节点名称<input value={newTitle} onChange={e => setNewTitle(e.target.value)} /></label>
          <div className="row wrap">
            <button disabled={!newTitle.trim()}>新增根节点</button>
            <button type="button" disabled={!active || !newTitle.trim()} onClick={() => add(selected)}>新增子节点</button>
          </div>
        </form>
        {active && <>
          <p className="knowledge-editor-path">{paths.get(selected)}</p>
          <form className="knowledge-editor-field" onSubmit={e => { e.preventDefault(); apply({ ...active, title }); }}>
            <label>节点名称<input value={title} onChange={e => setTitle(e.target.value)} /></label>
            <div><button disabled={!title.trim() || title.trim() === active.title}>应用改名</button></div>
          </form>
          <label className="knowledge-editor-field">所属节点
            <select value={active.parent_id ?? ""} onChange={e => apply({ ...active, parent_id: e.target.value || null }, null)}>
              <option value="">根级</option>
              {outline.filter(({ chapter }) => !branch.has(chapter.id)).map(({ chapter }) =>
                <option key={chapter.id} value={chapter.id}>{paths.get(chapter.id)}</option>)}
            </select>
          </label>
          <div className="row wrap">
            <button disabled={active.parent_id === null} onClick={() => apply({ ...active, parent_id: null }, null)}>置为根节点</button>
            <button disabled={position <= 0} onClick={() => moveSibling(-1)}>上移</button>
            <button disabled={position >= siblings.length - 1} onClick={() => moveSibling(1)}>下移</button>
            <button onClick={() => {
              setNodes(current => current.filter(node => !branch.has(node.id)));
              select(nodes.find(node => node.id === active.parent_id));
            }}>{branch.size > 1 ? "删除节点及子节点" : "删除节点"}</button>
          </div>
        </>}
        {deleted > 0 && <p>保存后将删除 {deleted} 个节点，并从题目中移除对应标签。</p>}
        {(error || status) && <p role="status">{error || status}</p>}
      </fieldset>
    </div>
    <footer className="dialog-footer">
      <button disabled={busy} onClick={close}>取消</button>
      <button disabled={busy || !changed} className="primary" onClick={() => void save([...paths.values()],
        new Map(original.map(node => [node.id, paths.get(node.id)])))}>{busy ? "正在保存…" : "保存更改"}</button>
    </footer>
  </Modal>;
}
