import { PaperCalendar } from "./paper-calendar";
import type { Paper } from "./papers";
const fmt = (n: number) => n.toLocaleString("zh-CN", { maximumFractionDigits: 1 });
export function paperResult(p: Paper) {
  const scored = p.rows.map(r => p.review?.questions[r.number]).filter(q => !q?.bad_question);
  const recorded = scored.filter(q => q?.deduction != null).length;
  const loss = scored.reduce((sum, q) => sum + (q?.deduction ?? 0), 0);
  return { recorded, loss, rate: p.review?.done && p.review.max_score > 0 ? (p.review.max_score - loss) / p.review.max_score * 100 : null };
}
export function PaperStats({ papers, open }: { papers: Paper[]; open: (id: string) => void }) {
  const done = papers.filter(p => p.review?.done);
  const scored = done.map(p => ({ paper: p, ...paperResult(p) })).filter(p => p.rate !== null);
  const now = new Date();
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  const today = key(now), start = key(new Date(now.getFullYear(), now.getMonth(), now.getDate()-29));
  const recent = done.filter(p => p.review!.completed_on >= start && p.review!.completed_on <= today).length;
  const ideal = scored.filter(p => p.paper.review!.ideal_score != null && p.paper.review!.ideal_score! >= p.paper.review!.max_score - p.loss);
  const avoidable = ideal.reduce((s,p) => s+p.paper.review!.ideal_score!-(p.paper.review!.max_score-p.loss),0);
  const loss = ideal.reduce((s,p) => s+p.loss,0);
  const types = new Map<string, {count:number; errors:number; loss:number}>();
  done.forEach(p => p.rows.forEach(r => {
    const question = p.review!.questions[r.number];
    if (question?.bad_question) return;
    const deduction = question?.deduction ?? 0;
    const t = types.get(r.question.question_type) ?? {count:0,errors:0,loss:0};
    t.count++; t.errors += Number(deduction>0); t.loss += deduction; types.set(r.question.question_type,t);
  }));
  const months = Array.from({length:6},(_,i) => {
    const month = key(new Date(now.getFullYear(),now.getMonth()-5+i,1)).slice(0,7);
    return {month,count:done.filter(p => p.review!.completed_on.startsWith(month) && p.review!.completed_on <= today).length};
  });
  const max = Math.max(1,...months.map(m=>m.count));
  const latest = scored.filter(p=>p.paper.review!.completed_on && p.paper.review!.completed_on<=today).sort((a,b)=>b.paper.review!.completed_on.localeCompare(a.paper.review!.completed_on)).slice(0,10);
  const flagged = done.filter(p=>p.rows.some(r=> {const q=p.review!.questions[r.number];return q && !q.bad_question && ((q.deduction??0)>0 || q.note.trim());}));
  return <div className="paper-stats">
    <p className="muted">统计当前分类、年份和卷别 / 省份，共 {papers.length} 套；不受完成状态筛选影响。</p>
    <dl className="stats-cards">{[
      ["完成率", papers.length ? `${fmt(done.length/papers.length*100)}%` : "—", `已完成 ${done.length} 套 · 剩余 ${papers.length-done.length} 套`],
      ["近 30 天完成", `${recent} 套`, "含今天，按完成日期统计"],
      ["平均得分率", scored.length ? `${fmt(scored.reduce((s,p)=>s+p.rate!,0)/scored.length)}%` : "—", `${scored.length} 套已完成 · 各卷等权`],
      ["非技术性失分占比", loss>0 ? `${fmt(avoidable/loss*100)}%` : "—", `${ideal.length} 套有效理想得分 · 合计 ${fmt(avoidable)} 分`],
    ].map(([label,value,hint])=><div key={label}><dt>{label}</dt><dd>{value}</dd><span>{hint}</span></div>)}</dl>
    {!papers.length && <p className="empty">当前范围没有试卷，请调整左侧筛选。</p>}
    <PaperCalendar papers={papers} open={open} />
    <div className="stats-grid"><section className="stats-panel"><h2>每月完成量</h2>{months.map(m=><div className="stats-month" key={m.month}><span>{m.month}</span><div className="stats-track"><i style={{width:`${m.count/max*100}%`}} /></div><strong>{m.count} 套</strong></div>)}<p className="muted">最近 6 个月；{done.filter(p=>!p.review!.completed_on).length} 套已完成但未填日期，不计入时间统计。</p></section>
    <section className="stats-panel"><h2>题型失分</h2>{types.size ? <table><thead><tr><th>题型</th><th>题数</th><th>失分题占比</th><th>累计扣分</th></tr></thead><tbody>{[...types].sort((a,b)=>b[1].loss-a[1].loss).map(([name,t])=><tr key={name}><th>{name}</th><td>{t.count}</td><td>{fmt(t.errors/t.count*100)}%</td><td>{fmt(t.loss)}</td></tr>)}</tbody></table>:<p className="muted">暂无已完成试卷。</p>}<p className="muted">统计所有已完成试卷中的有效题目，坏题排除，未填扣分按 0 计算。</p></section></div>
    <section className="stats-panel"><h2>最近成绩</h2>{latest.length ? <table><thead><tr><th>完成日期 / 试卷</th><th>得分 / 满分</th><th>得分率</th></tr></thead><tbody>{latest.map(p=><tr key={p.paper.id}><td><small className="muted">{p.paper.review!.completed_on}</small><br/><button className="quiet stats-link" onClick={()=>open(p.paper.id)}>{p.paper.title}</button></td><td>{fmt(p.paper.review!.max_score-p.loss)} / {fmt(p.paper.review!.max_score)}</td><td>{fmt(p.rate!)}%</td></tr>)}</tbody></table>:<p className="muted">暂无已完成且有完成日期的成绩。</p>}<p className="muted">最多显示最近 10 套。不同满分用得分率比较；每套按当前做题记录统计。</p></section>
    <div className="stats-grid">{[
      {title:"复盘参考",list:flagged,hint:"有扣分或备注的已完成试卷，点击后可查看做题记录。"},
    ].map(g=><section className="stats-panel" key={g.title}><h2>{g.title} · {g.list.length} 套</h2><p className="muted">{g.hint}</p><div className="stats-review-list">{g.list.map(p=><button className="quiet stats-link" key={p.id} onClick={()=>open(p.id)}>{p.title}<small className="muted">完成于 {p.review!.completed_on || "日期未填写"}</small></button>)}</div>{!g.list.length && <p className="muted">暂无</p>}</section>)}</div>
    <p className="muted">非技术性失分 = 理想得分 − 实际得分，占比以这些试卷的总失分为分母；理想得分低于实际得分的记录不参与此项统计。</p>
  </div>;
}
