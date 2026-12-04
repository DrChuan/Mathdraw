import { ToolWindow, type ToolWindowLayout } from "../../src/ToolWindow";
import { useEffect, useRef, type ReactNode } from "react";
import { descendants, toggleValue, type KnowledgeNode } from "./domain";

const iconPaths = {
  book: <><path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Z" /><path d="M12 6v14" /></>,
  grid: <><rect x="3.5" y="3.5" width="6" height="6" rx="1" /><rect x="14.5" y="3.5" width="6" height="6" rx="1" /><rect x="3.5" y="14.5" width="6" height="6" rx="1" /><rect x="14.5" y="14.5" width="6" height="6" rx="1" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 4.5 4.5" /></>,
  scan: <><path d="M8 4H5a1 1 0 0 0-1 1v3m12-4h3a1 1 0 0 1 1 1v3M4 16v3a1 1 0 0 0 1 1h3m8 0h3a1 1 0 0 0 1-1v-3M8 9h8m-8 3h8m-8 3h5" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  basket: <><path d="m4 10 2 9h12l2-9H4Zm4 0 4-6 4 6M9 14v2m6-2v2" /><path d="M3 10h18" /></>,
  download: <path d="M12 4v11m-4-4 4 4 4-4M5 17v3h14v-3" />,
  edit: <path d="m14 5 5 5m-14 9 4-.8L20 7l-3-3L6 15l-1 4Z" />,
  trash: <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />,
  back: <path d="m10 5-7 7 7 7M3 12h17" />,
  more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  chevron: <path d="m7 10 5 5 5-5" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
} satisfies Record<string, ReactNode>;

export function Icon({ name }: { name: keyof typeof iconPaths }) {
  return <svg className="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{iconPaths[name]}</svg>;
}

export function ActionMenu({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (ref.current?.open && event.target instanceof Node && !ref.current.contains(event.target)) ref.current.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
  return <details ref={ref} className="action-menu" onKeyDown={event => {
    if (event.key === "Escape" && ref.current?.open) {
      ref.current.open = false;
      ref.current.querySelector("summary")?.focus();
    }
  }}>
    <summary aria-label={label} title={label}><Icon name="more" /></summary>
    <div className="action-menu-panel" onClick={event => {
      if (event.target instanceof Element && event.target.closest("button") && ref.current) ref.current.open = false;
    }}>{children}</div>
  </details>;
}

export function Modal({ title, onClose, children, wide = false, layout }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean; layout?: ToolWindowLayout;
}) {
  return <ToolWindow title={title} onClose={onClose} layout={layout ?? (wide ? "workspace" : "form")}>
    <div className="question-tool-window">
      <header className="dialog-header"><strong>{title}</strong><button className="icon-button quiet" onClick={onClose} aria-label="关闭"><Icon name="close" /></button></header>
      {children}
    </div>
  </ToolWindow>;
}

export type Ask = (request: { title: string; text?: string; initial?: string; buttons: [string, string][] }) => Promise<string | undefined>;

export function Check({ value, onChange, children }: { value: boolean; onChange: () => void; children: ReactNode }) {
  return <label className="check"><input type="checkbox" checked={value} onChange={onChange} />{children}</label>;
}

export function KnowledgeExpansion({ collapse, expand }: { collapse: () => void; expand: () => void }) {
  return <div className="row knowledge-expansion">
    <button type="button" className="quiet small" onClick={collapse}>折叠全部</button>
    <button type="button" className="quiet small" onClick={expand}>展开全部</button>
  </div>;
}

function KnowledgeBranch({ node, selected, toggle, query, expanded, setExpanded }: {
  node: KnowledgeNode; selected: string[]; toggle: (node: KnowledgeNode) => void; query: string;
  expanded: string[]; setExpanded: (path: string) => void;
}) {
  if (query && !descendants(node).some(path => path.toLowerCase().includes(query))) return null;
  const open = expanded.includes(node.path);
  return <li>
    <div className="tree-row">
      {node.children && <button className="arrow" aria-label={open ? "收起" : "展开"} aria-expanded={open} onClick={() => setExpanded(node.path)}>{open ? "▾" : "▸"}</button>}
      <Check value={selected.includes(node.path)} onChange={() => toggle(node)}>{node.label}</Check>
    </div>
    {node.children && open && <ul>{node.children.map(child => <KnowledgeBranch key={child.path}
      {...{ node: child, selected, toggle, query, expanded, setExpanded }} />)}</ul>}
  </li>;
}

export function KnowledgeTree({ nodes, selected, change, cascade, query = "", expanded, setExpanded }: {
  nodes: KnowledgeNode[];
  selected: string[]; change: (paths: string[]) => void; cascade?: boolean; query?: string;
  expanded: string[]; setExpanded: (value: string[]) => void;
}) {
  function toggle(node: KnowledgeNode) {
    if (!cascade) { change(toggleValue(selected, node.path)); return; }
    const paths = descendants(node);
    change(selected.includes(node.path) ? selected.filter(path => !paths.includes(path)) : [...new Set([...selected, ...paths])]);
  }
  return <ul className="knowledge-tree">{nodes.map(node => <KnowledgeBranch key={node.path}
    {...{ node, selected, toggle, query: query.trim().toLowerCase(), expanded, setExpanded: path => setExpanded(toggleValue(expanded, path)) }} />)}</ul>;
}

export function Stars({ value, onChange }: { value: number; onChange?: (value: number) => void }) {
  return <span className="stars" aria-label={`${value} 星`}>{Array.from({ length: 5 }, (_, i) => {
    const percent = Math.max(0, Math.min(1, value - i)) * 100;
    return <span className="star" key={i}>☆<span className="filled" style={{ width: `${percent}%` }}>★</span>
      {onChange && <><button aria-label={`${i + 0.5} 星`} onClick={() => onChange(i + 0.5)} /><button aria-label={`${i + 1} 星`} onClick={() => onChange(i + 1)} /></>}
    </span>;
  })}</span>;
}
