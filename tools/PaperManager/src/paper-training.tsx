import { useEffect, useRef, useState } from "react";
import { formatDuration, questionTimes, transferTiming, type QuestionTiming } from "./paper-timeline";
import type { Paper } from "./papers";
import { errorText } from "../../ProblemManager/src/domain";
import { Modal } from "../../ProblemManager/src/ui";

const limit = 2 * 60 * 60 * 1000;
export const defaultNumbers = Array.from({ length: 19 }, (_, i) => i + 1);
export type TrainingTarget = { paper: Paper } | { title: string };
export type TrainingDraft = {
  id: string;
  paper_id: string;
  title: string;
  elapsed_ms: number;
  timeline: QuestionTiming[];
  finished: boolean;
};

export function TimeTransfer({ numbers, times, move }: {
  numbers: number[]; times: Record<number, number>;
  move: (source: number, target: number, keep: number) => void;
}) {
  const [source, setSource] = useState<number>();
  const [target, setTarget] = useState<number>();
  const [seconds, setSeconds] = useState("");
  const current = source === undefined ? 0 : times[source] ?? 0;
  const value = Number(seconds);
  const keep = Math.round(value * 1000);
  const valid = seconds.trim() !== "" && Number.isFinite(value) && value >= 0 && keep < current;

  return <details className="time-transfer">
    <summary>手动编辑耗时</summary>
    <p className="muted">有时间轴时，从原题最后一段往前扣减，转移后保留原时间位置。</p>
    <div className="row wrap">
      <label>从哪题扣减<select value={source ?? ""} onChange={e => {
        const number = Number(e.target.value) || undefined;
        setSource(number);
        if (number === target) setTarget(undefined);
        setSeconds(number === undefined ? "" : String(times[number] / 1000));
      }}>
        <option value="">选择题号</option>
        {numbers.filter(number => times[number] > 0).map(number => <option key={number} value={number}>
          第 {number} 题（{formatDuration(times[number])}）
        </option>)}
      </select></label>
      <label>保留秒数<input type="text" inputMode="decimal" placeholder="如 20 或 600" disabled={source === undefined}
        value={seconds} onChange={e => setSeconds(e.target.value)} onKeyDown={e => {
          if (e.key === "Enter") e.preventDefault();
        }} /></label>
      <label>转移到<select value={target ?? ""} disabled={source === undefined}
        onChange={e => setTarget(Number(e.target.value) || undefined)}>
        <option value="">选择题号</option>
        {numbers.filter(number => number !== source).map(number => <option key={number} value={number}>第 {number} 题</option>)}
      </select></label>
      <button type="button" disabled={!valid || source === undefined || target === undefined} onClick={() => {
        if (valid && source !== undefined && target !== undefined) {
          move(source, target, keep);
          setSource(undefined);
          setTarget(undefined);
          setSeconds("");
        }
      }}>转移{valid ? ` ${(current - keep) / 1000} 秒` : "时间"}</button>
    </div>
  </details>;
}

export function PaperTraining({ trainingId, restored, papers, selected, close, persist, finish }: {
  trainingId: string; restored?: TrainingDraft; papers: Paper[]; selected?: Paper;
  close: (draft?: TrainingDraft) => void;
  persist: (id: string, draft?: TrainingDraft) => Promise<void>;
  finish: (target: TrainingTarget, timeline: QuestionTiming[], resume: () => void) => void;
}) {
  const [id, setId] = useState(restored?.paper_id ?? selected?.id ?? "");
  const [title, setTitle] = useState(restored?.title ?? "");
  const [phase, setPhase] = useState<"ready" | "running" | "paused" | "finished">(
    restored ? restored.finished ? "finished" : "paused" : "ready");
  const [elapsed, setElapsed] = useState(restored?.elapsed_ms ?? 0);
  const [timeline, setTimeline] = useState<QuestionTiming[]>(restored?.timeline ?? []);
  const times = questionTimes(timeline);
  const [history, setHistory] = useState<{ kind: "click" | "transfer"; timeline: QuestionTiming[] }[]>([]);
  const [discard, setDiscard] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const clock = useRef({ accrued: restored?.elapsed_ms ?? 0, started: 0 });
  const paper = papers.find(item => item.id === id);
  const trainingTitle = title.trim();
  const numbers = paper ? [...new Set(paper.rows.map(row => row.number))] : defaultNumbers;
  const missingPaper = !!id && !paper;

  function activeTime() {
    const { accrued, started } = clock.current;
    return Math.min(limit, accrued + (started ? Math.round(performance.now() - started) : 0));
  }

  useEffect(() => {
    if (phase !== "running") return;
    const interval = window.setInterval(() => setElapsed(activeTime()), 100);
    return () => window.clearInterval(interval);
  }, [phase]);

  function currentDraft(): TrainingDraft {
    return { id: trainingId, paper_id: id, title: paper?.title ?? trainingTitle,
      elapsed_ms: activeTime(), timeline, finished: phase === "finished" };
  }

  useEffect(() => {
    if (phase === "ready" || closingRef.current) return;
    function checkpoint() {
      if (closingRef.current) return;
      void persist(trainingId, currentDraft()).then(() => setSaveError(""), e => setSaveError(errorText(e)));
    }
    checkpoint();
    if (phase !== "running") return;
    const interval = window.setInterval(checkpoint, 5000);
    return () => window.clearInterval(interval);
  }, [phase, timeline, paper?.title, persist]);

  async function exitTraining(keep: boolean) {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    if (phase === "running") {
      stopClock();
      setPhase("paused");
    }
    const draft = keep ? currentDraft() : undefined;
    try {
      await persist(trainingId, draft);
      close(draft);
    } catch (e) {
      setSaveError(errorText(e));
      closingRef.current = false;
      setClosing(false);
    }
  }

  function stopClock() {
    const time = activeTime();
    clock.current.accrued = time;
    clock.current.started = 0;
    setElapsed(time);
    return time;
  }

  function toggle() {
    if (phase === "ready" && !paper && !trainingTitle) return;
    if (phase === "running") {
      stopClock();
      setPhase("paused");
    } else {
      clock.current.started = performance.now();
      setPhase("running");
    }
  }

  const checkpoint = timeline.at(-1)?.end_ms ?? 0;

  function mark(number: number) {
    if (phase !== "running") return;
    const time = activeTime();
    if (time <= checkpoint) return;
    setHistory(previous => [...previous, { kind: "click", timeline }]);
    setElapsed(time);
    setTimeline(previous => [...previous, { number, end_ms: time }]);
  }

  function transfer(source: number, target: number, keep: number) {
    setHistory(previous => [...previous, { kind: "transfer", timeline }]);
    setTimeline(transferTiming(timeline, source, target, times[source] - keep));
  }

  const last = history.at(-1);
  function undo() {
    if (!last) return;
    setTimeline(last.timeline);
    setElapsed(activeTime());
    setHistory(previous => previous.slice(0, -1));
  }

  function score() {
    if (phase !== "finished") {
      stopClock();
      setPhase("finished");
    }
    finish(paper ? { paper } : { title: trainingTitle }, timeline, () => {
      clock.current.started = performance.now();
      setPhase("running");
    });
  }

  const expired = elapsed >= limit;
  const pending = elapsed - checkpoint;
  const cancel = () => phase === "ready" ? close() : setDiscard(true);
  return <Modal title="定时训练" layout="training" onClose={cancel}>
    <div className="modal-content training-content">
      {phase === "ready" ? <>
        <label>训练试卷
          <select value={id} onChange={event => setId(event.target.value)}>
            <option value="">自由训练（第 1～19 题）</option>
            {papers.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        {!paper && <label>试卷名称
          <input type="text" required value={title} placeholder="例如：2026 年某校高三期中卷"
            onChange={event => setTitle(event.target.value)} />
        </label>}
      </> : <strong>{paper?.title ?? trainingTitle}</strong>}
      <div className="training-clock" aria-label="剩余时间">{formatDuration(limit - elapsed, true)}</div>
      <p className="muted">{phase === "finished" ? "已交卷，等待录入分数。" :
        expired ? "时间到。可以把最后一段时间记到对应题号，再完成答卷。" :
        phase === "paused" ? "已暂停。倒计时和单题耗时都已暂停。" :
        "做完或暂时离开一题时，点击这道题的题号，记下上一计时点以来的时间。回头再做时可以分段记录。"}</p>
      {phase !== "ready" && phase !== "finished" &&
        <p className="muted">本段待分配时间 {formatDuration(pending)}。交卷时只保存已记到题号的时间。</p>}
      <div className="training-grid">
        {numbers.map(number => <button key={number} type="button"
          disabled={closing || missingPaper || phase !== "running" || (expired && pending === 0)}
          onClick={() => mark(number)}>
          <strong>第 {number} 题</strong>
          <span>{times[number] === undefined ? "—" : formatDuration(times[number])}</span>
        </button>)}
      </div>
      {(phase === "running" || phase === "paused") && <>
        <div><button type="button" disabled={!last} onClick={undo}>
          {last?.kind === "transfer" ? "撤销上次转移" : "撤销上次点击"}
        </button></div>
        <TimeTransfer numbers={numbers} times={times} move={transfer} />
      </>}
      {missingPaper && <p role="alert">这套试卷暂不可用。可以保留进度，找回试卷后再继续。</p>}
      {saveError && <p role="alert">训练进度未能保存。{saveError}</p>}
      {discard && <div className="row wrap">
        <span>退出这次训练？</span>
        <button disabled={closing} onClick={() => setDiscard(false)}>继续留在训练</button>
        <button disabled={closing} onClick={() => void exitTraining(true)}>保存进度并退出</button>
        <button disabled={closing} className="danger" onClick={() => void exitTraining(false)}>放弃训练</button>
      </div>}
    </div>
    <footer className="dialog-footer">
      {phase === "ready" ? <button className="primary" disabled={!paper && !trainingTitle} onClick={toggle}>开始训练</button> : <>
        {phase !== "finished" && <button disabled={closing || missingPaper || expired && phase !== "paused"} onClick={toggle}>
          {phase === "paused" ? "继续训练" : "暂停训练"}
        </button>}
        <button className="primary" disabled={closing || missingPaper} onClick={score}>{phase === "finished" ? "继续填分" : "完成答卷"}</button>
      </>}
    </footer>
  </Modal>;
}
