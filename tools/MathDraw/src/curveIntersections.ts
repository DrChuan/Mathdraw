import { expressionText } from "./advanced";
import { algebraicRoots, algebraicSystem } from "./constraints/algebraic";
import type { AlgebraicValue } from "./constraints/types";
import { curveFunction, implicitIntersections, roots } from "./constructions";
import { equation, evaluate, isLineEquation, parseExpression } from "./expression";
import type { DrawingCurve, Vec2 } from "./types";
import { pointAt } from "./parametric";
import { substituteNames } from "./parameters";

type Range = DrawingCurve["range"];
type Equation = ReturnType<typeof equation>;
export interface CurveCrossing {
  point: Vec2;
  exact?: [ExactCoordinate, ExactCoordinate];
}
type ExactCoordinate = AlgebraicValue | { expression: string };

function implicitSource(parsed: Equation, x = "x", y = "y") {
  const rhs = expressionText(parsed.ast, { x, y, u: x, v: y }, true);
  return parsed.type === "implicit" ? `${rhs}=0` : `${parsed.type === "y" ? y : x}=${rhs}`;
}

function inverseRoots(source: string, lo: number, hi: number) {
  // The expression was generated from parsed equations, with one top-level equality.
  let parts: ReturnType<typeof parseExpression>[];
  try { parts = source.split("=").map(part => parseExpression(part, ["t"])); }
  catch { return; }
  const call = parts.find(part => part.type === "call" && !Number.isFinite(evaluate(part)));
  if (call?.type !== "call" || call.args.length !== 1) return;
  const constant = parts.find(part => part !== call)!;
  const level = evaluate(constant);
  if (!Number.isFinite(level)) return;
  const inner = call.args[0];
  const serialize = (t: string) => expressionText(inner, { t }, true);
  if (!isLineEquation(`${serialize("x")}=0`)) return;
  const offset = evaluate(inner, {t: 0}), slope = evaluate(inner, {t: 1}) - offset;
  if (!Number.isFinite(slope) || slope === 0) return;
  const value = expressionText(constant, {}, true);
  const inverses: { phase: number; expression: string; period?: [number, string] }[] = [];
  switch (call.name) {
    case "abs":
      if (level >= 0) inverses.push({phase: level, expression: value});
      if (level > 0) inverses.push({phase: -level, expression: `-(${value})`});
      break;
    case "sqrt":
      if (level >= 0) inverses.push({phase: level ** 2, expression: `(${value})^2`});
      break;
    case "ln":
    case "log":
      inverses.push({phase: Math.exp(level), expression: `exp(${value})`});
      break;
    case "exp":
      if (level > 0) inverses.push({phase: Math.log(level), expression: `ln(${value})`});
      break;
    case "sin":
      if (Math.abs(level) <= 1) {
        const phase = Math.asin(level);
        inverses.push({phase, expression: level === 0 ? "0" : `asin(${value})`, period: level === 0 ? [Math.PI, "pi"] : [2*Math.PI, "2*pi"]});
        if (Math.abs(level) < 1 && level !== 0) inverses.push({phase: Math.PI-phase, expression: `pi-asin(${value})`, period: [2*Math.PI, "2*pi"]});
      }
      break;
    case "cos":
      if (Math.abs(level) <= 1) {
        const phase = Math.acos(level);
        inverses.push({phase, expression: `acos(${value})`, period: [2*Math.PI, "2*pi"]});
        if (Math.abs(level) < 1) inverses.push({phase: -phase, expression: `-acos(${value})`, period: [2*Math.PI, "2*pi"]});
      }
      break;
    case "tan":
      inverses.push({phase: Math.atan(level), expression: level === 0 ? "0" : `atan(${value})`, period: [Math.PI, "pi"]});
      break;
    default: return;
  }
  const roots: { parameter: number; expression: string }[] = [];
  const bounds = [offset + slope * lo, offset + slope * hi];
  for (const {phase, expression, period} of inverses) {
    const first = period ? Math.ceil((Math.min(...bounds) - phase) / period[0] - 1e-10) : 0;
    const last = period ? Math.floor((Math.max(...bounds) - phase) / period[0] + 1e-10) : 0;
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last - first > 1000)
      throw new Error("当前范围内交点过多，请缩小范围");
    for (let k = first; k <= last; k++) {
      const parameter = (phase + k * (period?.[0] ?? 0) - offset) / slope;
      if (!Number.isFinite(parameter)) continue;
      const shift = period && (k === 1 ? period[1] : k === -1 ? `-(${period[1]})` : `(${k})*(${period[1]})`);
      const angle = k === 0 ? expression : expression === "0" ? shift! : `(${expression})+(${shift})`;
      const exact = inner.type === "variable" ? angle : `((${angle})-(${serialize("0")}))/((${serialize("1")})-(${serialize("0")}))`;
      roots.push({parameter, expression: exact});
    }
  }
  return roots.sort((a,b)=>a.parameter-b.parameter);
}

export function curveCrossings(
  sources: [string, string],
  functions: [(x: number, y: number) => number, (x: number, y: number) => number],
  range: Range,
  explicitIndex: number,
): CurveCrossing[] {
  const parsed = sources.map(source => equation(source));
  const deadline = Date.now() + 150;
  const exact = algebraicSystem(parsed.map(p => implicitSource(p)), ["x", "y"], {}, deadline);
  if (exact) return exact.map(pair => ({
    point: [pair[0].approximate, pair[1].approximate],
    exact: pair,
  }));
  if (explicitIndex >= 0) {
    const graph = parsed[explicitIndex];
    const horizontal = graph.type === "y";
    const evaluatePoint = (t: number): Vec2 => {
      const value = evaluate(graph.ast, horizontal ? { x: t, u: t } : { y: t, v: t });
      return horizontal ? [t, value] : [value, t];
    };
    const residual = (t: number) => functions[1 - explicitIndex](...evaluatePoint(t));
    const rhs = expressionText(graph.ast, { x: "t", y: "t", u: "t", v: "t" }, true);
    const reduced = horizontal
      ? implicitSource(parsed[1 - explicitIndex], "t", rhs)
      : implicitSource(parsed[1 - explicitIndex], rhs, "t");
    const lo = range[horizontal ? 0 : 2], hi = range[horizontal ? 1 : 3];
    const withParameter = (parameter: number, root: ExactCoordinate): CurveCrossing => {
      const point = evaluatePoint(parameter);
      if (!root.expression) return {point};
      const term = `(${root.expression})`;
      const other = {expression: expressionText(graph.ast, {x: term, y: term, u: term, v: term}, true)};
      return {point, exact: horizontal ? [root, other] : [other, root]};
    };
    const inverted = inverseRoots(reduced, lo, hi);
    if (inverted) return inverted.filter(({parameter}) => Number.isFinite(residual(parameter)))
      .map(({parameter,expression}) => withParameter(parameter, {expression}));
    const isolated = algebraicRoots(reduced, "t", {}, deadline);
    if (isolated) return isolated.filter(root => Number.isFinite(residual(root.approximate)))
      .map(root => withParameter(root.approximate, root));
    const parameters = roots(residual, lo, hi, 100);
    return parameters.filter(t => Number.isFinite(residual(t))).map(t => ({ point: evaluatePoint(t) }));
  }
  return implicitIntersections(...functions, range, 100).map(point => ({ point }));
}

/** Substitute the actual parametrization before scanning its allowed interval. */
export function parameterEquationCrossings(parametric: DrawingCurve, otherSource: string): Vec2[] {
  const param = parametric.parametric!;
  const source = implicitSource(equation(otherSource), `(${param.x})`, `(${param.y})`);
  const target = curveFunction({ ...parametric, equation: otherSource });
  const residual = (t: number) => target(...pointAt(parametric, t));
  const exact = algebraicRoots(source, "t", {}, Date.now() + 150);
  const parameters = exact?.map(root => root.approximate) ?? roots(residual, param.tMin, param.tMax, 100);
  return parameters.filter(t => t >= param.tMin - 1e-10 && t <= param.tMax + 1e-10 &&
    Number.isFinite(residual(t))).map(t => pointAt(parametric, t));
}

export function algebraicParameterCrossings(first: DrawingCurve, second: DrawingCurve): Vec2[] | undefined {
  const a = first.parametric!, b = second.parametric!;
  const lhs = (source: string) => substituteNames(source, { t: "s" });
  const solutions = algebraicSystem([
    `${lhs(a.x)}=${b.x}`,
    `${lhs(a.y)}=${b.y}`,
  ], ["s", "t"], {}, Date.now() + 150);
  if (!solutions) return;
  const out: Vec2[] = [];
  for (const [s, t] of solutions) {
    if (s.approximate < a.tMin - 1e-10 || s.approximate > a.tMax + 1e-10 ||
        t.approximate < b.tMin - 1e-10 || t.approximate > b.tMax + 1e-10) continue;
    const point = pointAt(first, s.approximate), other = pointAt(second, t.approximate);
    if (Math.hypot(point[0] - other[0], point[1] - other[1]) < 1e-7 &&
        !out.some(p => Math.hypot(p[0] - point[0], p[1] - point[1]) < 1e-7)) out.push(point);
  }
  return out;
}
