import type {DrawingDocument} from './types';
import {parseConditions} from './constraints/input';
import {scalarRelation} from './constraints/scalarRelations';
import {angleConstant} from './constraints/symbolicGeometry';
import {substituteNames} from './parameters';
import {parseExpression} from './expression';
import {solveExactSystem,validateExactCertificate} from './constraints/exactSystem';

/** Side lengths remove the three rigid-motion variables from planar triangles. */
export function exactTriangleSystem(doc:DrawingDocument,budget:number){
 if(doc.dimension!=='2d')return;
 const rows=doc.hybrid?.conditions.filter(r=>r.enabled)??[];
 const shape=rows.find(r=>/^convexPolygon\(/.test(r.canonical)&&Object.keys(r.points).length===3);
 if(!shape)return;
 const names=Object.keys(shape.points),ids=names.map(n=>shape.points[n].id);
 if(rows.some(r=>r.incidence||Object.keys(r.numbers).length||Object.values(r.points).some(p=>!ids.includes(p.id))))return;
 const sides=['side_a','side_b','side_c'],h='triangle_h',sources=sides.map(s=>`${s}>0`);
 const side=(points:string[])=>{
  const missing=names.findIndex(n=>!points.includes(n));
  if(points.length!==2||missing<0)throw Error('不是三角形边');return sides[missing];
 };
 const trig=(points:string[],fn:string)=>{
  const opposite=sides[names.indexOf(points[1])],others=sides.filter(s=>s!==opposite),[b,c]=others;
  const cosine=`((${b})^2+(${c})^2-(${opposite})^2)/(2*(${b})*(${c}))`;
  const sine=`${h}/(2*(${b})*(${c}))`;
  return fn==='cos'?cosine:fn==='sin'?sine:`(${sine})/(${cosine})`;
 };
 const [a,b,c]=sides;
 sources.push(`${h}>0`,`${h}^2=2*${a}^2*${b}^2+2*${b}^2*${c}^2+2*${c}^2*${a}^2-${a}^4-${b}^4-${c}^4`);
 try{
  for(const row of rows){
   const conditions=parseConditions(row.canonical,names,row.id);
   for(const condition of conditions){
    if(condition.kind==='convexPolygon')continue;
    if(condition.kind==='vertexAngle'){
      const k=angleConstant(condition);if(k===undefined)return;
      const sineOnly=/^sin/i.test(condition.source);
      sources.push(`${trig(condition.refs.flat(),sineOnly?'sin':'cos')}=${sineOnly?angleConstant(condition,true):k}`);continue;
    }
    const parsed=scalarRelation(condition.source,names);let prepared=parsed.prepared;
    const replacements:Record<string,string>={};
    for(const measure of parsed.measures){
     if(!measure.angle){replacements[measure.name]=side(measure.points);continue;}
     prepared=prepared.replace(new RegExp(`\\b(sin|cos|tan)\\(${measure.name}\\*pi/180\\)`,'g'),(_,fn:string)=>`(${trig(measure.points,fn)})`);
    }
    sources.push(substituteNames(prepared,replacements));
   }
  }
 }catch{return;}
 // In a symmetric sine-product system, first derive the adjacent-side
 // product from the cosine law. This avoids a large quartic elimination.
 const originalSources=[...sources];
 const conditions=rows.flatMap(row=>parseConditions(row.canonical,names,row.id));
 const sine=conditions.find(c=>c.kind==='vertexAngle'&&/^sin\(/.test(c.source));
 if(sine){
   const opposite=sides[names.indexOf(sine.refs[1][0])],adjacent=sides.filter(s=>s!==opposite),k=angleConstant(sine,true)!;
   let difference:string|undefined,ratio:string|undefined;
   for(const condition of conditions)if(condition.kind==='scalarEquation'){
     const parsed=scalarRelation(condition.source,names),replace=Object.fromEntries(parsed.measures.filter(m=>!m.angle).map(m=>[m.name,side(m.points)]));
     const [left,right]=substituteNames(parsed.prepared,replace).split('=');
     const text=left.replace(/[()\s]/g,''),terms=[...text.matchAll(/([+-]?)(side_[abc])\^2/g)];
     if(terms.map(m=>m[0]).join('')===text&&terms.length===3&&terms.every(m=>(m[1]==='-'?-1:1)===(m[2]===opposite?-1:1)))difference=right;
     if(parsed.measures.length===2&&parsed.measures.every(m=>m.angle&&m.points[1]!==sine.refs[1][0])&&/^sin\(measure_0\*pi\/180\)\*sin\(measure_1\*pi\/180\)$/.test(left))ratio=right;
   }
   if(difference&&ratio){
     const product=`abs(${difference})/(2*sqrt(1-(${k})^2))`;
     const reduced=[...sides.map(s=>`${s}>0`),`${k}>0`,`${k}<1`,`${ratio}>0`,
       `${adjacent[0]}*${adjacent[1]}=${product}`,`${opposite}^2=(${product})*(${k})^2/(${ratio})`,
       `${adjacent[0]}^2+${adjacent[1]}^2=${opposite}^2+(${difference})`];
     if(conditions.length===4)sources.splice(0,sources.length,...reduced);else sources.push(...reduced);

   }
 }
 let height:string|undefined;
 for(const row of rows)for(const condition of parseConditions(row.canonical,names,row.id))if(condition.kind==='vertexAngle'){
   const k=angleConstant(condition,true),opposite=sides[names.indexOf(condition.refs[1][0])],others=sides.filter(s=>s!==opposite);
   if(k!==undefined){height=`2*(${others[0]})*(${others[1]})*(${k})`;break;}
 }
 let equations=height?sources.map(s=>substituteNames(s,{[h]:`(${height})` })):sources;
 const tokens=height?[b,a,c]:[h,b,a,c];
 type Ast=ReturnType<typeof parseExpression>;
 const degree=(a:Ast):number|undefined=>{
   if(a.type==='number')return a.value===0?-Infinity:0;
   if(a.type==='variable')return a.name===h?2:sides.includes(a.name)?1:0;
   if(a.type==='unary')return degree(a.value);
   if(a.type==='call')return a.args.every(v=>degree(v)===0)?0:undefined;
   const x=degree(a.left),y=degree(a.right);if(x===undefined||y===undefined)return;
   if(a.op==='+'||a.op==='-')return x===-Infinity?y:y===-Infinity?x:x===y?x:undefined;
   if(a.op==='*')return x+y;if(a.op==='/')return x-y;
   if(a.op==='^'&&a.right.type==='number')return x*a.right.value;return;
 };
 const homogeneous=equations.filter(s=>/=(?!=)/.test(s)).every(s=>{
   const parts=s.split('=');if(parts.length!==2)return false;
   try{const degrees=parts.map(s=>degree(parseExpression(s,tokens)));return degrees[0]!==undefined&&degrees[1]!==undefined&&(degrees[0]===degrees[1]||degrees.includes(-Infinity));}catch{return false;}
 });
 if(homogeneous)equations=[...equations,`${c}=1`];
 const result=solveExactSystem(equations,tokens,{deadline:Date.now()+budget});
 const originalEquations=height?originalSources.map(s=>substituteNames(s,{[h]:`(${height})`})):originalSources;
 for(const candidate of result.candidates)validateExactCertificate(candidate.certificate,candidate.values,originalEquations,tokens,Date.now()+2000);
 if(homogeneous&&result.complete&&result.candidates.length){
   result.kind='family';result.family={parameters:['scale'],assignments:Object.fromEntries(tokens.map(token=>[token,`(${result.candidates[0].certificate.assignments[token]})*scale${token===h?'^2':''}`])),conditions:['scale>0']};
 }

 return {sources:equations,tokens,variables:[],unsupported:[] as string[],result};
}
