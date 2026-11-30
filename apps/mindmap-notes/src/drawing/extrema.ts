import { conicCoefficients } from "./conics";
import { equation, evaluate, parseExpression } from "./expression";
import { withinCurve } from "./parametric";
import { lineConic } from "./quadratic";
import type { DrawingCurve, Extremum, Vec2 } from "./types";

type Candidate = { point: Vec2; extremum: Extremum };

function visible(curve: DrawingCurve, point: Vec2) {
  const [x, y] = point;
  const [xmin, xmax, ymin, ymax] = curve.range;
  return point.every(Number.isFinite) && withinCurve(curve, point) &&
    (curve.followView !== false || (x >= xmin && x <= xmax && y >= ymin && y <= ymax));
}

function conicExtrema(curve: DrawingCurve, axis: 0 | 1): Vec2[] {
  const coefficients = conicCoefficients(curve.equation);
  if (!coefficients) return [];
  const scale = Math.max(...coefficients.map(Math.abs));
  if (!scale) return [];
  const q = coefficients.map(value => value / scale) as typeof coefficients;
  const [a, b, c, d, e] = q;
  const [u, v, w] = axis === 1 ? [2*a, b, d] : [b, 2*c, e];
  const curvature = axis === 1 ? a : c;
  if (!curvature || Math.hypot(u, v) < 1e-14) return [];
  return lineConic(q, u, v, w).filter(([x,y]) =>
    Math.abs(axis === 1 ? b*x+2*c*y+e : 2*a*x+b*y+d) > 1e-12
  ).sort((p,q) => p[axis]-q[axis] || p[1-axis]-q[1-axis]);
}

function parameterization(curve: DrawingCurve, parsed: ReturnType<typeof equation>) {
  if (curve.parametric) {
    const x = parseExpression(curve.parametric.x, ["t"]);
    const y = parseExpression(curve.parametric.y, ["t"]);
    return (t: number): Vec2 => [evaluate(x,{t}), evaluate(y,{t})];
  }
  if (parsed.type === "implicit") return undefined;
  return (t: number): Vec2 => parsed.type === "y"
    ? [t, evaluate(parsed.ast,{x:t,u:t})]
    : [evaluate(parsed.ast,{y:t,v:t}), t];
}

function refineParameter(at: (t: number) => Vec2, axis: 0|1, sign: 1|-1, interval: Vec2) {
  let [lo,hi] = interval;
  const score = (t: number) => sign*at(t)[axis];
  for (let i=0; i<54; i++) {
    const a = lo+(hi-lo)/3, b = hi-(hi-lo)/3;
    const fa = score(a), fb = score(b);
    if (!Number.isFinite(fa) || !Number.isFinite(fb)) return;
    if (fa < fb) lo = a;
    else hi = b;
  }
  const t = (lo+hi)/2, value = score(t);
  const h = (interval[1]-interval[0])/100;
  if (t-h <= interval[0] || t+h >= interval[1] || !Number.isFinite(value)) return;
  if (value <= score(t-h) || value <= score(t+h)) return;
  const point = at(t);
  // A pole can give very large values on a narrow interval without a finite extremum.
  const near = Math.max(Math.abs(score(t-h/100)-value),Math.abs(score(t+h/100)-value));
  const far = Math.max(Math.abs(score(t-h)-value),Math.abs(score(t+h)-value));
  if (!Number.isFinite(far) || near > 0.15*far) return;
  return point;
}

function implicitExtremum(parsed: ReturnType<typeof equation>, axis: 0|1, seed: Vec2): Vec2 | undefined {
  const f = (a: number, b: number) => {
    const [x,y] = axis === 1 ? [a,b] : [b,a];
    return evaluate(parsed.ast,{x,y,u:x,v:y});
  };
  let a=seed[1-axis], b=seed[axis];
  for (let i=0; i<24; i++) {
    const h=1e-4*Math.max(1,Math.abs(a)), k=1e-4*Math.max(1,Math.abs(b));
    const value=f(a,b), left=f(a-h,b), right=f(a+h,b);
    const fa=(right-left)/(2*h), faa=(right-2*value+left)/(h*h);
    const fb=(f(a,b+k)-f(a,b-k))/(2*k);
    const fab=(f(a+h,b+k)-f(a-h,b+k)-f(a+h,b-k)+f(a-h,b-k))/(4*h*k);
    const det=fa*fab-fb*faa;
    if (!Number.isFinite(det) || det===0) return;
    const da=(value*fab-fa*fb)/det, db=(fa*fa-value*faa)/det;
    a-=da;
    b-=db;
    if (Math.hypot(da,db)<1e-9) {
      if (Math.abs(f(a,b))>1e-6*Math.abs(fb) || !fb || !faa) return;
      return axis===1 ? [a,b] : [b,a];
    }
  }
}

export function extremumPoint(curve: DrawingCurve, extremum: Extremum): Vec2 | undefined {
  if (curve.locusInput || curve.reflectionInput) return;
  const {axis} = extremum;
  let point: Vec2 | undefined;
  if (extremum.type === "conic") point = conicExtrema(curve,axis)[extremum.index];
  else {
    const parsed = equation(curve.equation);
    if (extremum.type === "implicit") {
      if (parsed.type === "implicit" && !curve.parametric) point = implicitExtremum(parsed,axis,extremum.seed);
    } else {
      const at = parameterization(curve,parsed);
      if (at) point = refineParameter(at,axis,extremum.sign,extremum.interval);
    }
  }
  return point && visible(curve,point) ? point : undefined;
}

export function curveExtrema(curve: DrawingCurve, range: DrawingCurve["range"], paths: Vec2[][]): Candidate[] {
  if (curve.locusInput || curve.reflectionInput) return [];
  const out: Candidate[] = [];
  const add = (point: Vec2 | undefined, extremum: Extremum) => {
    if (point && visible(curve,point) && !out.some(candidate =>
      Math.hypot(candidate.point[0]-point[0],candidate.point[1]-point[1])<1e-7
    )) out.push({point,extremum});
  };
  if (!curve.parametric && conicCoefficients(curve.equation)) {
    const parsed=equation(curve.equation);
    const axes = parsed.type==="y" ? [1] as const : parsed.type==="x" ? [0] as const : [1,0] as const;
    for (const axis of axes) conicExtrema(curve,axis).forEach((point,index)=>add(point,{type:"conic",axis,index}));
    return out;
  }
  const parsed = equation(curve.equation);
  const at = parameterization(curve,parsed);
  if (!at) {
    for (const path of paths) for (let i=1; i+1<path.length; i++) {
      for (const axis of [1,0] as const) {
        const seed = path[i];
        if (!turns(path[i-1][axis],seed[axis],path[i+1][axis])) continue;
        const point = implicitExtremum(parsed,axis,seed);
        if (point && Math.hypot(point[0]-seed[0],point[1]-seed[1]) <= 3*Math.max(
          Math.hypot(seed[0]-path[i-1][0],seed[1]-path[i-1][1]),
          Math.hypot(seed[0]-path[i+1][0],seed[1]-path[i+1][1])
        )) add(point,{type:"implicit",axis,seed:point});
      }
    }
    return out;
  }
  const [lo,hi] = curve.parametric
    ? [curve.parametric.tMin,curve.parametric.tMax]
    : parsed.type==="y" ? range.slice(0,2) : range.slice(2,4);
  if (!(lo<hi)) return out;
  const count=320;
  const ts=Array.from({length:count+1},(_,i)=>lo+(hi-lo)*i/count);
  const samples=ts.map(at);
  const axes = curve.parametric ? [1,0] as const : parsed.type==="y" ? [1] as const : [0] as const;
  for(const axis of axes) for(let i=1;i<count;i++) {
    const sign=turns(samples[i-1][axis],samples[i][axis],samples[i+1][axis]);
    if(!sign) continue;
    const interval:Vec2=[ts[i-1],ts[i+1]];
    add(refineParameter(at,axis,sign,interval),{type:"parameter",axis,sign,interval});
  }
  return out;
}

function turns(a: number, b: number, c: number): 1|-1|undefined {
  if (![a,b,c].every(Number.isFinite) || (a===b && b===c)) return;
  if (b>=a && b>=c) return 1;
  if (b<=a && b<=c) return -1;
}
