import { describe, expect, it } from "vitest";
import { applyImageWidths, displayImageWidth, imagePattern, matchImage, analysisStatus, filteredQuestions, newFilters, newQuestion } from "./domain";

describe("analysis status", () => {
  const empty = { ...newQuestion("空白解析"), analysis: " \n　 " };
  const draft = { ...newQuestion("分析草稿"), analysis: "第一步", analysis_incomplete: true };
  const complete = { ...newQuestion("已写解析"), analysis: "完整解法" };
  const withImage = { ...newQuestion("图片解析"), analysis_image_paths: ["images/analysis.png"] };

  it("recognizes blank analysis and explicit marks while accepting image-only analysis", () => {
    expect(analysisStatus(empty)).toBe("未写解析");
    expect(analysisStatus(draft)).toBe("解析未写完");
    expect(analysisStatus(complete)).toBeUndefined();
    expect(analysisStatus(withImage)).toBeUndefined();
    expect(analysisStatus({ ...withImage, analysis_incomplete: true })).toBe("解析未写完");
    expect(analysisStatus({ ...draft, analysis_incomplete: undefined })).toBeUndefined();
  });

  it("combines the unfinished-analysis filter with the other filters", () => {
    const questions = [empty, draft, complete, withImage];
    const filters = { ...newFilters(), onlyUnfinishedAnalysis: true };
    expect(filteredQuestions(questions, filters)).toEqual([draft, empty]);
    expect(filteredQuestions(questions, { ...filters, text: "草稿" })).toEqual([draft]);
    expect(filteredQuestions(questions, newFilters())).toHaveLength(4);
  });
});

describe("shared question image widths", () => {
  const path = "images/paper-example.png";
  const key = "[[image:paper-example.png]]";

  it.each([
    "![图片](image:paper-example.png){width=80%}",
    "[[image:paper-example.png|width=80%]]",
    "[[image:paper-example.png]]{width=80%}",
  ])("uses the width in %s in either manager", text => {
    const code = [...text.matchAll(imagePattern())][0];
    expect(code[0]).toBe(text);
    expect(matchImage(code, [path], {})).toBe(path);
    expect(displayImageWidth(code, path, {}, {})).toBe(80);
    expect(applyImageWidths(text, [path], {}, {})).toEqual({ [key]: 80 });
  });

  it("preserves paper widths after copying into the library and supports auto", () => {
    const keys = { [path]: "ab12" };
    const widths = { [key]: 80 };
    const [plain] = key.matchAll(imagePattern());
    const [auto] = (key + "{width=auto}").matchAll(imagePattern());
    expect(displayImageWidth(plain, path, keys, widths)).toBe(80);
    expect(displayImageWidth(auto, path, keys, widths)).toBeUndefined();
    expect(applyImageWidths(auto[0], [path], keys, widths)).toEqual({});
  });
});
