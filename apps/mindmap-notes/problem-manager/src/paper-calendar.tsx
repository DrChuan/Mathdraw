import { useState } from "react";
import type { Paper } from "./papers";

export function calendarDays(year: number) {
  const first = new Date(year, 0, 1, 12);
  const count = Math.round((new Date(year + 1, 0, 1, 12).getTime() - first.getTime()) / 86400000);
  return {
    offset: first.getDay(),
    days: Array.from({ length: count }, (_, i) => {
      const date = new Date(year, 0, i + 1, 12);
      return { key: `${year}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`, month: date.getMonth(), day: date.getDate() };
    }),
  };
}

export function PaperCalendar({ papers, open }: { papers: Paper[]; open: (id: string) => void }) {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [selected, setSelected] = useState("");
  const done = papers.filter(p => p.review?.done);
  const byDate = new Map<string, Paper[]>();
  done.forEach(p => {
    const date = p.review!.completed_on;
    if (date) byDate.set(date, [...(byDate.get(date) ?? []), p]);
  });
  const years = [...new Set([currentYear, year, ...done.map(p => Number(p.review!.completed_on.slice(0, 4))).filter(y => y > 0)])].sort((a, b) => b - a);
  const { days, offset } = calendarDays(year);
  const total = days.reduce((sum, d) => sum + (byDate.get(d.key)?.length ?? 0), 0);
  const active = days.filter(d => byDate.has(d.key)).length;
  const selectedDate = selected.startsWith(`${year}-`) ? selected : [...days].reverse().find(d => byDate.has(d.key))?.key ?? days[0].key;
  const entries = byDate.get(selectedDate) ?? [];
  const weeks = Math.ceil((offset + days.length) / 7);
  return <section className="stats-panel paper-calendar">
    <div className="row wrap calendar-heading"><h2>做卷日历</h2><label>完成年份<select aria-label="日历完成年份" value={year} onChange={e => { setYear(Number(e.target.value)); setSelected(""); }}>{years.map(y => <option key={y} value={y}>{y} 年</option>)}</select></label><span className="muted">{total} 套 · {active} 天有完成记录</span></div>
    <p className="muted">颜色越深，当天完成的试卷越多。点击日期查看试卷；悬停可预览卷名。</p>
    <div className="calendar-scroll"><div className="calendar-layout" style={{ width: 34 + weeks * 15 }}>
      <div className="calendar-months" style={{ gridTemplateColumns: `repeat(${weeks}, 15px)` }}>{days.filter(d => d.day === 1).map(d => <span key={d.key} style={{ gridColumn: Math.floor((offset + days.indexOf(d)) / 7) + 1 }}>{d.month + 1}月</span>)}</div>
      <div className="calendar-weekdays">{["日", "一", "二", "三", "四", "五", "六"].map(d => <span key={d}>{d}</span>)}</div>
      <div className="calendar-grid" style={{ gridTemplateColumns: `repeat(${weeks}, 12px)` }}>{days.map((d, i) => {
        const list = byDate.get(d.key) ?? [];
        return <button key={d.key} type="button" className={`calendar-day calendar-level-${Math.min(list.length, 4)}`} style={{ gridColumn: Math.floor((offset + i) / 7) + 1, gridRow: (offset + i) % 7 + 1 }}
          aria-pressed={selectedDate === d.key} aria-label={`${d.key}，完成 ${list.length} 套${list.length ? `：${list.map(p => p.title).join('、')}` : ''}`}
          title={`${d.key} · ${list.length} 套${list.map(p => `\n${p.title}`).join('')}`} onClick={() => setSelected(d.key)} />;
      })}</div>
    </div></div>
    <div className="calendar-legend"><span>少</span>{[0, 1, 2, 3, 4].map(n => <span key={n} className={`calendar-swatch calendar-level-${n}`} title={n === 4 ? "4 套及以上" : `${n} 套`} />)}<span>多（4 套及以上）</span></div>
    <div className="calendar-detail" aria-live="polite"><h3>{selectedDate} · 完成 {entries.length} 套</h3>{entries.length ? <div className="stats-review-list">{entries.map(p => <button className="quiet stats-link" key={p.id} onClick={() => open(p.id)}>{p.title}<small className="muted">{p.kind === "official" ? "高考真题" : "模拟题"} · {p.year} · {p.region}</small></button>)}</div> : <p className="muted">当天没有完成记录。</p>}</div>
    <p className="muted">遵循当前统计筛选；{done.filter(p => !p.review!.completed_on).length} 套已完成但未填日期，未计入日历。每份试卷显示当前记录的完成日期。</p>
  </section>;
}
