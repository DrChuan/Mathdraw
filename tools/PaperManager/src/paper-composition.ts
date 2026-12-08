import type { Paper, PaperRow } from "./papers";
import { questionTimes } from "./paper-timeline";

export type CompositionQuestion = { paper: Paper; row: PaperRow; elapsed?: number; score?: number;
  technical: boolean; nontechnical: boolean };
export type TimeSample = { id: string; questionId: string; paper: Paper; number: number; elapsed: number; date: string };
export type Criteria = { time: boolean; technical: boolean; nontechnical: boolean };
export type ReviewDateRange = { from?: string; to?: string };

function questionMax(row: PaperRow) {
  const score = row.question.stem.match(/^\s*[（(](\d+(?:\.\d+)?)\s*分[）)]/)?.[1]
    ?? row.section.match(/每(?:小)?题\s*(\d+(?:\.\d+)?)\s*分/)?.[1];
  return score === undefined ? undefined : Number(score);
}

export function compositionData(papers: Paper[], { from, to }: ReviewDateRange = {}) {
  const hasDateRange = Boolean(from || to);
  const questions = new Map<string, CompositionQuestion>();
  const byNumber = new Map<number, TimeSample[]>();
  for (const paper of papers) {
    if (paper.trashed) continue;
    const reviews = [...(paper.review_history ?? []), ...(paper.review ? [paper.review] : [])].filter(item => {
      if (!item.done) return false;
      if (!hasDateRange) return true;
      const date = item.completed_on;
      return Boolean(date && (!from || date >= from) && (!to || date <= to));
    });
    if (hasDateRange && !reviews.length) continue;
    const attempts = reviews.map(review => ({
      review, times: review.timing ? questionTimes(review.timing) : undefined,
    }));
    for (const row of paper.rows) {
      const { number, question } = row;
      const latest = reviews.at(-1)?.questions[number];
      const max = questionMax(row);
      const score = max === undefined || !latest ? undefined
        : Number(Math.max(0, max - (latest.bad_question ? 0 : latest.deduction ?? 0)).toFixed(4));
      const entry: CompositionQuestion = { paper, row, score, technical: false, nontechnical: false };
      if (paper.kind !== "training" && question.stem.trim()) questions.set(question.id, entry);
      for (const [index, { review, times }] of attempts.entries()) {
        const record = review.questions[number];
        if (record && !record.bad_question) {
          const nontechnical = record.nontechnical_loss ?? 0;
          entry.nontechnical ||= nontechnical > 0;
          entry.technical ||= (record.deduction ?? 0) - nontechnical > 1e-9;
        }
        const elapsed = times ? times[number] : record?.elapsed_ms;
        if (elapsed === undefined || elapsed <= 0) continue;
        entry.elapsed = elapsed;
        const sample = { id: JSON.stringify([paper.id, number, index]), questionId: question.id, paper, number, elapsed, date: review.completed_on };
        const samples = byNumber.get(number) ?? [];
        samples.push(sample);
        byNumber.set(number, samples);
      }
    }
  }
  const groups = [...byNumber].sort(([a], [b]) => a - b).map(([number, samples]) => {
    samples.sort((a, b) => a.elapsed - b.elapsed);
    const mean = samples.reduce((sum, item) => sum + item.elapsed, 0) / samples.length;
    const deviation = Math.sqrt(samples.reduce((sum, item) => sum + (item.elapsed - mean) ** 2, 0) / samples.length);
    return { number, samples, mean, deviation };
  });
  return { questions, groups };
}

export function compositionSelection(data: ReturnType<typeof compositionData>, criteria: Criteria, k: number, manual: ReadonlyMap<string, boolean>) {
  const qualifyingTimes = new Map<string, number>();
  if (criteria.time) {
    for (const { samples, mean, deviation } of data.groups) {
      for (const sample of samples) {
        if (sample.elapsed <= mean + k * deviation) continue;
        qualifyingTimes.set(sample.questionId, sample.elapsed);
      }
    }
  }
  const automatic = new Set<string>();
  const selected = [...data.questions.values()].flatMap(entry => {
    const id = entry.row.question.id;
    const elapsed = qualifyingTimes.get(id);
    const matches = elapsed !== undefined
      || (criteria.technical && entry.technical) || (criteria.nontechnical && entry.nontechnical);
    if (matches) automatic.add(id);
    return (manual.get(id) ?? matches) ? [{ ...entry, elapsed: elapsed ?? entry.elapsed }] : [];
  }).sort((a, b) => a.row.number - b.row.number);
  return { automatic, selected };
}

export function compositionDuration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes ? `${minutes}分` : ""}${rest}秒`;
}

export function compositionAnnotation({ paper, row, elapsed, score }: CompositionQuestion) {
  const chars = Array.from(paper.title);
  return {
    source: chars.length > 10 ? chars.slice(0, 10).join("") + "..." : paper.title,
    number: `${row.number}题`,
    time: elapsed === undefined ? "用时—" : compositionDuration(elapsed),
    score: score === undefined ? "得分—" : score + "分",
  };
}
