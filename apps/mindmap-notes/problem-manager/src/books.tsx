import { useState } from "react";
import { type Book, type Chapter } from "./domain";

export const ALL_CHAPTERS = "";
export const UNFILED = "unfiled";

export interface OutlineEntry { chapter: Chapter; depth: number }

function chaptersByParent(chapters: Chapter[]) {
  const children = new Map<string | null, Chapter[]>();
  for (const chapter of chapters) {
    const siblings = children.get(chapter.parent_id) ?? [];
    siblings.push(chapter);
    children.set(chapter.parent_id, siblings);
  }
  return children;
}

export function bookOutline(chapters: Chapter[]): OutlineEntry[] {
  const children = chaptersByParent(chapters);
  const outline: OutlineEntry[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const chapter of children.get(parent) ?? []) {
      outline.push({ chapter, depth });
      visit(chapter.id, depth + 1);
    }
  };
  visit(null, 0);
  return outline;
}

export function chapterBranch(outline: OutlineEntry[], chapterId: string) {
  const index = outline.findIndex(entry => entry.chapter.id === chapterId);
  if (index < 0) return new Set<string>();
  const depth = outline[index].depth;
  let end = index + 1;
  while (end < outline.length && outline[end].depth > depth) end++;
  return new Set(outline.slice(index, end).map(entry => entry.chapter.id));
}

export type DirectoryAction = "add" | "addChild" | "rename" | "delete";

export function BookDirectory({ book, selected, onSelect }: {
  book: Book; selected: string; onSelect: (id: string) => void;
}) {
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const children = chaptersByParent(book.chapters);
  const byId = new Map(book.chapters.map(chapter => [chapter.id, chapter]));
  const ancestors = new Set<string>();
  for (let parent = byId.get(selected)?.parent_id; parent; parent = byId.get(parent)?.parent_id) {
    ancestors.add(parent);
  }
  const renderBranch = (parent: string | null) => (
    <ul className={parent === null ? "directory-chapters" : "directory-children"}>
      {children.get(parent)?.map(chapter => {
        const hasChildren = children.has(chapter.id);
        const open = hasChildren && !collapsed.includes(chapter.id);
        return <li key={chapter.id}>
          <div className="directory-row">
            {hasChildren ? <button className="arrow directory-toggle"
              aria-label={`${open ? "收起" : "展开"}${chapter.title}`} aria-expanded={open}
              onClick={() => setCollapsed(old => open ? [...old, chapter.id] : old.filter(id => id !== chapter.id))}>
              {open ? "▾" : "▸"}</button> : <span className="directory-toggle-space" aria-hidden="true" />}
            <button className={chapter.id === selected ? "active" : ancestors.has(chapter.id) ? "directory-ancestor" : ""}
              aria-current={chapter.id === selected ? "location" : undefined}
              onClick={() => onSelect(chapter.id)}>{chapter.title}</button>
          </div>
          {open && renderBranch(chapter.id)}
        </li>;
      })}
    </ul>
  );
  return <nav aria-label={`${book.title}目录`} className="directory-list">
    <button className={selected === ALL_CHAPTERS ? "active" : ""} aria-current={selected === ALL_CHAPTERS ? "location" : undefined}
      onClick={() => onSelect(ALL_CHAPTERS)}>全书</button>
    {renderBranch(null)}
    <button className={selected === UNFILED ? "active" : ""} aria-current={selected === UNFILED ? "location" : undefined}
      onClick={() => onSelect(UNFILED)}>未归入目录</button>
  </nav>;
}
