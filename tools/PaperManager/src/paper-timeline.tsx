import { useState } from "react";

export type QuestionTiming = { number: number; end_ms: number };

export function formatDuration(ms: number, countdown = false) {
  const seconds = countdown ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  if (!countdown && minutes < 60) return `${minutes}:${rest}`;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:${rest}`;
}

export function questionTimes(timeline: QuestionTiming[]) {
  const times: Record<number, number> = {};
  let start = 0;
  for (const { number, end_ms } of timeline) {
    times[number] = (times[number] ?? 0) + end_ms - start;
    start = end_ms;
  }
  return times;
}

export function sequentialTimeline(numbers: number[], times: Record<number, number>) {
  let end = 0;
  return numbers.flatMap(number => {
    const time = times[number] ?? 0;
    if (time <= 0) return [];
    end += time;
    return [{ number, end_ms: end }];
  });
}

// Reassign the end of the source's latest intervals, keeping other intervals in place.
export function transferTiming(timeline: QuestionTiming[], source: number, target: number, amount: number) {
  const result: QuestionTiming[] = [];
  for (let i = timeline.length - 1; i >= 0; i--) {
    const entry = timeline[i];
    if (entry.number !== source || amount <= 0) {
      result.push(entry);
      continue;
    }
    const start = timeline[i - 1]?.end_ms ?? 0;
    const moved = Math.min(amount, entry.end_ms - start);
    result.push({ number: target, end_ms: entry.end_ms });
    if (entry.end_ms - moved > start) result.push({ number: source, end_ms: entry.end_ms - moved });
    amount -= moved;
  }
  return result.reverse();
}

export function PaperTimeline({ numbers, timeline, inferred }: {
  numbers: number[]; timeline: QuestionTiming[]; inferred: boolean;
}) {
  const [active, setActive] = useState<number>();
  const total = timeline.at(-1)?.end_ms ?? 0;
  if (!total) return <p className="muted">暂无做题时间记录。</p>;

  const detail = (ms: number) => {
    const fraction = ms % 1000;
    return formatDuration(ms) + (fraction ? "." + String(fraction).padStart(3, "0") : "");
  };
  const step = ([1, 2, 5, 10, 30, 60, 120, 300, 600, 900, 1800].find(s => s * 1000 >= total / 6)
    ?? Math.ceil(total / 6000)) * 1000;
  const ticks = Math.ceil(total / step);
  const width = ticks * step;
  const segments = timeline.map((item, i) => ({ ...item, start: timeline[i - 1]?.end_ms ?? 0, i }));
  const label = ({ number, start, end_ms }: typeof segments[number]) =>
    `第 ${number} 题 · ${detail(start)}–${detail(end_ms)} · 耗时 ${detail(end_ms - start)}`;

  return <section className="paper-timeline" aria-label="做题时间轴">
    <h3>做题时间轴</h3>
    <p className="muted">{inferred ? "旧记录按题号顺序推排。" : "横轴为有效做题时间，点击条带可查看该段耗时。"}</p>
    <div className="timeline-scroll scroll">
      <div className="timeline-chart">
        <div className="timeline-row">
          <span>题号</span>
          <div className="timeline-scale" aria-label="有效做题时间">
            {Array.from({ length: ticks + 1 }, (_, i) => <span key={i}>{formatDuration(i * step)}</span>)}
          </div>
        </div>
        {numbers.map(number => <div className="timeline-row" key={number}>
          <span>{number}</span>
          <div className="timeline-track" style={{ backgroundSize: `${100 / ticks}% 100%` }}>
            {segments.filter(item => item.number === number).map(item => <button key={item.i}
              type="button" className="timeline-band" title={label(item)} aria-label={label(item)}
              aria-pressed={active === item.i} onFocus={() => setActive(item.i)} onClick={() => setActive(item.i)}
              style={{ left: `${item.start / width * 100}%`, width: `${(item.end_ms - item.start) / width * 100}%` }} />)}
          </div>
        </div>)}
      </div>
    </div>
    <p className="timeline-detail muted" aria-live="polite">
      {active !== undefined && segments[active] ? label(segments[active]) : `已记录 ${detail(total)}`}
    </p>
  </section>;
}
