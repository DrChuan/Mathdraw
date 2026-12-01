import { useEffect, useRef, useState } from "react";
import type { Paper } from "./papers";
import { Modal } from "../../ProblemManager/src/ui";

const limit = 2 * 60 * 60 * 1000;
export const defaultNumbers = Array.from({ length: 19 }, (_, i) => i + 1);
export type TrainingTarget = { paper: Paper } | { title: string };

export function formatDuration(ms: number, countdown = false) {
  const seconds = countdown ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  if (!countdown && minutes < 60) return `${minutes}:${rest}`;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:${rest}`;
}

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

export function PaperTraining({ papers, selected, close, finish }: {
  papers: Paper[]; selected?: Paper; close: () => void;
  finish: (target: TrainingTarget, times: Record<number, number>) => void;
}) {
  const [id, setId] = useState(selected?.id ?? "");
  const [title, setTitle] = useState("");
  const [phase, setPhase] = useState<"ready" | "running" | "paused" | "finished">("ready");
  const [elapsed, setElapsed] = useState(0);
  const [times, setTimes] = useState<Record<number, number>>({});
  const [history, setHistory] = useState<{ kind: "click" | "transfer"; times: Record<number, number>; checkpoint: number }[]>([]);
  const [discard, setDiscard] = useState(false);
  const clock = useRef({ accrued: 0, started: 0, checkpoint: 0 });
  const paper = papers.find(item => item.id === id);
  const trainingTitle = title.trim();
  const numbers = paper ? [...new Set(paper.rows.map(row => row.number))] : defaultNumbers;

  function activeTime() {
    const { accrued, started } = clock.current;
    return Math.min(limit, accrued + (started ? Math.round(performance.now() - started) : 0));
  }

  useEffect(() => {
    if (phase !== "running") return;
    const interval = window.setInterval(() => setElapsed(activeTime()), 100);
    return () => window.clearInterval(interval);
  }, [phase]);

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

  function mark(number: number) {
    if (phase !== "running") return;
    const time = activeTime();
    const checkpoint = clock.current.checkpoint;
    const delta = time - checkpoint;
    if (delta <= 0) return;
    setHistory(previous => [...previous, { kind: "click", times, checkpoint }]);
    clock.current.checkpoint = time;
    setElapsed(time);
    setTimes(previous => ({ ...previous, [number]: (previous[number] ?? 0) + delta }));
  }

  function transfer(source: number, target: number, keep: number) {
    setHistory(previous => [...previous, { kind: "transfer", times, checkpoint: clock.current.checkpoint }]);
    setTimes({ ...times, [source]: keep, [target]: (times[target] ?? 0) + times[source] - keep });
  }

  const last = history.at(-1);
  function undo() {
    if (!last) return;
    clock.current.checkpoint = last.checkpoint;
    setTimes(last.times);
    setElapsed(activeTime());
    setHistory(previous => previous.slice(0, -1));
  }

  function score() {
    if (phase !== "finished") {
      stopClock();
      setPhase("finished");
    }
    finish(paper ? { paper } : { title: trainingTitle }, times);
  }

  const expired = elapsed >= limit;
  const pending = elapsed - clock.current.checkpoint;
  const cancel = () => phase === "ready" ? close() : setDiscard(true);
  return <Modal title="定时训练" onClose={cancel} wide>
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
        "做完一题就点题号，将上一计时点以来的时间记入该题。再次点击同一题会累加耗时。"}</p>
      {phase !== "ready" && phase !== "finished" &&
        <p className="muted">本段待分配时间 {formatDuration(pending)}。交卷时只保存已记到题号的时间。</p>}
      <div className="training-grid">
        {numbers.map(number => <button key={number} type="button"
          disabled={phase !== "running" || (expired && pending === 0)}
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
      {discard && <div className="row wrap">
        <span>放弃本次训练和已计时间？</span>
        <button onClick={() => setDiscard(false)}>保留训练</button>
        <button className="danger" onClick={close}>放弃训练</button>
      </div>}
    </div>
    <footer className="dialog-footer">
      {phase === "ready" ? <button className="primary" disabled={!paper && !trainingTitle} onClick={toggle}>开始训练</button> : <>
        {phase !== "finished" && <button disabled={expired && phase !== "paused"} onClick={toggle}>
          {phase === "paused" ? "继续训练" : "暂停训练"}
        </button>}
        <button className="primary" onClick={score}>{phase === "finished" ? "继续填分" : "完成答卷"}</button>
      </>}
    </footer>
  </Modal>;
}
