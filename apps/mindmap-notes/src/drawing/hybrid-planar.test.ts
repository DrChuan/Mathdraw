import {sampleCurve} from './curves';
import {it,expect} from 'vitest';
import {newDrawing,type DrawingDocument} from './types';
import {normalizeDrawing} from './model';
import {appendHybridInput} from './hybridInput';
import {solveHybrid,assertHybridConditions,exactHybridSystem} from './hybridSolver';
import {resolveGeometry} from './geometry';
const input=(...lines:string[])=>lines.reduce((d,s)=>{try{return normalizeDrawing(solveHybrid(appendHybridInput(d,s)));}catch(error){throw Error(`输入 ${s}: ${(error as Error).message}`);}},newDrawing());
const planar=(d:DrawingDocument)=>{
 assertHybridConditions(d);
 for(const p of resolveGeometry(d).points.values())if(p.object)expect(p.p[2]).toBeCloseTo(0,7);
};
it('draws a triangle with natural lengths and angle in the plane',()=>{
 const d=input('三角形 ABC','AB=3','BC=4','∠ABC=60°');planar(d);
});
it('supports two-coordinate unknown points and batches',()=>{
 const d=input('点A(0,0)；B=(?,2)；AB=3');planar(d);
});
it('2024 national A ellipse: M(1,1.5), right focus F, line FP midpoint',()=>{
 const d=input('椭圆 C: x^2/4+y^2/3=1','点M(1,1.5)','F是C的右焦点','点P(4,0)','N为线段FP的中点');planar(d);
 expect(d.objects.some(o=>o.symbol==='N')).toBe(true);
});
it('2020 new national I ellipse: M(2,3), left vertex A, arbitrary point N',()=>{
 const d=input('椭圆 C: x^2/16+y^2/12=1','点M(2,3)','点A(-4,0)','N在曲线C上','三角形 AMN');planar(d);
});
it('keeps a free line in the plane when solving incidence',()=>{
 const d=input('直线 l','点A(1,2)','A在直线l上');planar(d);
});
it('2024 national A triangle: B=pi/3 and b²=9ac/4',()=>{
 const d=input('三角形 ABC','B=pi/3','b^2=9/4*a*c');planar(d);
});
it('2020 new national I triangle: sin A=sqrt(3) sin B, C=pi/6, ac=sqrt(3)',()=>{
 const d=input('三角形 ABC','sin A=sqrt(3)*sin B','C=pi/6','a*c=sqrt(3)');planar(d);
});
it('unknown ellipse axes can be solved from the points in the question',()=>{
 const d=input('a=?','b=?','椭圆 C: x^2/a^2+y^2/b^2=1','点M(2,3)','M在曲线C上');planar(d);
});
it('2022 new national II parabola: focal chord and a point on the x axis',()=>{
 const d=input('抛物线 C: y^2=4*x','直线 l','F_1在直线l上','点M(2,0)');planar(d);
});
it('2022 new national II hyperbola: focus (2,0) and asymptotes ±sqrt(3)x',()=>{
 const d=input('双曲线 C: x^2-y^2/3=1','直线 l','F_2在直线l上');planar(d);
});
it('2024 national A ellipse: draws both intersections of a line through P',()=>{
 const d=input('椭圆 C: x^2/4+y^2/3=1','点P(4,0)','l: y=0.1*(x-4)','直线l与曲线C交于A,B','N为AB的中点');planar(d);
});
it('accepts a textbook sentence and keeps the same input with axes hidden',()=>{
 const fresh={...newDrawing(),view:{...newDrawing().view,axes:false}};
 const d=normalizeDrawing(solveHybrid(appendHybridInput(fresh,'在三角形ABC中，AB=3，BC=4，B=pi/3')));
 planar(d);expect(d.view.axes).toBe(false);
});
it('2022 new national II triangle: squared sides and trigonometric product',()=>{
 const d=input('三角形 ABC','a^2-b^2+c^2=2','sin B=1/3','sin A*sin C=sqrt(2)/3');planar(d);
});
it('retains a real path dependency for natural-language moving points and their loci',()=>{
 const d=input('椭圆 C: x^2/16+y^2/12=1','点A(-4,0)','N在曲线C上','M为AN的中点');
 const n=d.objects.find(o=>o.symbol==='N')!;
 expect(n.kind==='point'&&n.construction.type).toBe('onPath');
 const next=appendHybridInput(d,'Locus(N,M)');
 const geometry=resolveGeometry(next);
 expect([...geometry.curves.values()].some(c=>c.derived?.type==='locus')).toBe(true);
});

for(const sources of [
 ['三角形 ABC','AB=3','BC=4','B=pi/3'],
 ['三角形 ABC','B=pi/3','b^2=9/4*a*c'],
 ['三角形 ABC','sin A=sqrt(3)*sin B','C=pi/6','a*c=sqrt(3)'],
 ['三角形 ABC','a^2-b^2+c^2=2','sin B=1/3','sin A*sin C=sqrt(2)/3'],
 ['a=?','b=?','椭圆 C: x^2/a^2+y^2/b^2=1','点M(2,3)','M在曲线C上','点A(-4,0)','A在曲线C上'],
])it(`certifies an algebraic solution or exact family: ${sources.join(';')}`,()=>{
 const d=sources.reduce((doc,source)=>appendHybridInput(doc,source),newDrawing());
 const exact=exactHybridSystem(d,15000);
 expect(exact.unsupported).toEqual([]);
 expect(exact.result?.complete,JSON.stringify(exact.result)).toBe(true);
 expect(exact.result?.kind).not.toBe('unresolved');
},20000);
it('traces a midpoint of the chord of a rotating line through a fixed point',()=>{
 const d=input('椭圆 C: x^2/4+y^2/3=1','点P(1,0)','过点P的直线l','直线l与曲线C交于A,B','N为AB的中点');
 const next=appendHybridInput(d,'Locus(A,N)');
 const curves=[...resolveGeometry(next).curves.values()];
 const locus=curves.find(c=>c.derived?.type==='locus')!;expect(locus).toBeTruthy();
 expect(sampleCurve(locus).paths.flat().length).toBeGreaterThan(30);
});
it('draws and exactly solves an ellipse with automatic unknown parameters and a>b>0',()=>{
 const d=input('椭圆 C: x^2/a^2+y^2/b^2=1(a>b>0)','点M(2,3)','M在曲线C上','点A(-4,0)','A在曲线C上');
 planar(d);
 const exact=exactHybridSystem(d,3000);
 expect(exact.unsupported).toEqual([]);expect(exact.result?.complete).toBe(true);
 expect(exact.result?.candidates).toHaveLength(1);
});
it('2020 new national I: solves the unknown left vertex from the stated slope',()=>{
 const d=input('椭圆 C: x^2/a^2+y^2/b^2=1(a>b>0)','点M(2,3)','M在曲线C上','A=(?,0)','A在曲线C上','AM的斜率为1/2');
 planar(d);
 const exact=exactHybridSystem(d,4000);expect(exact.unsupported).toEqual([]);expect(exact.result?.complete).toBe(true);expect(exact.result?.candidates).toHaveLength(1);
 const a=d.objects.find(o=>o.symbol==='A')!;expect(resolveGeometry(d).points.get(a.id)!.p[0]).toBeCloseTo(-4,5);
});
