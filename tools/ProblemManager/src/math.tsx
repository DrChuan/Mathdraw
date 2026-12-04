import { Fragment, type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import katex from "katex";
import { type ImageContext, type Question, type Target, choice, imagePattern, matchImage, displayImageWidth, storedImageWidth, options } from "./domain";

type Segment = { text: string; start: number; end: number; math: boolean; display?: boolean };

export function segments(text: string): Segment[] {
  const result: Segment[] = [];
  let from = 0;
  for (let at = 0; at < text.length; at++) {
    if (text.startsWith("\\$", at)) { at++; continue; }
    if (text[at] !== "$") continue;
    const delimiter = text.startsWith("$$", at) ? "$$" : "$";
    let end = text.indexOf(delimiter, at + delimiter.length);
    while (delimiter === "$" && end > 0 && (text.slice(0, end).match(/\\+$/)?.[0].length ?? 0) % 2) {
      end = text.indexOf(delimiter, end + 1);
    }
    if (end < 0) break;
    if (from < at) result.push({ text: text.slice(from, at), start: from, end: at, math: false });
    const source = text.slice(at + delimiter.length, end);
    result.push({ text: source.trim(), start: at + delimiter.length + source.length - source.trimStart().length,
      end: end + delimiter.length, math: true, display: delimiter === "$$" });
    from = end + delimiter.length;
    at = from - 1;
  }
  if (from < text.length) result.push({ text: text.slice(from), start: from, end: text.length, math: false });
  return result;
}

const groups: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const token = /[A-Za-z0-9._^']/;

function matching(s: string, index: number, backwards = false) {
  const from = s[index];
  const to = backwards ? Object.keys(groups).find(key => groups[key] === from) : groups[from];
  if (!to) return -1;
  const step = backwards ? -1 : 1;
  let depth = 0;
  for (let i = index; i >= 0 && i < s.length; i += step) {
    if (s[i] === from) depth++;
    else if (s[i] === to && --depth === 0) return i;
  }
  return -1;
}

function leftOperand(s: string, index: number): [number, number] | undefined {
  while (index >= 0 && /\s/.test(s[index])) index--;
  if (index < 0) return;
  if (Object.values(groups).includes(s[index])) {
    let start = matching(s, index, true);
    if (start < 0) return;
    const command = s.slice(0, start).match(/\\[A-Za-z]+$/);
    if (command) start -= command[0].length;
    if (start > 0 && "^_".includes(s[start - 1])) start = leftOperand(s, start - 2)?.[0] ?? start;
    return [start, index + 1];
  }
  if (!token.test(s[index])) return;
  let start = index;
  while (start > 0 && token.test(s[start - 1])) start--;
  if (s[start - 1] === "\\") start--;
  return [start, index + 1];
}

function rightOperand(s: string, index: number): [number, number] | undefined {
  while (index < s.length && /\s/.test(s[index])) index++;
  if (index >= s.length) return;
  if (groups[s[index]]) {
    const end = matching(s, index);
    return end < 0 ? undefined : [index, end + 1];
  }
  const command = s.slice(index).match(/^\\[A-Za-z]*\s*/);
  if (command) {
    const end = index + command[0].length;
    const groupEnd = s[end] === "{" ? matching(s, end) : -1;
    return [index, groupEnd < 0 ? end : groupEnd + 1];
  }
  let end = index;
  while (end < s.length && token.test(s[end])) {
    end++;
    if (s[end] === "{" && "^_".includes(s[end - 1])) {
      const scriptEnd = matching(s, end);
      if (scriptEnd < 0) return;
      end = scriptEnd + 1;
    }
  }
  return end > index ? [index, end] : undefined;
}

function texAtom(s: string, index: number): [string, number] | undefined {
  while (index < s.length && /\s/.test(s[index])) index++;
  if (index >= s.length) return;
  if (s[index] === "{") {
    const end = matching(s, index);
    return end >= 0 ? [s.slice(index + 1, end), end + 1] : undefined;
  }
  const command = s.slice(index).match(/^\\(?:[A-Za-z]+|.)/);
  const atom = command?.[0] ?? String.fromCodePoint(s.codePointAt(index)!);
  return [atom, index + atom.length];
}

export function normalizeFormula(source: string, expand = true) {
  let math = source.trim();
  if (expand) {
    const vector = /^[a-z](?:_[A-Za-z0-9]|_\{[^{}]+\}|'+|\\prime|\^(?:\\prime|\{(?:\\prime\s*|')+\}))*$/;
    math = math.replace(/\\v\{((?:[^{}]|\{[^{}]*\})*)\}/g, (_, v: string) =>
      `\\${vector.test(v) ? "boldsymbol" : "overrightarrow"}{${v}}`).replaceAll("@", "\\underline{\\quad\\quad}");
  }
  math = math.replace(/\\(?:tfrac|frac)(?![A-Za-z])/g, "\\dfrac")
    .replace(/\\+blank\b|\\+underline\{\\+quad\\+quad\}/g, "\\underline{\\quad\\quad}")
    .replace(/(\\mid)(?=\S)/g, "$1 ").replace(/\s*([<>])\s*/g, " $1 ");
  let compact = "", cursor = 0;
  for (let next = math.indexOf("\\dfrac"); next >= 0; next = math.indexOf("\\dfrac", cursor)) {
    compact += math.slice(cursor, next) + "\\dfrac";
    const numerator = texAtom(math, next + 6);
    const denominator = numerator && texAtom(math, numerator[1]);
    if (numerator && denominator) {
      compact += `{${numerator[0]}}{${denominator[0]}}`;
      cursor = denominator[1];
    } else cursor = next + 6;
  }
  math = compact + math.slice(cursor);
  for (let round = 0; round < 24; round++) {
    let changed = false;
    for (let i = math.indexOf("/"); i >= 0; i = math.indexOf("/", i + 1)) {
      const left = leftOperand(math, i - 1);
      const right = rightOperand(math, i + 1);
      if (!left || !right) continue;
      math = math.slice(0, left[0]) + `\\dfrac{${math.slice(...left).trim()}}{${math.slice(...right).trim()}}` + math.slice(right[1]);
      changed = true;
      break;
    }
    if (!changed) break;
  }
  // Keep ordinary fractions large, but let fractions in scripts inherit TeX's script size.
  const groupStyles: boolean[] = [];
  let inScript = false;
  let nextIsScript = false;
  let unbracedFractionEnd = 0;
  return math.replace(/\\(?:[A-Za-z]+|[\s\S])|\S/g, (token, index: number) => {
    const startsScript = nextIsScript;
    nextIsScript = token === "^" || token === "_";
    if (token === "{") {
      groupStyles.push(inScript);
      inScript ||= startsScript;
    } else if (token === "}") {
      inScript = groupStyles.pop() ?? false;
    }
    if (token !== "\\dfrac") return token;
    if (startsScript && !inScript && index >= unbracedFractionEnd) {
      const numerator = texAtom(math, index + token.length);
      const denominator = numerator && texAtom(math, numerator[1]);
      unbracedFractionEnd = denominator?.[1] ?? index + token.length;
    }
    return inScript || index < unbracedFractionEnd ? "\\frac" : token;
  });
}

export function normalizeText(text: string) {
  return segments(text).map(part => {
    if (!part.math) return part.text;
    const delimiter = part.display ? "$$" : "$";
    return delimiter + normalizeFormula(part.text, false) + delimiter;
  }).join("");
}

function jump(event: MouseEvent<HTMLElement>, offset: number, onJump?: (offset: number) => void, math = false) {
  if (!onJump || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  if (math) { onJump(offset); return; }
  const doc = event.currentTarget.ownerDocument as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const range = doc.caretRangeFromPoint?.(event.clientX, event.clientY);
  if (!range || !event.currentTarget.contains(range.startContainer)) { onJump(offset); return; }
  const before = doc.createRange();
  before.selectNodeContents(event.currentTarget);
  before.setEnd(range.startContainer, range.startOffset);
  onJump(offset + before.toString().length);
}

const formulaCache = new Map<string, string>();
const formulaLetters = /^[\p{Script=Latin}\p{Script=Greek}0-9]+$/u;
const explicitMathFonts = /(?:^| )(?:mathbb|mathcal|mathscr|mathfrak|mathsf|mathtt|amsrm)(?: |$)/;
const italicMathFont = /(?:^| )(?:mathnormal|mathit|boldsymbol)(?: |$)/;

function timesFormulaGlyphs(html: string) {
  return html.replace(/<span class="([^"]+)"([^>]*)>([^<>]+)<\/span>/g,
    (original, classes: string, attributes: string, text: string) => {
      if (!formulaLetters.test(text) || explicitMathFonts.test(classes)) return original;
      let glyphClasses = classes + " formula-glyph";
      if (italicMathFont.test(classes)) {
        if (/^[fj]/.test(text)) glyphClasses += " glyph-start-overhang";
        if (text.endsWith("f")) glyphClasses += " glyph-end-overhang";
      }
      return '<span class="' + glyphClasses + '"' + attributes + '>' + text + '</span>';
    });
}

export function MathText({ text, start = 0, onJump }: { text: string; start?: number; onJump?: (offset: number) => void }) {
  if (!text) return <span className="muted">（空）</span>;
  return <>{segments(text).map((part, index, parts) => {
    if (!part.math) {
      // A display already breaks the line. Consume only the source line break at its boundary.
      const previousDisplay = parts[index - 1]?.display;
      const leadingBreak = previousDisplay ? part.text.match(/^[ \t]*\r?\n/)?.[0].length ?? 0 : 0;
      let value = part.text.slice(leadingBreak);
      if (parts[index + 1]?.display && (!previousDisplay || /[^\s]/.test(value))) {
        value = value.replace(/\r?\n[ \t]*$/, "");
      }
      if (!value) return null;
      let offset = part.start + leadingBreak;
      return <Fragment key={part.start}>{value.split("@").map((value, i) => {
        const at = offset;
        offset += value.length + 1;
        return <Fragment key={i}>{i > 0 && <span className="blank" onClick={e => jump(e, start + at - 1, onJump, true)} />}
          <span onClick={e => jump(e, start + at, onJump)}>{value.replaceAll("\\$", "$")}</span>
        </Fragment>;
      })}</Fragment>;
    }
    const formula = normalizeFormula(part.text);
    const key = (part.display ? "$$" : "$") + formula;
    let html = formulaCache.get(key);
    if (!html) {
      html = timesFormulaGlyphs(katex.renderToString(formula, { throwOnError: false, strict: "ignore", trust: false,
        maxExpand: 1000, maxSize: 50, displayMode: !!part.display }));
      if (formulaCache.size > 4000) formulaCache.clear();
      formulaCache.set(key, html);
    }
    const before = parts[index - 1];
    const after = parts[index + 1];
    const spaceBefore = !part.display && before && !before.math && /\p{Script=Han}$/u.test(before.text);
    const spaceAfter = !part.display && after && !after.math && /^\p{Script=Han}/u.test(after.text);
    return <span key={part.start} data-space-before={spaceBefore || undefined} data-space-after={spaceAfter || undefined}
      onClick={e => jump(e, start + part.start, onJump, true)} dangerouslySetInnerHTML={{ __html: html }} />;
  })}</>;
}

const cachedImages = new Map<string, Promise<string>>();

export function QuestionImage({ path, context, width, thumb = false }: {
  path: string; context: ImageContext; width?: number; thumb?: boolean;
}) {
  const local = context.files?.[path];
  const [loaded, setLoaded] = useState("");
  const [size, setSize] = useState<{ src: string; width: number }>();
  useEffect(() => {
    setLoaded("");
    if (local) return;
    let active = true;
    const command = context.imageCommand ?? "read_image";
    const key = command + ":" + path;
    let pending = cachedImages.get(key);
    if (!pending) {
      pending = invoke<string>(command, { path });
      cachedImages.set(key, pending);
    }
    pending.then(value => { if (active) setLoaded(value); }).catch(() => cachedImages.delete(key));
    return () => { active = false; };
  }, [local, path, context.imageCommand]);
  const src = local || loaded;
  if (!src) return null;
  if (thumb || width == null) {
    return <img className={thumb ? "thumbnail" : "question-image"} src={src} alt="题目配图" />;
  }
  return <div className="scaled-question-image">
    <img key={src} className="question-image" src={src} alt="题目配图"
      onLoad={event => setSize({ src, width: event.currentTarget.naturalWidth })}
      style={{ width: size?.src === src ? size.width * width / 100 : undefined }} />
  </div>;
}

export function Analysis({ q, context, onJump }: { q: Question; context: ImageContext; onJump?: (offset: number) => void }) {
  const nodes: ReactNode[] = [];
  const used = new Set<string>();
  let offset = 0;
  for (const code of q.analysis.matchAll(imagePattern())) {
    const at = code.index!;
    if (at > offset) nodes.push(<MathText key={`text-${offset}`} text={q.analysis.slice(offset, at)} start={offset} onJump={onJump} />);
    offset = at + code[0].length;
    const path = matchImage(code, q.analysis_image_paths, context.keys);
    if (!path) continue;
    used.add(path);
    const width = displayImageWidth(code, path, context.keys, q.image_widths);
    nodes.push(<QuestionImage key={`img-${at}`} path={path} width={width} context={context} />);
  }
  if (offset < q.analysis.length) nodes.push(<MathText key={`text-${offset}`} text={q.analysis.slice(offset)} start={offset} onJump={onJump} />);
  for (const path of q.analysis_image_paths) {
    if (!used.has(path)) nodes.push(<QuestionImage key={path} path={path} context={context} width={storedImageWidth(path, context.keys, q.image_widths)} />);
  }
  return nodes.length ? <>{nodes}</> : <MathText text="" />;
}

function IllustratedText({ text, q, context, onJump }: {
  text: string; q: Question; context: ImageContext; onJump?: (offset: number) => void;
}) {
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const code of text.matchAll(imagePattern())) {
    const path = matchImage(code, q.image_paths, context.keys);
    if (!path) continue;
    const at = code.index;
    if (at > offset) nodes.push(<MathText key={offset} text={text.slice(offset, at)} start={offset} onJump={onJump} />);
    nodes.push(<QuestionImage key={at} path={path} context={context}
      width={displayImageWidth(code, path, context.keys, q.image_widths)} />);
    offset = at + code[0].length;
  }
  if (!nodes.length || offset < text.length) nodes.push(<MathText key={offset} text={text.slice(offset)} start={offset} onJump={onJump} />);
  return <>{nodes}</>;
}

function QuestionOptions({ q, context, onJump, aligned }: {
  q: Question; context: ImageContext; onJump?: (target: Target, offset: number) => void; aligned: boolean;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const illustrated = q.options.some(option => imagePattern().test(option));

  useLayoutEffect(() => {
    const element = grid.current;
    if (!aligned || !element) return;
    let width = -1;
    function measure() {
      if (!element) return;
      width = element.clientWidth;
      const gap = parseFloat(getComputedStyle(element).columnGap);
      element.dataset.measuring = "";
      const widest = Math.max(0, ...Array.from(element.children, child => child.getBoundingClientRect().width));
      delete element.dataset.measuring;
      const fits = (columns: number) => widest <= (width - (columns - 1) * gap) / columns;
      element.dataset.columns = !illustrated && fits(4) ? "4"
        : (illustrated ? width >= 440 : fits(2)) ? "2" : "1";
    }

    measure();
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== width) measure();
    });
    observer.observe(element);
    let active = true;
    void element.ownerDocument.fonts.ready.then(() => { if (active) measure(); });
    return () => { active = false; observer.disconnect(); };
  }, [aligned, illustrated, q.options]);

  return <div ref={grid} className={aligned ? "options aligned-options" : "options"}>
    {q.options.map((option, i) => option.trim() && <div key={i}><strong>{options[i]}.</strong>{" "}
      <IllustratedText text={option} q={q} context={context} onJump={onJump && (offset => onJump(`option_${i}`, offset))} />
    </div>)}
  </div>;
}

export function QuestionContent({ q, context, details, onJump, omitEmpty = false, stemPrefix }: {
  q: Question; context: ImageContext; details: boolean; onJump?: (field: Target, offset: number) => void; omitEmpty?: boolean; stemPrefix?: ReactNode;
}) {
  const at = (target: Target) => onJump && ((offset: number) => onJump(target, offset));
  const answer = !omitEmpty || !!q.answer.trim();
  const analysis = !omitEmpty || !!q.analysis.trim() || q.analysis_image_paths.length > 0;
  const note = !omitEmpty || !!q.note.trim();
  const used = new Set<string>();
  for (const text of [q.stem, ...(choice(q.question_type) ? q.options : [])]) {
    for (const code of text.matchAll(imagePattern())) {
      const path = matchImage(code, q.image_paths, context.keys);
      if (path) used.add(path);
    }
  }
  return <div className="question-text">
    <div>{stemPrefix}<IllustratedText text={q.stem} q={q} context={context} onJump={at("stem")} /></div>
    {q.image_paths.filter(path => !used.has(path)).map((path, i) => <QuestionImage key={`${path}-${i}`} path={path} context={context}
      width={storedImageWidth(path, context.keys, q.image_widths)} />)}
    {choice(q.question_type) && q.options.some(option => option.trim()) &&
      <QuestionOptions q={q} context={context} onJump={onJump} aligned={!!stemPrefix} />}
    {details && (answer || analysis || note) && <div className="question-details">
      {answer && <><h4>答案</h4><MathText text={q.answer} onJump={at("answer")} /></>}
      {analysis && <><h4>{q.question_type === "定理证明" ? "证明" : "解析"}</h4><Analysis q={q} context={context} onJump={at("analysis")} /></>}
      {note && <><h4>备注</h4><MathText text={q.note} onJump={at("note")} /></>}
    </div>}
  </div>;
}
