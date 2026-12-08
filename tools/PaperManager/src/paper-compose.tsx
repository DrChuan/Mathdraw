import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ExportDialog } from "../../ProblemManager/src/export";
import { errorText, keyForImage, type ImageContext, type Question } from "../../ProblemManager/src/domain";
import { QuestionContent } from "../../ProblemManager/src/math";
import { Check } from "../../ProblemManager/src/ui";
import { compositionAnnotation, compositionData, compositionDuration, compositionSelection, type Criteria, type ReviewDateRange } from "./paper-composition";
import type { Paper } from "./papers";

const manualKey = "papermanager.composition.manual.v1";

export function readCompositionManual() {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(manualKey) ?? "[]");
    const manual = new Map<string, boolean>();
    if (Array.isArray(items)) {
      for (const item of items) {
        if (typeof item === "string") manual.set(item, true);
        else if (Array.isArray(item) && typeof item[0] === "string" && typeof item[1] === "boolean") {
          manual.set(item[0], item[1]);
        }
      }
    }
    return manual;
  } catch {
    return new Map<string, boolean>();
  }
}

export function saveCompositionManual(manual: ReadonlyMap<string, boolean>) {
  localStorage.setItem(manualKey, JSON.stringify([...manual]));
}

async function imageContext(questions: Question[]): Promise<ImageContext> {
  const paths = new Set(questions.flatMap(question => [...question.image_paths, ...question.analysis_image_paths]));
  const keys = Object.fromEntries(await Promise.all([...paths].map(async path => [path, await keyForImage(path)])));
  return { keys, imageCommand: "read_paper_image" };
}

function QuestionPreview({ question }: { question: Question }) {
  const [context, setContext] = useState<ImageContext>({ keys: {}, imageCommand: "read_paper_image" });
  useEffect(() => {
    let active = true;
    void imageContext([question]).then(value => { if (active) setContext(value); }).catch(console.error);
    return () => { active = false; };
  }, [question]);
  return <QuestionContent q={question} context={context} details={false} />;
}

type Preview = { title: string; question?: Question; x: number; y: number };

const criteriaLabels = [
  ["time", "用时异常"],
  ["technical", "技术性失分"],
  ["nontechnical", "非技术性失分"],
] as const;

export function PaperCompose({ papers, manual, changeManual, clear, report }: {
  papers: Paper[]; manual: ReadonlyMap<string, boolean>; changeManual: (id: string, include?: boolean) => void;
  clear: () => void; report: (message: unknown) => void;
}) {
  const [criteria, setCriteria] = useState<Criteria>({ time: true, technical: false, nontechnical: false });
  const [k, setK] = useState(1);
  const [dates, setDates] = useState<ReviewDateRange>({});
  const [tab, setTab] = useState<"times" | "selected" | "manual">("times");
  const [preview, setPreview] = useState<Preview>();
  const previewTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(previewTimeout.current), []);
  const [preparing, setPreparing] = useState(false);
  const [exporting, setExporting] = useState<{ questions: Question[]; context: ImageContext; annotations: Record<string, ReturnType<typeof compositionAnnotation>> }>();
  const data = useMemo(() => compositionData(papers, dates), [papers, dates]);
  const hasDateRange = Boolean(dates.from || dates.to);
  const invalidRange = Boolean(dates.from && dates.to && dates.from > dates.to);
  const { automatic, selected } = useMemo(() => compositionSelection(data, criteria, k, manual), [data, criteria, k, manual]);
  const adjusted = [...manual.keys()].flatMap(id => data.questions.get(id) ?? []);

  function schedulePreviewClose() {
    clearTimeout(previewTimeout.current);
    previewTimeout.current = setTimeout(() => setPreview(undefined), 150);
  }

  function showPreview(target: HTMLElement, title: string, question?: Question) {
    clearTimeout(previewTimeout.current);
    const bounds = target.getBoundingClientRect();
    const width = target.ownerDocument.documentElement.clientWidth;
    const height = target.ownerDocument.documentElement.clientHeight;
    setPreview({ title, question, x: Math.max(8, Math.min(bounds.left, width - 528)),
      y: bounds.bottom + 310 < height ? bounds.bottom + 5 : Math.max(8, bounds.top - 305) });
  }

  function item(questionId: string, title: string, label: ReactNode, key: string) {
    const question = data.questions.get(questionId)?.row.question;
    const matches = automatic.has(questionId);
    const included = manual.get(questionId) ?? matches;
    return <span className="compose-item" key={key}
      onMouseEnter={e => showPreview(e.currentTarget, title, question)} onMouseLeave={schedulePreviewClose}
      onFocus={e => showPreview(e.currentTarget, title, question)} onBlur={() => setPreview(undefined)}>
      {question ? <label><input type="checkbox" aria-label={`组卷选入 ${title}`} checked={included}
        onChange={e => changeManual(questionId, e.target.checked === matches ? undefined : e.target.checked)} />{label}</label> : <span tabIndex={0}>{label}（未绑定）</span>}
    </span>;
  }

  async function openExport() {
    setPreparing(true);
    setPreview(undefined);
    try {
      const questions = selected.map(entry => entry.row.question);
      const annotations = Object.fromEntries(selected.map(entry => [entry.row.question.id, compositionAnnotation(entry)]));
      setExporting({ questions, annotations, context: await imageContext(questions) });
    } catch (e) {
      report(errorText(e));
    } finally {
      setPreparing(false);
    }
  }

  return <section className="compose" aria-label="组卷">
    <div className="compose-controls">
      <div className="row wrap" role="group" aria-label="组卷标准">
        {criteriaLabels.map(([key, label]) => <Check key={key} value={criteria[key]}
          onChange={() => setCriteria(current => ({ ...current, [key]: !current[key] }))}>{label}</Check>)}
      </div>
      <div className="row wrap compose-date-range" role="group" aria-label="做题日期范围">
        <span>做题日期</span>
        <label>从<input type="date" value={dates.from ?? ""} aria-label="做题开始日期"
          onChange={e => setDates({ ...dates, from: e.target.value })} /></label>
        <label>至<input type="date" value={dates.to ?? ""} aria-label="做题结束日期"
          onChange={e => setDates({ ...dates, to: e.target.value })} /></label>
        <button className="quiet" disabled={!hasDateRange} onClick={() => setDates({})}>清除日期</button>
      </div>
      {invalidRange && <p role="alert">开始日期须早于或等于结束日期。</p>}
      <label className="compose-slider">用时系数 k
        <input type="range" min="-3" max="5" step="0.1" value={k} onChange={e => setK(e.target.valueAsNumber)} />
        <output>{k.toFixed(1)}</output>
      </label>
      <div className="row wrap compose-tabs">
        <button aria-pressed={tab === "times"} onClick={() => setTab("times")}>用时分布</button>
        <button aria-pressed={tab === "selected"} onClick={() => setTab("selected")}>组卷结果（{selected.length}）</button>
        <button aria-pressed={tab === "manual"} onClick={() => setTab("manual")}>手动调整（{manual.size}）</button>
        <button disabled={!manual.size} onClick={clear}>清除手动调整</button>
        <button className="primary" disabled={!selected.length || preparing} onClick={() => void openExport()}>
          {preparing ? "正在准备…" : "导出组卷"}
        </button>
      </div>
    </div>
    <div className="compose-body scroll" onScroll={() => setPreview(undefined)}>
      {!invalidRange && (tab === "times" ? <>
        <p className="muted">按题号汇总历次有效计时，阈值为均值 + k × 标准差。可勾选加入，也可取消自动入选的题。自由训练绑定试卷后可选入组卷。</p>
        {!data.groups.length && <p>{hasDateRange ? "该日期范围内暂无用时记录。" : "暂无用时记录。"}</p>}
        {data.groups.map(({ number, mean, deviation, samples }) => {
          const limit = mean + k * deviation;
          const renderSample = (sample: typeof samples[number]) => item(sample.questionId,
            [sample.paper.title, `第 ${number} 题`, sample.date, compositionDuration(sample.elapsed)].filter(Boolean).join(" · "),
            compositionDuration(sample.elapsed), sample.id);
          const within = samples.filter(sample => sample.elapsed <= limit);
          const beyond = samples.filter(sample => sample.elapsed > limit);
          return <section className="compose-group" key={number}>
            <h2>第 {number} 题 <small>均值 {Math.round(mean / 1000)} 秒 · 标准差 {Math.round(deviation / 1000)} 秒</small></h2>
            <div className="compose-split">
              <div><h3>未超阈值（{within.length}）</h3><div className="compose-samples">{within.map(renderSample)}</div></div>
              <div className="compose-above"><h3>超过 {Math.round(limit / 1000)} 秒（{beyond.length}）</h3>
                <div className="compose-samples">{beyond.map(renderSample)}</div></div>
            </div>
          </section>;
        })}
      </> : <>
        {tab === "manual" && manual.size > adjusted.length &&
          <p className="muted">{manual.size - adjusted.length} 道手动调整的题目{hasDateRange ? "在当前范围内不可用" : "暂不可用"}。</p>}
        {!(tab === "manual" ? adjusted : selected).length && <p>当前没有可用题目。</p>}
        <ul className="compose-list">{(tab === "manual" ? adjusted : selected).map(entry => {
          const { paper, row } = entry;
          const title = `${paper.title} · 第 ${row.number} 题`;
          const id = row.question.id;
          return <li className="row wrap" key={id}>{item(id, title,
            <>{title}{entry.elapsed !== undefined && <small>{compositionDuration(entry.elapsed)}</small>}
              {entry.score !== undefined && <small>上次 {entry.score} 分</small>}</>, id)}
            {tab === "manual" && <>
              <span className="muted">{manual.get(id) ? "手动加入" : "手动排除"}</span>
              <button className="quiet" onClick={() => changeManual(id)}>恢复自动</button>
            </>}
          </li>;
        })}</ul>
      </>)}
    </div>
    {preview && <aside role="tooltip" className="compose-preview" onMouseEnter={() => clearTimeout(previewTimeout.current)}
      onMouseLeave={schedulePreviewClose} style={{ left: preview.x, top: preview.y }}>
      <strong>{preview.title}</strong>
      {preview.question ? <QuestionPreview key={preview.question.id} question={preview.question} /> : <p>绑定试卷后可查看题目。</p>}
    </aside>}
    {exporting && <ExportDialog questions={exporting.questions} context={exporting.context} paperAnnotations={exporting.annotations}
      basketName="训练组卷" close={() => setExporting(undefined)} report={report} />}
  </section>;
}
