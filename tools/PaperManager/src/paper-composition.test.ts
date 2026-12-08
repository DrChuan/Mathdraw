import { describe, expect, it } from "vitest";
import { newQuestion } from "../../ProblemManager/src/domain";
import { compositionAnnotation, compositionData, compositionDuration, compositionSelection } from "./paper-composition";
import type { Paper } from "./papers";

const onlyTime = { time: true, technical: false, nontechnical: false };

function review(elapsed: number, deduction = 0, nontechnical_loss = 0) {
  return {
    done: true, completed_on: "2026-12-08", max_score: 150, ideal_score: null,
    questions: { 12: { elapsed_ms: elapsed, deduction, nontechnical_loss, note: "" } },
  };
}

function paper(id: string, current: Paper["review"], history: NonNullable<Paper["review_history"]> = []): Paper {
  return {
    id, title: "2026杭州一模", year: 2026, region: "浙江", kind: "mock", source_file: "",
    rows: [{ number: 12, section: "每小题5分", question: { ...newQuestion("题干"), id } }],
    review: current, review_history: history,
  };
}

describe("组卷", () => {
  it("用时显示省略秒的小数部分", () => {
    expect(compositionDuration(33444)).toBe("33秒");
    expect(compositionDuration(273999)).toBe("4分33秒");
  });

  it("按题号统计历次用时，采用总体标准差，严格排除等于阈值的值", () => {
    const first = paper("a", review(1000));
    const second = paper("b", review(3000));
    second.review!.timing = [{ number: 12, end_ms: 3000 }];
    second.review!.questions[12].elapsed_ms = 999;
    const data = compositionData([first, second]);
    expect(data.groups[0]).toMatchObject({ number: 12, mean: 2000, deviation: 1000 });
    expect(compositionSelection(data, onlyTime, 1, new Map()).selected).toEqual([]);
    expect(compositionSelection(data, onlyTime, 0.9, new Map([["a", true]])).selected.map(entry => entry.elapsed)).toEqual([1000, 3000]);
  });

  it("多次命中和多项标准取并集，导出最长命中用时和上次得分", () => {
    const target = paper("target", review(1000, 3, 3), [review(273000, 2), review(200000)]);
    const bad = paper("bad", review(1000, 4, 1));
    bad.review!.questions[12].bad_question = true;
    const data = compositionData([target, bad]);
    for (const key of ["technical", "nontechnical"] as const) {
      const entries = compositionSelection(data, { ...onlyTime, time: false, [key]: true }, 0, new Map()).selected;
      expect(entries.map(entry => entry.paper.id)).toEqual(["target"]);
    }
    const selected = compositionSelection(data, { time: true, technical: true, nontechnical: true }, 0, new Map([["target", true]])).selected;
    expect(selected).toHaveLength(1);
    expect(compositionAnnotation(selected[0])).toEqual({ source: "2026杭州一模", number: "12题", time: "4分33秒", score: "2分" });
  });

  it("手动反选覆盖全部自动标准，并可恢复自动入选", () => {
    const data = compositionData([paper("a", review(1000)), paper("b", review(3000, 2))]);
    const criteria = { ...onlyTime, technical: true };
    const manual = new Map([["a", true], ["b", false]]);

    const overridden = compositionSelection(data, criteria, 0, manual);
    expect([...overridden.automatic]).toEqual(["b"]);
    expect(overridden.selected.map(entry => entry.paper.id)).toEqual(["a"]);
    expect(compositionSelection(data, criteria, 1, manual).selected.map(entry => entry.paper.id)).toEqual(["a"]);

    manual.delete("b");
    expect(compositionSelection(data, criteria, 0, manual).selected.map(entry => entry.paper.id)).toEqual(["a", "b"]);
  });

  it("日期范围含首尾，只用区间内的历次记录统计，并限制手动选题", () => {
    const from = "2026-12-01";
    const to = "2026-12-07";
    const first = { ...review(1000, 2), completed_on: from };
    const last = { ...review(2000, 1), completed_on: to };
    const later = paper("later", review(10000, 5, 5), [first]);
    const papers = [later, paper("last", last), paper("outside", review(9000, 3)),
      paper("undated", { ...review(5000), completed_on: "" }),
      paper("incomplete", { ...first, done: false })];

    const data = compositionData(papers, { from, to });
    expect(data.groups[0]).toMatchObject({ mean: 1500, deviation: 500 });
    expect(data.groups[0].samples.map(item => item.date)).toEqual([from, to]);
    expect(data.questions.get("later")).toMatchObject({ score: 3, elapsed: 1000, nontechnical: false });
    const manual = new Map([["outside", true], ["undated", true], ["incomplete", true], ["later", false]]);
    expect(compositionSelection(data, onlyTime, 0, manual).selected.map(entry => entry.paper.id)).toEqual(["last"]);

    expect([...compositionData(papers, { from: "2026-12-08" }).questions.keys()]).toEqual(["later", "outside"]);
    expect([...compositionData(papers, { to: from }).questions.keys()]).toEqual(["later"]);
    expect(compositionData(papers, { from: to, to: from }).questions.size).toBe(0);
  });

  it("纳入未绑定的自由训练用时，待绑定后才可导出，忽略垃圾箱", () => {
    const free = { ...paper("free", review(5000)), kind: "training" as const };
    const trashed = { ...paper("trashed", review(10000)), trashed: true };
    const unattempted = paper("unattempted", undefined);
    unattempted.title = "2026杭州市高三教学检测";
    const data = compositionData([free, trashed, unattempted]);
    expect(data.groups[0].mean).toBe(5000);
    const picked = compositionSelection(data, onlyTime, -3, new Map([["free", true], ["trashed", true], ["unattempted", true]])).selected;
    expect(picked).toHaveLength(1);
    expect(compositionAnnotation(picked[0])).toEqual({ source: "2026杭州市高三教...", number: "12题", time: "用时—", score: "得分—" });
  });
});
