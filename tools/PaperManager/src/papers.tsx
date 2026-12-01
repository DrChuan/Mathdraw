import { useEffect, useState, type ClipboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { basename, imagePattern, matchImage, loadImage, raster, uid, type ImageFiles, choice, errorText, options, questionTypes, type ImageContext, type Question } from "../../ProblemManager/src/domain";
import { normalizeText, QuestionContent, QuestionImage } from "../../ProblemManager/src/math";
import { Icon, Modal } from "../../ProblemManager/src/ui";
import { completionDate } from "./paper-review";
import { PaperTraining, TimeTransfer, defaultNumbers, formatDuration, type TrainingTarget } from "./paper-training";
import { PaperStats } from "./paper-stats";
import "./papers.css";

export type PaperRow = { number: number; section: string; question: Question };
export type Paper = {
  id: string; title: string; year: number; region: string;
  kind: "official" | "mock" | "training"; source_file: string; rows: PaperRow[]; review?: PaperReview;
  review_history?: PaperReview[];
  trashed?: boolean;
};

type TrashAction = "trash" | "restore" | "delete";
type PaperRemoval = { paper: Paper; action: Exclude<TrashAction, "restore"> };

type QuestionReview = { deduction: number | null; nontechnical_loss?: number; note: string; elapsed_ms?: number; bad_question?: boolean };
type PaperReview = {
  done: boolean;
  completed_on: string;
  max_score: number;
  ideal_score: number | null;
  questions: Record<number, QuestionReview>;
  training_id?: string;
};

type ReviewPaper = Pick<Paper, "id" | "title" | "review"> & {
  rows: { number: number; question?: Question }[];
  freeTrainingTitle?: string;
};

function comparePapers(a: Paper, b: Paper) {
  return b.year - a.year || a.title.localeCompare(b.title, "zh-CN");
}

function ReviewEditor({ paper, close, save, history, selectHistory, readOnly = false, timed = false }: {
  paper: ReviewPaper; close: () => void; save: (paper: Paper) => void;
  history?: PaperReview[]; selectHistory?: (index: number) => void;
  readOnly?: boolean; timed?: boolean;
}) {
  const [review, setReview] = useState<PaperReview>(() => paper.review ?? {
    done: false, completed_on: "", max_score: 150, ideal_score: null, questions: {},
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const scoredQuestions = Object.values(review.questions).filter(row => !row.bad_question);
  const losses = scoredQuestions.reduce((sum, row) => sum + (row.deduction ?? 0), 0);
  const score = review.max_score - losses;
  const nontechnical = scoredQuestions.reduce((sum, row) => sum + (row.nontechnical_loss ?? 0), 0);
  const idealScore = score + nontechnical;
  const format = (value: number) => value.toLocaleString("zh-CN", { maximumFractionDigits: 4 });

  function updateQuestion(number: number, patch: Partial<QuestionReview>) {
    setReview(current => ({
      ...current, questions: {
        ...current.questions, [number]: { ...{ deduction: null, note: "" }, ...current.questions[number], ...patch },
      },
    }));
  }

  const times = Object.fromEntries(Object.entries(review.questions).flatMap(([number, question]) =>
    question.elapsed_ms === undefined ? [] : [[number, question.elapsed_ms]]));

  function transferTime(source: number, target: number, keep: number) {
    setReview(current => {
      const from = current.questions[source];
      if (from?.elapsed_ms === undefined || keep >= from.elapsed_ms) return current;
      const to = current.questions[target] ?? { deduction: null, note: "" };
      return { ...current, questions: {
        ...current.questions,
        [source]: { ...from, elapsed_ms: keep },
        [target]: { ...to, elapsed_ms: (to.elapsed_ms ?? 0) + from.elapsed_ms - keep },
      } };
    });
  }

  async function submit() {
    if (saving || readOnly) return;
    setSaving(true);
    setError("");
    try {
      const calculated = { ...review, completed_on: completionDate(review.done, review.completed_on), ideal_score: idealScore, questions: Object.fromEntries(paper.rows.map(({ number }) => [number, {
        ...(review.questions[number] ?? { deduction: null, note: "" }), nontechnical_loss: review.questions[number]?.nontechnical_loss ?? 0,
      }])) };
      save(await invoke<Paper>("save_paper_review", {
        paperId: paper.id, review: calculated, trainingTitle: paper.freeTrainingTitle,
      }));
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  }

  return <Modal title="做题记录 · 错因分析" wide onClose={() => { if (!saving) close(); }}>
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      {!!history?.length && <label className="modal-content review-history">做题记录
        <select value={readOnly ? history.indexOf(paper.review!) : -1} onChange={e => selectHistory?.(Number(e.target.value))}>
          <option value={-1}>当前记录</option>
          {history.map((item, i) => <option key={i} value={i}>{item.completed_on || "日期未填写"} · 第 {i + 1} 次{item.training_id ? "定时训练" : "记录"}</option>)}
        </select>
      </label>}
      <fieldset disabled={saving || readOnly} className="modal-content paper-review">
        <strong>{paper.title}</strong>
        <div className="row wrap review-fields">
          <label className="check"><input type="checkbox" disabled={timed || !!review.training_id} aria-label="已做" title="已做" checked={review.done}
            onChange={e => setReview({ ...review, done: e.target.checked, completed_on: completionDate(e.target.checked, review.completed_on) })} />
            <span className="paper-done" aria-hidden="true">✓</span></label>
          <label>完成日期<input type="date" required={timed || !!review.training_id} value={review.completed_on}
            onChange={e => setReview({ ...review, completed_on: e.target.value, done: review.done || !!e.target.value })} /></label>
          <label>满分<input type="number" min="0.01" step="any" required value={review.max_score || ""}
            onChange={e => setReview({ ...review, max_score: Number(e.target.value) })} /></label>

        </div>
        <dl className="review-totals">
          <div><dt>总得分</dt><dd>{format(score)}</dd></div>
          <div><dt>理想条件下总得分（自动计算）</dt><dd>{format(idealScore)}</dd></div>
          <div><dt>非技术性失分合计</dt><dd>{format(nontechnical)}</dd></div>
          <div><dt>非技术性失分占比</dt><dd>{!losses ? "—" : format(nontechnical / losses * 100) + "%"}</dd></div>
        </dl>
        <p className="muted">未填扣分的题目按 0 扣分计算。非技术性失分默认为 0，不能超过该题扣分。理想总得分 = 总得分 + 非技术性失分合计。坏题按满分计，原扣分和备注会保留。</p>
        {paper.review?.ideal_score != null && !Object.values(paper.review.questions).some(q => q.nontechnical_loss !== undefined) &&
          <p className="muted">旧记录的理想总得分为 {format(paper.review.ideal_score)}，请按题补录非技术性失分；保存后将采用自动计算值。</p>}
        {!readOnly && Object.values(times).some(time => time > 0) &&
          <TimeTransfer numbers={[...new Set(paper.rows.map(row => row.number))]} times={times} move={transferTime} />}
        <table className="review-questions">
          <thead><tr><th scope="col">题号</th><th scope="col">扣分</th><th scope="col">非技术性失分</th><th scope="col">备注</th><th scope="col">做题耗时</th><th scope="col">坏题</th></tr></thead>
          <tbody>{paper.rows.map(({ number, question }) => <tr key={number}>
            <th scope="row" title={question?.question_type}>{number}</th>
            <td><input aria-label={`第 ${number} 题扣分`} type="number" min="0" step="any" placeholder="0"
              value={review.questions[number]?.deduction ?? ""} onChange={e =>
                updateQuestion(number, { deduction: e.target.value === "" ? null : Number(e.target.value) })} /></td>
            <td><input aria-label={`第 ${number} 题非技术性失分`} type="number" min="0"
              max={review.questions[number]?.deduction ?? 0} step="any"
              value={review.questions[number]?.nontechnical_loss ?? 0}
              onChange={e => updateQuestion(number, { nontechnical_loss: Number(e.target.value) })} /></td>
            <td><textarea aria-label={`第 ${number} 题备注`} rows={1} value={review.questions[number]?.note ?? ""}
              onChange={e => updateQuestion(number, { note: e.target.value })} /></td>
            <td className="review-duration">{review.questions[number]?.elapsed_ms === undefined ? "" : formatDuration(review.questions[number].elapsed_ms!)}</td>
            <td><input type="checkbox" aria-label={`将第 ${number} 题标记为坏题`}
              title="标记为坏题" checked={review.questions[number]?.bad_question ?? false}
              onChange={e => updateQuestion(number, { bad_question: e.target.checked })} /></td>
          </tr>)}</tbody>
        </table>
        {error && <p className="warning" role="alert">{error}</p>}
      </fieldset>
      <footer className="dialog-footer">
        <button type="button" disabled={saving} onClick={close}>{readOnly ? "关闭" : "取消"}</button>
        {!readOnly && <button type="submit" className="primary" disabled={saving}>保存做题记录</button>}
      </footer>
    </form>
  </Modal>;
}

const paperContext: ImageContext = { keys: {}, imageCommand: "read_paper_image" };

const mockCities = ["杭州", "绍兴", "嘉兴", "宁波", "温州", "金华", "南京", "徐州", "无锡", "泰州", "连云港", "广州", "台州", "南昌", "武汉"];

function paperTag(paper: Paper) {
  const city = paper.kind === "mock"
    ? paper.source_file.includes("衢丽湖") ? "衢州丽水湖州" : mockCities.find(name => paper.source_file.includes(name))
    : undefined;
  const school = city === "南京" && paper.source_file.includes("南京师大附中") ? "南师附中" : undefined;
  return [paper.year, paper.region, city, school].filter(Boolean).join("·");
}

function compactStem(stem: string) {
  return stem.replace(/\r\n?/g, "\n")
    .replace(/[ \t]*\n(?:[ \t]*\n)*[ \t]*/g, "\n")
    .replace(/^([（(]\d+分[^）)\n]*[）)](?:【[^】\n]+】)?)\n(?!(?:[（(][\divx]+[）)]|①|\$\$|\[\[image:))/i, "$1 ")
    .replace(/[ \t]*\n?(\[\[image:[^\]\n]+\]\])\n?[ \t]*/g, "$1")
    .trim();
}

type ImageField = "stem" | "analysis" | number;

function updateImageField(question: Question, field: ImageField, transform: (text: string) => string) {
  if (typeof field === "number") {
    const values = options.map((_, i) => i === field ? transform(question.options[i] ?? "") : question.options[i] ?? "");
    return { ...question, options: values };
  }
  return { ...question, [field]: transform(question[field]) };
}

function PaperEditor({ question, save, close }: {
  question: Question; save: (q: Question) => void; close: () => void;
}) {
  const [draft, setDraft] = useState(() => ({ ...question, stem: compactStem(question.stem) }));
  const [files, setFiles] = useState<ImageFiles>({});
  const [attaching, setAttaching] = useState(false);
  const [replacement, setReplacement] = useState("");
  const [field, setField] = useState<ImageField>("stem");
  const context = { ...paperContext, files };
  const images = [...new Set([...draft.image_paths, ...draft.analysis_image_paths])];
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const changed = JSON.stringify(draft) !== JSON.stringify({ ...question, stem: compactStem(question.stem) });
  const cancel = () => { if (!saving && !attaching) { if (changed) setDiscard(true); else close(); } };
  async function attach(source: File | string | undefined, target: ImageField, start?: number, end?: number) {
    if (saving || attaching) return;
    setAttaching(true);
    setError("");
    try {
      const input = source ?? await invoke<string | null>("recognition_paste_image");
      if (!input) return;
      const data = typeof input === "string" && input.startsWith("data:image/png;base64,") ? input : raster(await loadImage(input));
      const path = "images/paper-" + uid().slice(0, 24) + ".png";
      const code = "[[image:" + basename(path) + "]]";
      setFiles(current => ({ ...current, [path]: data }));
      setDraft(current => {
        if (replacement) {
          const replace = (text: string) => text.replace(imagePattern(), (whole: string, ...groups: string[]) =>
            matchImage([whole, ...groups], [replacement], {}) ? whole.replace(groups[0] || groups[2], basename(path)) : whole);
          return {
            ...current, stem: replace(current.stem), options: current.options.map(replace), analysis: replace(current.analysis),
            image_paths: current.image_paths.map(item => item === replacement ? path : item),
            analysis_image_paths: current.analysis_image_paths.map(item => item === replacement ? path : item),
          };
        }
        const next = updateImageField(current, target, text => {
          const offset = start ?? text.length;
          return text.slice(0, offset) + "\n" + code + "\n" + text.slice(end ?? offset);
        });
        const key = target === "analysis" ? "analysis_image_paths" : "image_paths";
        return { ...next, [key]: [...next[key], path] };
      });
      setReplacement("");
    } catch (e) { setError(errorText(e)); }
    finally { setAttaching(false); }
  }

  function paste(event: ClipboardEvent<HTMLTextAreaElement>, target: ImageField) {
    const image = Array.from(event.clipboardData.files).find(file => file.type.startsWith("image/"));
    if (!image && (event.clipboardData.getData("text/plain") || event.clipboardData.getData("text/html"))) return;
    event.preventDefault();
    void attach(image, target, event.currentTarget.selectionStart, event.currentTarget.selectionEnd);
  }

  async function submit() {
    if (saving || attaching) return;
    setSaving(true);
    setError("");
    const next = {
      ...draft, stem: normalizeText(compactStem(draft.stem)), answer: normalizeText(draft.answer),
      analysis: normalizeText(draft.analysis), options: draft.options.map(normalizeText),
    };
    next.image_paths = next.image_paths.filter(path => [next.stem, ...next.options].some(text =>
      Array.from(text.matchAll(imagePattern())).some(code => matchImage(code, [path], {}))));
    next.analysis_image_paths = next.analysis_image_paths.filter(path =>
      Array.from(next.analysis.matchAll(imagePattern())).some(code => matchImage(code, [path], {})));
    next.image_path = next.image_paths[0] ?? "";
    try {
      await invoke("save_paper_question", { question: next, images: files });
      save(next);
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  }

  return <Modal title={question.source} wide onClose={cancel}>
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <div className="modal-content paper-edit">
        <fieldset disabled={saving || attaching}>
          <label>题型<select value={draft.question_type} onChange={e => setDraft({ ...draft, question_type: e.target.value })}>
            {questionTypes.map(type => <option key={type}>{type}</option>)}
          </select></label>
          <label>题干<textarea onFocus={() => setField("stem")} onPaste={e => paste(e, "stem")} required rows={7} value={draft.stem} onChange={e => setDraft({ ...draft, stem: e.target.value })} /></label>
          {choice(draft.question_type) && options.map((label, i) => <label key={label}>选项 {label}
            <textarea onFocus={() => setField(i)} onPaste={e => paste(e, i)} rows={2} value={draft.options[i] ?? ""} onChange={e => {
              const next = options.map((_, index) => index === i ? e.target.value : draft.options[index] ?? "");
              setDraft({ ...draft, options: next });
            }} />
          </label>)}
          {(["answer", "analysis"] as const).map(field => <label key={field}>{field === "answer" ? "答案" : "解析"}
            <textarea onFocus={() => { if (field === "analysis") setField(field); }} onPaste={e => { if (field === "analysis") paste(e, field); }} rows={3} value={draft[field]} onChange={e => setDraft({ ...draft, [field]: e.target.value })} />
          </label>)}
          <label>配图操作<select value={replacement} onChange={e => setReplacement(e.target.value)}>
            <option value="">插入到当前题干、选项或解析</option>
            {images.map((path, i) => <option key={path} value={path}>替换图片 {i + 1}</option>)}
          </select></label>
          <div className="row wrap">
            <button type="button" onClick={() => void attach(undefined, field)}>粘贴图片</button>
            <button type="button" onClick={async () => {
              try {
                const input = await invoke<string | null>("recognition_choose_image");
                if (input) await attach(input, field);
              } catch (e) { setError(errorText(e)); }
            }}>选择图片…</button>
          </div>
          <div className="thumbnails">{images.map((path, i) => <button type="button" key={path}
            aria-pressed={replacement === path} onClick={() => setReplacement(path)}>
            <QuestionImage path={path} context={context} thumb />图片 {i + 1}
          </button>)}</div>
        </fieldset>
        <div className="preview-paper"><QuestionContent q={draft} context={context} details omitEmpty /></div>
      </div>
      {error && <p className="warning" role="alert">{error}</p>}
      <footer className="dialog-footer">
        {discard ? <><span>放弃未保存的修改？</span><button type="button" onClick={() => setDiscard(false)}>继续编辑</button>
          <button type="button" className="danger" onClick={close}>放弃修改</button></> :
          <><button type="button" disabled={saving} onClick={cancel}>取消</button>
            <button type="submit" className="primary" disabled={saving || attaching || !draft.stem.trim()}>{saving ? "正在保存…" : "保存套卷题目"}</button></>}
      </footer>
    </form>
  </Modal>;
}

function BindTraining({ training, papers, close, save }: {
  training: Paper; papers: Paper[]; close: () => void; save: (paper: Paper) => void;
}) {
  const [query, setQuery] = useState("");
  const [paperId, setPaperId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const matches = papers.filter(paper => !paper.trashed && paper.kind !== "training"
    && `${paper.year} ${paper.region} ${paper.title}`.toLowerCase().includes(query.trim().toLowerCase()));
  const dismiss = () => { if (!saving) close(); };

  async function submit() {
    if (!paperId || saving) return;
    setSaving(true);
    setError("");
    try {
      save(await invoke<Paper>("bind_free_training", { trainingId: training.id, paperId }));
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  }

  return <Modal title="绑定试卷" onClose={dismiss}>
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <fieldset className="modal-content paper-binding" disabled={saving}>
        <p><strong>{training.title}</strong>{training.review?.completed_on && ` · ${training.review.completed_on}`}</p>
        <p>绑定后，本次训练将移入目标试卷的做题记录。</p>
        <label>搜索试卷<input value={query} placeholder="输入试卷名、年份或地区"
          onChange={e => { setQuery(e.target.value); setPaperId(""); }} /></label>
        <label>目标试卷<select value={paperId} required onChange={e => setPaperId(e.target.value)}>
          <option value="">{matches.length ? "请选择试卷" : "没有匹配的试卷"}</option>
          {matches.map(paper => <option key={paper.id} value={paper.id}>[{paperTag(paper)}] {paper.title}</option>)}
        </select></label>
        {error && <p className="warning" role="alert">{error}</p>}
      </fieldset>
      <footer className="dialog-footer">
        <button type="button" disabled={saving} onClick={dismiss}>取消</button>
        <button type="submit" className="primary" disabled={saving || !paperId}>{saving ? "正在合并…" : "确认绑定"}</button>
      </footer>
    </form>
  </Modal>;
}

function PaperTrash({ papers, busy, error, close, restore, remove }: {
  papers: Paper[]; busy: boolean; error: string; close: () => void;
  restore: (paper: Paper) => void; remove: (paper: Paper) => void;
}) {
  return <Modal title="试卷垃圾箱" wide onClose={close}>
    <div className="modal-content">
      {papers.length ? <ul className="paper-trash-list">
        {papers.map(paper => <li key={paper.id}>
          <div><strong>{paper.title}</strong><small className="muted">{paperTag(paper)}</small></div>
          <div className="row wrap">
            <button type="button" disabled={busy} onClick={() => restore(paper)}>恢复</button>
            <button type="button" disabled={busy} onClick={() => remove(paper)}>彻底删除…</button>
          </div>
        </li>)}
      </ul> : <p className="muted">垃圾箱为空。</p>}
      {error && <p className="warning" role="alert">{error}</p>}
    </div>
    <footer className="dialog-footer"><button type="button" disabled={busy} onClick={close}>关闭</button></footer>
  </Modal>;
}

export function PaperWorkspace({ add, addedIds, busy, report }: {
  add: (question: Question) => Promise<void>; addedIds: ReadonlySet<string>;
  busy: boolean; report: (message: unknown) => void;
}) {
  const [catalog, setCatalog] = useState<Paper[]>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [kind, setKind] = useState<Paper["kind"]>("official");
  const [year, setYear] = useState("");
  const [region, setRegion] = useState("");
  const [paperId, setPaperId] = useState("");
  const [number, setNumber] = useState<number>();
  const [expanded, setExpanded] = useState<number[]>([]);
  const [statistics, setStatistics] = useState(false);
  const [status, setStatus] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [trainingId, setTrainingId] = useState<string>();
  const [trainingReview, setTrainingReview] = useState<ReviewPaper>();
  const [binding, setBinding] = useState<Paper>();
  const [loadingBinding, setLoadingBinding] = useState(false);
  const [editing, setEditing] = useState<Question>();
  const [trashOpen, setTrashOpen] = useState(false);
  const [removal, setRemoval] = useState<PaperRemoval>();
  const [trashBusy, setTrashBusy] = useState(false);
  const [trashError, setTrashError] = useState("");
  useEffect(() => {
    let active = true;
    void invoke<Paper[]>("load_papers").then(value => {
      if (active) setCatalog(value.sort(comparePapers));
    }).catch(err => { if (active) setError(errorText(err)); });
    return () => { active = false; };
  }, [attempt]);

  const startTraining = () => { if (catalog || error) setTrainingId(uid()); };
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    void getCurrentWindow().listen<string>("paper-menu-action", ({ payload }) => {
      if (document.querySelector("dialog[open]")) return;
      if (payload === "training") startTraining();
      if (payload === "statistics") setStatistics(true);
    }).then(unlisten => { if (active) stop = unlisten; else unlisten(); }).catch(console.error);
    return () => { active = false; stop?.(); };
  }, [catalog, error]);

  const category = catalog?.filter(p => !p.trashed && p.kind === kind) ?? [];
  const years = [...new Set(category.map(p => p.year))];
  const regions = [...new Set(category.map(p => p.region))].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const scopedPapers = category.filter(p => (!year || p.year === Number(year)) && (!region || p.region === region));
  const papers = scopedPapers.filter(p => !status || (status === "done" ? p.review?.done : !p.review?.done));
  const paper = papers.find(p => p.id === paperId);
  const rows = paper?.rows.filter(row => number === undefined || row.number === number) ?? [];
  const selectPaper = (id: string) => { setStatistics(false); setPaperId(id); setNumber(undefined); setExpanded([]); };

  function prepareTrainingReview(target: TrainingTarget, times: Record<number, number>) {
    const selected = "paper" in target ? target.paper : undefined;
    const rows = selected?.rows ?? defaultNumbers.map(number => ({ number }));
    const date = completionDate(true, "");
    setTrainingReview({
      id: selected?.id ?? `training-${trainingId}`,
      ...("paper" in target ? { title: target.paper.title } : { title: target.title, freeTrainingTitle: target.title }),
      rows,
      review: {
        done: true, completed_on: date, max_score: selected?.review?.max_score ?? 150, ideal_score: null,
        training_id: trainingId,
        questions: Object.fromEntries(rows.map(({ number }) => [number, {
          deduction: null, note: "", elapsed_ms: times[number],
          bad_question: selected?.review?.questions[number]?.bad_question,
        }])),
      },
    });
  }

  function saveReview(saved: Paper) {
    setCatalog(current => {
      const items = current ?? [];
      return items.some(item => item.id === saved.id)
        ? items.map(item => item.id === saved.id ? saved : item)
        : [saved, ...items];
    });
    if (trainingReview) {
      setTrainingReview(undefined);
      setTrainingId(undefined);
      setKind(saved.kind);
      setYear("");
      setRegion("");
      setStatus("");
      selectPaper(saved.id);
    }
    setReviewing(false);
    report("已保存做题记录");
  }

  function finishBinding(saved: Paper) {
    const trainingId = binding?.review?.training_id;
    setCatalog(current => current?.filter(item => item.id !== binding?.id)
      .map(item => item.id === saved.id ? saved : item));
    setBinding(undefined);
    setKind(saved.kind);
    setYear("");
    setRegion("");
    setStatus("");
    selectPaper(saved.id);
    setHistoryIndex(trainingId ? saved.review_history?.findIndex(review => review.training_id === trainingId) ?? -1 : -1);
    setReviewing(true);
    report(`已绑定到《${saved.title}》`);
  }

  async function openBinding(training: Paper) {
    setLoadingBinding(true);
    try {
      const latest = await invoke<Paper[]>("load_papers");
      setCatalog(latest.sort(comparePapers));
      const source = latest.find(item => item.id === training.id && item.kind === "training" && !item.trashed && item.review);
      if (source) setBinding(source);
      else report("找不到这条自由训练记录，可能已绑定");
    } catch (error) {
      report(errorText(error));
    } finally {
      setLoadingBinding(false);
    }
  }

  async function changeTrash(target: Paper, action: TrashAction) {
    if (trashBusy) return;
    setTrashBusy(true);
    setTrashError("");
    try {
      await invoke("change_paper_trash", { paperId: target.id, action });
      setCatalog(current => current?.flatMap(item => item.id !== target.id ? [item]
        : action === "delete" ? [] : [{ ...item, trashed: action === "trash" }]));
      if (action === "trash" && paperId === target.id) selectPaper("");
      setRemoval(undefined);
      report({ trash: "试卷已移入垃圾箱", restore: "试卷已恢复", delete: "试卷已彻底删除" }[action]);
    } catch (error) {
      setTrashError(errorText(error));
    } finally {
      setTrashBusy(false);
    }
  }

  function confirmRemoval(target: Paper, action: PaperRemoval["action"]) {
    setTrashError("");
    setRemoval({ paper: target, action });
  }

  return <div className="workspace">
    <aside className="sidebar scroll">
      <nav className="workspace-nav" aria-label="套卷分类">
        <button className={kind === "official" ? "active" : ""} onClick={() => {
          setKind("official"); setYear(""); setRegion(""); selectPaper("");
        }}>高考真题</button>
        <button className={kind === "mock" ? "active" : ""} onClick={() => {
          setKind("mock"); setYear(""); setRegion(""); selectPaper("");
        }}>模拟题</button>
        <button className={kind === "training" ? "active" : ""} onClick={() => {
          setKind("training"); setYear(""); setRegion(""); selectPaper("");
        }}>自由训练</button>
      </nav>
      <section>
        <button disabled={!catalog} onClick={() => { setTrashError(""); setTrashOpen(true); }}>垃圾箱</button>
        <label>年份<select value={year} onChange={e => { setYear(e.target.value); selectPaper(""); }}>
          <option value="">全部年份</option>
          {years.map(item => <option key={item}>{item}</option>)}
        </select></label>
        {kind !== "training" && <label>{kind === "official" ? "卷别" : "省份"}<select value={region} onChange={e => { setRegion(e.target.value); selectPaper(""); }}>
          <option value="">{kind === "official" ? "全部卷别" : "全部省份"}</option>
          {regions.map(item => <option key={item}>{item}</option>)}
        </select></label>}
      </section>
      <section><button className={statistics ? "active" : ""} onClick={() => setStatistics(true)}>完成情况统计</button>
        <label>完成状态<select value={status} onChange={e => { setStatus(e.target.value); selectPaper(""); }}>
          <option value="">全部状态</option><option value="done">已完成</option><option value="pending">未完成</option>
        </select></label>
      </section>
      <section className="paper-list" aria-label="套卷列表">
        {catalog && <h2>{papers.length} 套试卷</h2>}
        {papers.map(item => <button key={item.id} className={paper?.id === item.id ? "active" : "quiet"}
          aria-current={paper?.id === item.id ? "true" : undefined} onClick={() => selectPaper(item.id)}>
          <span className="paper-tag">[{paperTag(item)}]</span><span>{item.title}</span>{item.review?.done && <span className="paper-done" role="img" aria-label="已做" title="已做">✓</span>}
          {item.review?.done && <small className="paper-completed-date">{item.review.completed_on ? `完成于 ${item.review.completed_on}` : "已完成 · 日期未填写"}</small>}
        </button>)}
      </section>
    </aside>
    <main className="paper-main">
      <header className="paper-header">
        <div className="eyebrow">{kind === "official" ? "高考真题" : kind === "mock" ? "模拟题" : "自由训练"}</div>
        <h1>{statistics ? "完成情况统计" : paper?.title ?? "套卷整理"}</h1>
        <button className="primary" disabled={!catalog && !error} onClick={startTraining}>定时训练</button>
        {!statistics && paper && <div className="row wrap paper-controls">
          {paper.kind !== "training" && <label>查看<select value={number ?? ""} onChange={e => setNumber(e.target.value ? Number(e.target.value) : undefined)}>
            <option value="">整卷</option>
            {paper.rows.map(row => <option key={row.number} value={row.number}>第 {row.number} 题</option>)}
          </select></label>}
          <span className="muted">共 {paper.rows.length} 题</span>
          <span className="muted">{paper.review?.done ? (paper.review.completed_on ? `完成于 ${paper.review.completed_on}` : "已完成 · 日期未填写") : "尚未完成"}</span>
          <button onClick={() => { setHistoryIndex(-1); setReviewing(true); }}>{paper.review?.done && <span className="paper-done" aria-hidden="true">✓</span>} 做题记录</button>
          {paper.kind === "training" && paper.review && <button disabled={loadingBinding}
            onClick={() => void openBinding(paper)}>{loadingBinding ? "正在读取试卷…" : "绑定试卷…"}</button>}
          <button onClick={() => confirmRemoval(paper, "trash")}>移入垃圾箱…</button>
        </div>}
      </header>
      <div className="paper-sheet scroll" key={paper?.id + ":" + number}>
        {!catalog && <div className="empty">{error || "正在载入套卷…"}
          {error && <p><button onClick={() => { setError(""); setAttempt(value => value + 1); }}>重试</button></p>}
        </div>}
        {catalog && (statistics || !paper) && <PaperStats papers={scopedPapers} open={id => { setStatus(""); selectPaper(id); }} />}
        {!statistics && paper?.kind !== "training" && rows.map(({ number: n, section, question }, i) => {
          const open = expanded.includes(n);
          return <div className="paper-row" key={n}>
            {section && section !== rows[i - 1]?.section && <h2 className="paper-section">{section}</h2>}
            <article className="paper-question">
              <div className="paper-question-tools">
                <button className="quiet paper-question-action" disabled={busy || addedIds.has(question.id)}
                  title={addedIds.has(question.id) ? "已加入总题库" : "加入总题库"}
                  aria-label={addedIds.has(question.id) ? `第 ${n} 题已加入总题库` : `将第 ${n} 题加入总题库`}
                  onClick={() => void add({ ...question, stem: compactStem(question.stem) })}><Icon name="plus" /></button>
                <button className="quiet paper-question-action" disabled={busy} title="编辑"
                  aria-label={`编辑第 ${n} 题`} onClick={() => setEditing(question)}><Icon name="edit" /></button>
              </div>
              <QuestionContent q={{ ...question, stem: compactStem(question.stem) }} context={paperContext}
                details={open} omitEmpty={false} stemPrefix={<strong className="paper-question-number">{n}.</strong>} />
              <button className="quiet paper-question-action paper-disclosure" aria-expanded={open}
                title={open ? "收起答案与解析" : "展开答案与解析"}
                aria-label={`${open ? "收起" : "展开"}第 ${n} 题`}
                onClick={() => setExpanded(current => open ? current.filter(item => item !== n) : [...current, n])}>
                <Icon name="chevron" />
              </button>
            </article>
          </div>;
        })}
      </div>
    </main>
    {trainingId && <PaperTraining papers={(catalog ?? []).filter(item => !item.trashed && item.kind !== "training")}
      selected={paper?.kind === "training" ? undefined : paper}
      close={() => setTrainingId(undefined)} finish={prepareTrainingReview} />}
    {trainingReview && <ReviewEditor paper={trainingReview} timed
      close={() => setTrainingReview(undefined)} save={saveReview} />}
    {binding && <BindTraining training={binding} papers={catalog ?? []}
      close={() => setBinding(undefined)} save={finishBinding} />}
    {trashOpen && <PaperTrash papers={(catalog ?? []).filter(item => item.trashed)} busy={trashBusy}
      error={removal ? "" : trashError} close={() => { if (!trashBusy) setTrashOpen(false); }}
      restore={item => void changeTrash(item, "restore")} remove={item => confirmRemoval(item, "delete")} />}
    {removal && <Modal title={removal.action === "delete" ? "彻底删除试卷" : "移入垃圾箱"}
      onClose={() => { if (!trashBusy) setRemoval(undefined); }}>
      <div className="modal-content">
        <strong>{removal.paper.title}</strong>
        <span>{removal.action === "delete" ? "试卷及其做题记录将被彻底删除，无法恢复。" : "试卷和做题记录将移入垃圾箱，可以随时恢复。"}</span>
        {trashError && <p className="warning" role="alert">{trashError}</p>}
      </div>
      <footer className="dialog-footer">
        <button type="button" disabled={trashBusy} onClick={() => { setTrashError(""); setRemoval(undefined); }}>取消</button>
        <button type="button" className={removal.action === "delete" ? "danger" : "primary"} disabled={trashBusy}
          onClick={() => void changeTrash(removal.paper, removal.action)}>
          {removal.action === "delete" ? "彻底删除" : "移入垃圾箱"}
        </button>
      </footer>
    </Modal>}
    {reviewing && paper && <ReviewEditor key={`${paper.id}:${historyIndex}`}
      paper={historyIndex < 0 ? paper : { ...paper, review: paper.review_history?.[historyIndex] }}
      history={paper.review_history} selectHistory={setHistoryIndex} readOnly={historyIndex >= 0}
      close={() => setReviewing(false)} save={saveReview} />}
    {editing && <PaperEditor question={editing} close={() => setEditing(undefined)} save={question => {
      setCatalog(current => current?.map(item => item.id === paperId ? {
        ...item, rows: item.rows.map(row => row.question.id === question.id ? { ...row, question } : row),
      } : item));
      setEditing(undefined);
      report("套卷题目已保存。");
    }} />}
  </div>;
}
