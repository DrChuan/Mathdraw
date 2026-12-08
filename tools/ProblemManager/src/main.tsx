import { ShareDialog, ShareInbox, type ShareRequest } from "../../src/CloudShare";
import { useCloudWindowTitle } from "../../src/cloudAccount";
import { CloudLibrary } from "../../src/CloudPanel";
import { hasToolWindows, ToolWindow } from "../../src/ToolWindow";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { libraryInvoke as invoke } from "../../src/libraryInvoke";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  analysisStatus, basketQuestions, bookQuestionTypes, currentBasket, descendants, errorText, filteredQuestions, inKnowledgeBranch, libraryKnowledgeTree, newFilters,
  newQuestion, questionTypes, sorts, title, toggleValue, uid,
  type Basket, type BasketCollection, type Book, type ImageContext, type ImageFiles, type Library, type Question, type Snapshot, type Sort,
} from "./domain";
import { MathText, QuestionContent } from "./math";
import { Check, Icon, KnowledgeExpansion, KnowledgeTree, Modal, Stars, type Ask } from "./ui";
import { Editor, dirty, finalQuestion, makeDraft, MethodTags, type Draft, type MethodAction } from "./editor";
import { KnowledgeEditor } from "./knowledge";
import { Recognition } from "./recognition";
import { useRecognitionMenu } from "../../src/useRecognitionMenu";
import { ALL_CHAPTERS, UNFILED, BookDirectory, bookOutline, chapterBranch, type DirectoryAction } from "./books";
import { PaperWorkspace } from "../../PaperManager/src/papers";
import { ExportDialog } from "./export";
import "katex/dist/katex.min.css";
import "./style.css";
import "../../src/toolboxTheme.css";
import { applyToolboxTheme } from "../../src/toolboxTheme";

type AskRequest = Parameters<Ask>[0];
type AskState = AskRequest & { finish: (value?: string) => void };

const legacyThemeKey = "pm-theme-color";

function Prompt({ request }: { request: AskState }) {
  const [value, setValue] = useState(request.initial ?? "");
  return <Modal title={request.title} layout="prompt" onClose={() => request.finish()}>
    <form onSubmit={e => { e.preventDefault(); request.finish(request.initial === undefined ? request.buttons[0][0] : value); }}>
      <div className="modal-content">
        {request.text && <p>{request.text}</p>}
        {request.initial !== undefined && <input autoFocus aria-label="名称" value={value} onChange={e => setValue(e.target.value)} />}
      </div>
      <footer className="dialog-footer">
        <button type="button" onClick={() => request.finish()}>取消</button>
        {request.buttons.map(([key, label], i) => <button type="button" key={key} className={i === 0 ? "primary" : ""}
          onClick={() => request.finish(request.initial === undefined ? key : value)}>{label}</button>)}
      </footer>
    </form>
  </Modal>;
}

function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [sharing, setSharing] = useState<ShareRequest | null>(null);
  const shareLibrary = (kind: string, id: string, title: string, bookId?: string) =>
    setSharing({ title, content: () => invoke<string>("cloud_library_share_payload", { kind, id, bookId }) });
  const showPapers = new URLSearchParams(location.search).has("papers");
  useCloudWindowTitle(showPapers ? "PaperManager" : "ProblemManager");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [view, setView] = useState<"browse" | "overview">("browse");
  const [generalFilters, setGeneralFilters] = useState(newFilters);
  const [bookFilters, setBookFilters] = useState(() => newFilters(true));
  const [bookId, setBookId] = useState("");
  const [chapterId, setChapterId] = useState(ALL_CHAPTERS);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string[]>([]);
  const [detail, setDetail] = useState<string[]>([]);
  const [prompt, setPrompt] = useState<AskState>();
  const [recognition, setRecognition] = useState(false);
  const [recognitionFocus, setRecognitionFocus] = useState(0);
  useRecognitionMenu(() => { setRecognition(true); setRecognitionFocus(value => value + 1); });
  const [baskets, setBaskets] = useState(false);
  const [bookManager, setBookManager] = useState(false);
  const [knowledgeManager, setKnowledgeManager] = useState(false);
  const [directoryManager, setDirectoryManager] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const working = useRef(false);
  const asks = useRef(false);
  const closeCheck = useRef<() => Promise<boolean>>(async () => true);
  const questionMenu = useRef<(action: string) => void>(() => {});
  const newAction = useRef<() => void>(() => {});
  const scroll = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const report = (value: unknown) => setStatus(errorText(value));

  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    void getCurrentWindow().listen<string>("toolbox-theme-changed", event => applyToolboxTheme(event.payload))
      .then(async unlisten => {
        if (!active) return unlisten();
        stop = unlisten;
        const legacy = !showPapers && localStorage.getItem(legacyThemeKey);
        if (legacy) await invoke("toolbox_theme_seed", { color: legacy });
        const color = await invoke<string | null>("toolbox_theme");
        if (active) applyToolboxTheme(color);
      }).catch(report);
    return () => { active = false; stop?.(); };
  }, [showPapers]);

  useEffect(() => {
    void invoke<Snapshot>("load_library").then(setSnapshot, report);
    const window = getCurrentWindow();
    const stops: (() => void)[] = [];
    let disposed = false;
    const own = (stop: () => void) => { if (disposed) stop(); else stops.push(stop); };
    void window.onCloseRequested(async event => {
      event.preventDefault();
      if (await closeCheck.current()) await window.destroy().catch(report);
    }).then(own).catch(report);
    void window.listen<string>("question-menu-action", ({ payload }) => questionMenu.current(payload))
      .then(own).catch(report);
    function key(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || hasToolWindows()) return;
      if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        newAction.current();
      }
      if (e.key.toLowerCase() === "f" && search.current) {
        e.preventDefault();
        search.current.focus();
        search.current.select();
      }
    }
    document.addEventListener("keydown", key);
    return () => { disposed = true; stops.forEach(stop => stop()); document.removeEventListener("keydown", key); };
  }, []);

  const ask: Ask = request => {
    if (asks.current) return Promise.resolve(undefined);
    asks.current = true;
    return new Promise(resolve => setPrompt({ ...request, finish: value => {
      asks.current = false;
      setPrompt(undefined);
      resolve(value);
    } }));
  };
  const confirm = async (title: string, text: string) => await ask({ title, text, buttons: [["yes", "确定"]] }) === "yes";
  const name = async (title: string, initial = "") => (await ask({ title, initial, buttons: [["apply", "确定"]] }))?.trim();
  const lib = snapshot?.library;
  const knowledge = useMemo(() => libraryKnowledgeTree(lib), [lib]);
  const knowledgeOrder = useMemo(() => new Map(knowledge.flatMap(descendants).map((path, index) => [path, index])), [knowledge]);
  const book = lib?.books.find(book => book.id === bookId);
  const collection = book ?? lib;
  const filters = book ? bookFilters : generalFilters;
  const setFilters = book ? setBookFilters : setGeneralFilters;
  const types = book ? bookQuestionTypes : questionTypes;
  const bookName = book?.title ?? "总题库";
  const chapter = book?.chapters.find(chapter => chapter.id === chapterId);
  const outline = useMemo(() => book ? bookOutline(book.chapters) : [], [book]);
  const bookOrder = useMemo(() => book ? new Map(outline.map(({ chapter }, index) => [chapter.id, index])) : undefined, [book, outline]);
  const scopedQuestions = useMemo(() => lib?.questions.filter(q => q.book_id === book?.id) ?? [], [lib, book]);
  const browseLibrary = collection && { ...collection, questions: scopedQuestions };
  const basket = collection && currentBasket(collection);
  const results = useMemo(() => {
    const branch = chapter && chapterBranch(outline, chapter.id);
    const questions = branch ? scopedQuestions.filter(q => q.chapter_id && branch.has(q.chapter_id))
      : book && chapterId === UNFILED ? scopedQuestions.filter(q => !q.chapter_id) : scopedQuestions;
    return filteredQuestions(questions, filters, bookOrder, knowledgeOrder);
  }, [scopedQuestions, filters, book, chapter, chapterId, bookOrder, outline, knowledgeOrder]);
  const exportQuestions = browseLibrary ? basketQuestions(browseLibrary) : [];
  const context: ImageContext = { keys: snapshot?.image_keys ?? {} };

  async function perform<T>(work: () => Promise<T>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try { return await work(); } catch (e) { report(e); }
    finally { working.current = false; setBusy(false); }
  }
  async function mutate(change: (library: Library) => void, images: ImageFiles = {}) {
    if (!snapshot || working.current) return false;
    return await perform(async () => {
      const library = structuredClone(snapshot.library);
      change(library);
      const next = await invoke<Snapshot>("save_library", { revision: snapshot.revision, library, images });
      setSnapshot(next);
      setStatus("已保存到题库。");
      return true;
    }) === true;
  }
  const mutateBaskets = (change: (collection: BasketCollection) => void) => mutate(library => {
    const target = book ? library.books.find(item => item.id === book.id) : library;
    if (target) change(target);
  });

  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (!draft && !knowledgeManager && !working.current) void invoke<Snapshot>("load_library").then(next => {
        if (active && !working.current) setSnapshot(next);
      }, error => { if (active) report(error); });
    };
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [draft, knowledgeManager]);

  const libraryQuestionIds = useMemo(() => new Set(lib?.questions.map(q => q.id)), [lib]);
  async function addPaperQuestion(q: Question) {
    if (!snapshot) return;
    await perform(async () => {
      const current = await invoke<Snapshot>("load_library");
      if (current.library.questions.some(question => question.id === q.id)) {
        setSnapshot(current);
        return;
      }
      const library = structuredClone(current.library);
      const image_paths = [...new Set(q.image_paths)];
      const images: ImageFiles = {};
      for (const path of new Set([...image_paths, ...q.analysis_image_paths])) {
        if (!current.image_keys[path]) images[path] = await invoke<string>("read_paper_image", { path });
      }
      library.questions.push({ ...q, created_at: newQuestion().created_at, image_paths, image_path: image_paths[0] ?? "" });
      const next = await invoke<Snapshot>("save_library", { revision: current.revision, library, images });
      setSnapshot(next);
      setStatus("已加入总题库 · " + q.source);
    });
  }

  async function saveDraft() {
    if (!draft || !snapshot) return false;
    if (!draft.q.stem.trim()) { report("请先填写题干后再保存。"); return false; }
    const q = finalQuestion(draft, snapshot.image_keys);
    if (!await mutate(library => {
      const index = library.questions.findIndex(item => item.id === q.id);
      if (index >= 0) library.questions[index] = q;
      else library.questions.push(q);
    }, draft.files)) return false;
    setDraft(null);
    setView("browse");
    return true;
  }

  async function canLeave() {
    if (working.current || exporting || recognition || knowledgeManager || asks.current) return false;
    if (!draft || !dirty(draft)) return true;
    const action = await ask({ title: "未保存的更改", text: "这道题有尚未保存的修改。",
      buttons: [["save", "保存并离开"], ["discard", "放弃修改"]] });
    return action === "discard" || action === "save" && await saveDraft();
  }
  async function closeEditor() {
    if (await canLeave()) setDraft(null);
  }
  async function navigate(next: "browse" | "overview", q?: Question, existing = false) {
    if (!q) { setView(next); return; }
    if (!await canLeave()) return;
    setView(next);
    setDraft(q ? makeDraft(q, context.keys, existing) : null);
  }
  closeCheck.current = () => showPapers && hasToolWindows() ? Promise.resolve(false) : canLeave();
  const questionInScope = () => ({
    ...newQuestion(),
    book_id: book?.id,
    chapter_id: chapter?.id,
  });
  newAction.current = () => { if (lib && !showPapers && !baskets && !bookManager && !directoryManager) void navigate("browse", questionInScope()); };

  async function applyRecognition(text: string) {
    setRecognition(false);
    if (!draft) {
      const next = makeDraft(questionInScope(), context.keys, false);
      next.q.stem = text;
      setDraft(next);
      return;
    }
    if (draft.q.stem.trim() && !await confirm("替换题干", "将校对后的识别文本填入当前题干？")) return;
    setDraft(current => current && ({ ...current, q: { ...current.q, stem: text } }));
  }

  const manage: MethodAction = (action, old = "") => {
    void (async () => {
      const next = action === "delete" ? "" : await name(action === "add" ? "新增方法标签" : "编辑方法标签", old);
      if (action !== "delete" && (!next || next === old)) return;
      if (action === "delete" && !await confirm("删除方法标签", `删除“${old}”并从所有题目中移除吗？`)) return;
      if (action === "rename" && lib?.method_tag_library.includes(next!)) { report("这个标签名称已存在。"); return; }
      const changed = (tags: string[]) => action === "add" ? [...new Set([...tags, next!])] :
        tags.flatMap(tag => tag === old ? next ? [next] : [] : [tag]);
      if (await mutate(library => {
        library.method_tag_library = changed(library.method_tag_library);
        if (action !== "add") for (const q of library.questions) q.method_tags = changed(q.method_tags);
      })) {
        setDraft(current => current && ({ ...current, q: { ...current.q, method_tags: changed(current.q.method_tags) } }));
        if (action !== "add") {
          setGeneralFilters(current => ({ ...current, methods: changed(current.methods) }));
          setBookFilters(current => ({ ...current, methods: changed(current.methods) }));
        }
      }
    })();
  };

  function openKnowledgeEditor() {
    setStatus("");
    setKnowledgeManager(true);
  }

  async function saveKnowledge(paths: string[], changes: Map<string, string | undefined>) {
    const remap = (tags: string[]) => [...new Set(tags.flatMap(tag => {
      const next = changes.has(tag) ? changes.get(tag) : tag;
      return next === undefined ? [] : [next];
    }))];
    if (!await mutate(library => {
      library.local_knowledge_paths = paths;
      for (const q of library.questions) q.knowledge_tags = remap(q.knowledge_tags);
    })) return;
    setDraft(current => {
      if (!current) return current;
      const [original, codes]: [Question, string] = JSON.parse(current.baseline);
      original.knowledge_tags = remap(original.knowledge_tags);
      return { ...current, baseline: JSON.stringify([original, codes]),
        q: { ...current.q, knowledge_tags: remap(current.q.knowledge_tags) } };
    });
    setGeneralFilters(current => ({ ...current, knowledge: remap(current.knowledge) }));
    setBookFilters(current => ({ ...current, knowledge: remap(current.knowledge) }));
    setExpanded(remap);
    setKnowledgeManager(false);
  }

  function enterBook(id: string) {
    setBookId(id);
    setChapterId(ALL_CHAPTERS);
    setBookFilters(newFilters(true));
    setDetail([]);
    setDraft(null);
    setView("browse");
    if (scroll.current) scroll.current.scrollTop = 0;
  }

  async function switchBook(id: string) {
    if (await canLeave()) enterBook(id);
  }

  async function manageBook(action: "add" | "rename" | "delete", target?: Book) {
    if (!lib || draft || (action !== "add" && !target)) return;
    if (action === "delete" && target) {
      if (lib.questions.some(q => q.book_id === target.id)) { report("请先清空该书的条目，再删除书籍题库。"); return; }
      if (!await confirm("删除书籍题库", `删除“${target.title}”及其目录和试题篮？`)) return;
      if (await mutate(library => { library.books = library.books.filter(item => item.id !== target.id); }) && book?.id === target.id) {
        enterBook("");
      }
      return;
    }
    const title = await name(action === "add" ? "新增书籍题库" : "重命名书籍题库", target?.title ?? "");
    if (!title || title === target?.title) return;
    if (title === "总题库" || lib.books.some(item => item.title === title)) { report("题库名称已存在。"); return; }
    const id = target?.id ?? uid();
    if (await mutate(library => {
      const existing = library.books.find(item => item.id === id);
      if (existing) existing.title = title;
      else library.books.push({ id, title, chapters: [], baskets: [], active_basket_id: "" });
    }) && action === "add") {
      setBookManager(false);
      enterBook(id);
    }
  }

  function selectChapter(id: string) {
    setChapterId(id);
    setView("browse");
    if (scroll.current) scroll.current.scrollTop = 0;
  }

  async function manageDirectory(action: DirectoryAction) {
    if (!book || (action !== "add" && !chapter)) return;
    const parentId = action === "addChild" ? chapter!.id : action === "rename" ? chapter!.parent_id : null;
    if (action === "delete") {
      if (book.chapters.some(item => item.parent_id === chapter!.id) || scopedQuestions.some(q => q.chapter_id === chapter!.id)) {
        report("请先移走该目录下的条目，并删除其子目录。");
        return;
      }
      if (!await confirm("删除目录", `删除“${chapter!.title}”？`)) return;
      if (await mutate(library => {
        const target = library.books.find(item => item.id === book.id)!;
        target.chapters = target.chapters.filter(item => item.id !== chapter!.id);
      })) selectChapter(chapter!.parent_id ?? ALL_CHAPTERS);
      return;
    }
    const title = await name(action === "rename" ? "重命名目录" : action === "addChild" ? "新增子节" : "新增章",
      action === "rename" ? chapter!.title : "");
    if (!title || action === "rename" && title === chapter!.title) return;
    if (book.chapters.some(item => item.parent_id === parentId && item.title === title)) { report("同级目录下已有这个名称。"); return; }
    const id = action === "rename" ? chapter!.id : uid();
    if (await mutate(library => {
      const target = library.books.find(item => item.id === book.id)!;
      const existing = target.chapters.find(item => item.id === id);
      if (existing) existing.title = title;
      else target.chapters.push({ id, title, parent_id: parentId });
    })) selectChapter(id);
  }

  async function restore() {
    if (!await canLeave()) return;
    setDraft(null);
    const mode = await ask({ title: "恢复题库", text: "合并按 ID 更新记录并保留其余内容。覆盖将替换总题库、书籍题库、标签和试题篮。",
      buttons: [["merge", "合并到题库"], ["replace", "覆盖题库"]] });
    if (!mode || mode === "replace" && !await confirm("最终确认覆盖", "覆盖题库后无法撤销。确定继续？")) return;
    await perform(async () => {
      const next = await invoke<Snapshot | null>("restore_library", { merge: mode === "merge" });
      if (!next) return;
      setSnapshot(next);
      enterBook("");
      report(`恢复完成，共 ${next.library.questions.length} 道题。`);
    });
  }

  function updateFilters(change: Partial<typeof filters>) {
    setFilters(old => ({ ...old, ...change }));
    if (scroll.current) scroll.current.scrollTop = 0;
  }
  const hasFilters = !!filters.text || filters.types.length !== types.length || !!filters.knowledge.length ||
    !!filters.methods.length || filters.onlyUnfinishedAnalysis;
  const sectionTitle = book ? chapter?.title ?? (chapterId === UNFILED ? "未归入目录" : "全书") : bookName;
  const resultCount = book ? `${results.length} 条` : `${results.length} 道题`;
  const totalCount = book ? `${scopedQuestions.length} 条` : `${scopedQuestions.length} 道题`;

  const removeQuestion = async (id: string) => {
    if (!await confirm("确认删除", "确定删除题库中的这道题吗？")) return;
    if (await mutate(library => {
      library.questions = library.questions.filter(q => q.id !== id);
      // Saving the library also removes deleted IDs from all baskets.
    })) setDetail(current => current.filter(item => item !== id));
  };

  questionMenu.current = action => {
    if (showPapers || hasToolWindows()) return;
    if (action === "new") newAction.current();
    if (action === "search") { search.current?.focus(); search.current?.select(); }
    if (!lib || working.current) return;
    if (action === "backup") void perform(async () => {
      const saved = await invoke<string | null>("backup_library");
      if (saved) report(`题库已备份到 ${saved}`);
    });
    if (action === "restore") void restore();
  };

  return <div className="app">
    <ShareDialog request={sharing} close={() => setSharing(null)} />
    {showPapers ? <header className="topbar">
      <div className="app-brand"><span className="brand-mark"><Icon name="book" /></span><strong>套卷管理</strong></div>
    </header> : <header className="topbar">
      <div className="app-brand"><span className="brand-mark"><Icon name="book" /></span><strong>数学题库</strong></div>
      <span className="header-divider" />
      <select aria-label="当前题库" className="library-switch" value={book?.id ?? ""} disabled={!lib || busy} onChange={e => {
        if (e.target.value === "manage") {
          e.target.value = book?.id ?? "";
          setBookManager(true);
        } else void switchBook(e.target.value);
      }}>
        <option value="">总题库</option>
        {lib?.books.map(book => <option key={book.id} value={book.id}>{book.title}</option>)}
        <option value="manage">管理书籍题库…</option>
      </select>
      <span className="spacer" />
      <CloudLibrary disabled={!lib || busy || !!draft || knowledgeManager} reloadLibrary={async () => setSnapshot(await invoke<Snapshot>("load_library"))} />
      <ShareInbox receive={async (note, content) => {
        if (draft || busy || knowledgeManager) throw Error("请先完成当前编辑");
        setSnapshot(await invoke<Snapshot>("cloud_library_receive", { id: note.id, content, paper: false }));
        window.dispatchEvent(new Event("mathtool-library-changed"));
        return true;
      }} />
      <button className="quiet" disabled={!lib || busy} onClick={() => setRecognition(true)}><Icon name="scan" /> 识别图片</button>
      <button className="primary" disabled={!lib || busy} onClick={() => newAction.current()}><Icon name="plus" /> 新建题目</button>
    </header>}
    {showPapers ? <PaperWorkspace add={addPaperQuestion} addedIds={libraryQuestionIds} busy={busy} report={report} /> :
    !snapshot || !lib || !basket ? <div className="empty">{status || "正在打开题库…"}</div> : <div className="workspace">
      <aside className="sidebar scroll">
        <nav className="workspace-nav" aria-label="工作区">
          <button className={view === "browse" ? "active" : ""} aria-current={view === "browse" ? "page" : undefined} onClick={() => void navigate("browse")}>
            <Icon name="book" /> 浏览题库
          </button>
          <button className={view === "overview" ? "active" : ""} aria-current={view === "overview" ? "page" : undefined} onClick={() => void navigate("overview")}>
            <Icon name="grid" /> 题库概览
          </button>
        </nav>
        {book ? <section>
          <div className="row sidebar-heading"><h2>书籍目录</h2><span className="spacer" />
            <button className="quiet small" disabled={busy} onClick={() => setDirectoryManager(true)}>管理</button>
          </div>
          <BookDirectory key={book.id} book={book} selected={chapterId} onSelect={selectChapter} />
        </section> : <section>
          <div className="row sidebar-heading"><h2>知识点</h2><span className="spacer" />
            <button className="quiet small" disabled={busy} aria-label="编辑知识点" onClick={openKnowledgeEditor}>编辑</button>
          </div>
          <KnowledgeExpansion collapse={() => setExpanded([])} expand={() => setExpanded([...knowledgeOrder.keys()])} />
          <input type="search" aria-label="搜索知识点" placeholder="查找知识点" value={query} onChange={e => {
            setQuery(e.target.value);
            if (e.target.value.trim()) setExpanded([...knowledgeOrder.keys()]);
          }} />
          <KnowledgeTree nodes={knowledge} selected={filters.knowledge} change={knowledge => { updateFilters({ knowledge }); setView("browse"); }} cascade
            query={query} expanded={expanded} setExpanded={setExpanded} />
        </section>}
        <details className="sidebar-section">
          <summary className="sidebar-heading"><h2>方法 / 思想{filters.methods.length > 0 && <small>{filters.methods.length}</small>}</h2><Icon name="chevron" /></summary>
          <MethodTags library={lib.method_tag_library} selected={filters.methods}
            change={methods => { updateFilters({ methods }); setView("browse"); }} manage={manage} />
        </details>
      </aside>
      {view === "overview" ? <main className="overview scroll">
      <div className="section-heading"><div><p className="eyebrow">{bookName}</p><h1>题库概览</h1></div></div>
      <div className="metric"><strong>{scopedQuestions.length}</strong><span>{book ? "条目总数" : "题目总数"}</span></div>
      <div className="overview-grid">
        <section className="panel"><h2>{book ? "目录条目数" : "知识章节题量"}</h2>{book ? outline.map(({ chapter, depth }) => {
          const branch = chapterBranch(outline, chapter.id);
          const count = scopedQuestions.filter(q => q.chapter_id && branch.has(q.chapter_id)).length;
          return <button className="overview-row" key={chapter.id} style={{ paddingInlineStart: Math.min(depth, 8) * 12 }}
            onClick={() => { setBookFilters(newFilters(true)); selectChapter(chapter.id); }}><span>{chapter.title}</span><b>{count}</b></button>;
        }) : knowledge.flatMap(root => root.children ?? [root]).map(chapter => {
          const count = scopedQuestions.filter(q => q.knowledge_tags.some(tag => inKnowledgeBranch(tag, chapter.path))).length;
          return count > 0 && <button className="overview-row" key={chapter.path} onClick={() => {
            setFilters({ ...newFilters(), sort: filters.sort, knowledge: descendants(chapter) }); setQuery(""); setView("browse");
          }}><span>{chapter.path}</span><b>{count}</b></button>;
        })}</section>
        <section className="panel"><h2>近期新增</h2>{[...scopedQuestions].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6).map(q =>
          <article className="recent" key={q.id}><time>{q.created_at}</time><div className="question-text"><MathText text={q.stem} /></div></article>)}</section>
      </div>
      </main> : <main className="browse">
        <div className="browse-head">
          <div className="row browse-heading">
            <div className="browse-heading-copy">
              {book && <p className="eyebrow">{bookName}</p>}
              <h1>{sectionTitle}</h1>
              <p className="muted">{hasFilters || results.length !== scopedQuestions.length ? `显示 ${resultCount} / 共 ${totalCount}` : `共 ${totalCount}`}</p>
            </div>
            <span className="spacer" />
            <div className="row basket-tools">
              <button title={basket.name} aria-label={`管理试题篮 · ${basket.name} · ${basket.question_ids.length} 道题`} disabled={busy} onClick={() => setBaskets(true)}>
                <Icon name="basket" /> <span className="basket-name">{basket.name}</span> <span className="count-badge">{basket.question_ids.length}</span>
              </button>
              <button disabled={busy} onClick={() => shareLibrary("basket", basket.id, basket.name, book?.id)}>分享试题篮</button>
              {exportQuestions.length > 0 && <button disabled={busy} className="quiet" onClick={() => setExporting(true)}>
                <Icon name="download" /> 导出
              </button>}
            </div>
          </div>
          <div className="row browse-search">
            <div className="search-box"><Icon name="search" />
              <input ref={search} aria-label="全文检索" type="search" placeholder="搜索题目、答案、解析或标签" value={filters.text}
                onChange={e => updateFilters({ text: e.target.value })} />
            </div>
            <select aria-label="题目排序" value={filters.sort} onChange={e => updateFilters({ sort: e.target.value as Sort })}>
              {Object.entries(sorts).map(([value, label]) => <option value={value} key={value}>{book && value === "chapter" ? "书籍目录" : label}</option>)}
            </select>
          </div>
          <div className="filter-bar">
            <button className="filter-chip" aria-pressed={filters.types.length === types.length}
              onClick={() => updateFilters({ types: [...types] })}>全部题型</button>
            {types.map(type => <button key={type} className="filter-chip"
              aria-pressed={filters.types.length !== types.length && filters.types.includes(type)}
              onClick={() => updateFilters({ types: filters.types.length === types.length ? [type] : toggleValue(filters.types, type) })}>{type}</button>)}
            <button className="filter-chip" aria-pressed={filters.onlyUnfinishedAnalysis}
              title="包括解析为空及手动标记为未写完的题目"
              onClick={() => updateFilters({ onlyUnfinishedAnalysis: !filters.onlyUnfinishedAnalysis })}>未写解析</button>
            {hasFilters && <button className="quiet small clear-filters" onClick={() => updateFilters({ ...newFilters(!!book), sort: filters.sort })}>清除筛选</button>}
          </div>
        </div>
          <section className="cards scroll" ref={scroll}>
            {!results.length && <div className="empty">{book ? "当前目录没有符合条件的条目。" : "没有符合当前筛选条件的题目。"}</div>}
            {results.map((q, i) => {
              const inBasket = basket.question_ids.includes(q.id);
              const showingDetails = detail.includes(q.id);
              const tags = [...q.knowledge_tags, ...q.method_tags];
              const status = analysisStatus(q);
              return <article className="question-card" key={q.id}>
                <header className="card-header">
                  <span className="number">{String(i + 1).padStart(2, "0")}</span>
                  <div className="card-identity">
                    <span className="type">{q.question_type}</span>
                    {status && <span className="analysis-status">{status}</span>}
                    <div className="metadata"><Stars value={q.difficulty} />
                      {q.source && <span title={q.source}>{q.source}</span>}
                      <time dateTime={q.created_at}>{q.created_at}</time>
                    </div>
                  </div>
                  <span className="spacer" />
                  <div className="row card-actions">
                    <button className={inBasket ? "basket-toggle active" : "basket-toggle"} aria-pressed={inBasket}
                      aria-label={inBasket ? `从${basket.name}移出` : `加入${basket.name}`} title={inBasket ? `从${basket.name}移出` : `加入${basket.name}`}
                      disabled={busy} onClick={() => void mutateBaskets(collection => {
                        const b = currentBasket(collection);
                        b.question_ids = toggleValue(b.question_ids, q.id);
                      })}><Icon name="basket" />{inBasket ? "已入篮" : "加入试题篮"}</button>
                      <button className="quiet" disabled={busy} onClick={() => shareLibrary("question", q.id, q.source || "数学题目")}>分享</button>
                    <button className="quiet" disabled={busy} onClick={() => void navigate("browse", q, true)}><Icon name="edit" /> 编辑</button>
                    <button className="quiet icon-button danger" disabled={busy} title="删除题目" aria-label="删除题目" onClick={() => void removeQuestion(q.id)}>
                      <Icon name="trash" />
                    </button>
                  </div>
                </header>
                <QuestionContent q={q} context={context} details={showingDetails} />
                <footer className="card-footer">
                  <div className="tags">{tags.map((tag, j) => <span key={tag + j}>{tag}</span>)}</div>
                  <button className="quiet small detail-toggle" aria-expanded={showingDetails} onClick={() => setDetail(old => toggleValue(old, q.id))}>
                    {showingDetails ? "收起详情" : "查看详情"}<Icon name="chevron" />
                  </button>
                </footer>
              </article>;
            })}
          </section>
        </main>}
      </div>}
    <footer className="statusbar"><span role="status">{status || "题库已打开"}</span><span title={snapshot?.location}>{snapshot?.location}</span></footer>
    {recognition && <Recognition focusRequest={recognitionFocus} close={() => setRecognition(false)} use={!showPapers && lib && !busy ? text => void applyRecognition(text) : undefined} />}
    {baskets && browseLibrary && <BasketDialog library={browseLibrary} busy={busy} ask={ask} mutate={mutateBaskets} report={report}
      close={() => setBaskets(false)} openExport={() => { setBaskets(false); setExporting(true); }} />}
    {exporting && basket && <ExportDialog questions={exportQuestions} context={context} basketName={basket.name} close={() => setExporting(false)} report={report} />}
    {!showPapers && draft && snapshot && lib && <ToolWindow layout="workspace" title={draft.existing ? "编辑题目" : "新建题目"} onClose={() => void closeEditor()}>
      <div className="app">
        <header className="topbar editor-topbar">
      <button className="quiet" disabled={busy} onClick={() => void closeEditor()}><Icon name="back" /> 返回题库</button>
      <span className="header-divider" />
      <div className="editor-title"><strong>{draft.existing ? "编辑题目" : "新建题目"}</strong><span>{bookName}</span></div>
      {dirty(draft) && <span className="draft-state">未保存</span>}
      <span className="spacer" />
      <button disabled={busy} className="primary" onClick={() => void saveDraft()}>{busy ? "正在保存…" : "保存并返回"}</button>
    </header>
        <Editor key={draft.q.id} draft={draft} update={setDraft} keys={snapshot.image_keys} methods={lib.method_tag_library}
        knowledge={knowledge} editKnowledge={openKnowledgeEditor} manage={manage} report={report} recognize={() => setRecognition(true)} book={book} outline={outline} />

      </div>
    </ToolWindow>}
    {bookManager && lib && <Modal title="管理书籍题库" onClose={() => setBookManager(false)}>
      <div className="modal-content">
        {!lib.books.length && <p className="muted">还没有书籍题库。</p>}
        <div className="managed-books scroll">
          {lib.books.map(item => <div key={item.id} className="row managed-book">
            <b>{item.title}</b><span className="spacer" />
            <button disabled={busy} onClick={() => { setBookManager(false); enterBook(item.id); }}>打开</button>
            <button disabled={busy} onClick={() => void manageBook("rename", item)}>改名</button>
            <button disabled={busy} onClick={() => void manageBook("delete", item)}>删除</button>
          </div>)}
        </div>
        <p className="muted" role="status">{status}</p>
      </div>
      <footer className="dialog-footer">
        <button disabled={busy} className="primary" onClick={() => void manageBook("add")}>新增书籍题库</button>
        <button onClick={() => setBookManager(false)}>关闭</button>
      </footer>
    </Modal>}
    {directoryManager && book && <Modal title={`管理目录 · ${book.title}`} onClose={() => setDirectoryManager(false)}>
      <div className="modal-content">
        <div className="managed-books scroll">
          <BookDirectory key={book.id} book={book} selected={chapterId} onSelect={selectChapter} />
        </div>
        <p className="muted" role="status">{status}</p>
      </div>
      <footer className="dialog-footer">
        <button disabled={busy} onClick={() => void manageDirectory("add")}>新增章</button>
        <button disabled={busy || !chapter} onClick={() => void manageDirectory("addChild")}>新增子节</button>
        <button disabled={busy || !chapter} onClick={() => void manageDirectory("rename")}>改名</button>
        <button disabled={busy || !chapter} onClick={() => void manageDirectory("delete")}>删除</button>
        <button className="primary" onClick={() => setDirectoryManager(false)}>完成</button>
      </footer>
    </Modal>}
    {knowledgeManager && <KnowledgeEditor tree={knowledge} status={status} busy={busy}
      close={() => { if (!working.current) setKnowledgeManager(false); }} save={saveKnowledge} />}
    {prompt && <Prompt request={prompt} />}
  </div>;
}

function BasketDialog({ library, busy, ask, mutate, report, close, openExport }: {
  library: BasketCollection & { questions: Question[] }; busy: boolean; ask: Ask;
  mutate: (change: (collection: BasketCollection) => void) => Promise<boolean>;
  report: (value: unknown) => void; close: () => void; openExport: () => void;
}) {
  const basket = currentBasket(library);
  const questions = basketQuestions(library);
  const [selected, setSelected] = useState<string[]>([]);
  async function change(action: "create" | "rename" | "delete") {
    if (action === "delete") {
      const result = await ask({ title: "删除试题篮", text: `确定删除“${basket.name}”？篮中的题目仍保留在题库中。`,
        buttons: [["yes", "删除"]] });
      if (result !== "yes") return;
      await mutate(next => {
        next.baskets = next.baskets.filter(b => b.id !== basket.id);
        next.active_basket_id = next.baskets[0]?.id ?? "";
      });
      return;
    }
    const name = (await ask({ title: action === "create" ? "新建试题篮" : "重命名试题篮",
      initial: action === "create" ? "" : basket.name, buttons: [["apply", "确定"]] }))?.trim();
    if (!name || action === "rename" && name === basket.name) return;
    if (library.baskets.some(b => b.name === name)) { report("试题篮名称已存在。"); return; }
    await mutate(next => {
      if (action === "create") {
        const basket: Basket = { id: uid(), name, question_ids: [] };
        next.baskets.push(basket);
        next.active_basket_id = basket.id;
      } else currentBasket(next).name = name;
    });
  }
  return <Modal title="管理试题篮" onClose={close}>
    <div className="modal-content">
      <select aria-label="选择试题篮" value={basket.id} disabled={busy} onChange={e => {
        const id = e.target.value; setSelected([]); void mutate(next => { next.active_basket_id = id; });
      }}>{library.baskets.map(b => <option value={b.id} key={b.id}>{b.name}</option>)}</select>
      <p>“{basket.name}”中共有 {questions.length} 道题。</p>
      <div className="basket-items scroll">{questions.map((q, i) => <Check key={q.id} value={selected.includes(q.id)} onChange={() =>
        setSelected(old => toggleValue(old, q.id))}>{title(q, i)}</Check>)}</div>
      <div className="row wrap">
        <button disabled={busy} onClick={() => void change("create")}>新建试题篮</button>
        <button disabled={busy} onClick={() => void change("rename")}>重命名</button>
        <button disabled={busy} onClick={() => void change("delete")}>删除当前篮子</button>
        <button disabled={busy || !questions.some(q => selected.includes(q.id))} onClick={() => void mutate(next => {
          const b = currentBasket(next); b.question_ids = b.question_ids.filter(id => !selected.includes(id)); setSelected([]);
        })}>移除选中题目</button>
      </div>
    </div>
    <footer className="dialog-footer"><button onClick={close}>关闭</button>
      <button disabled={!questions.length || busy} className="primary" onClick={openExport}>导出题目篮</button></footer>
  </Modal>;
}

createRoot(document.getElementById("root")!).render(<App />);
