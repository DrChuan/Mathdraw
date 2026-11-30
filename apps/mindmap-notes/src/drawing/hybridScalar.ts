import {dot,sub,cross,mul} from './constraints/math';
import {evaluate,parseExpression} from './expression';
import type {HybridCondition,Vec3,DrawingDocument} from './types';
export function scalarHybridRelations(source:string){
 const parts=source.replace(/≤/g,'<=').replace(/≥/g,'>=').replace(/≠/g,'!=').split(/(<=|>=|!=|=|<|>)/);
 if(parts.length<3||parts.length%2===0)throw Error('请输入数值等式或不等式');
 return Array.from({length:(parts.length-1)/2},(_,i)=>({left:parts[i*2].trim(),op:parts[i*2+1],right:parts[i*2+2].trim()}));
}
const cache=new WeakMap<HybridCondition,ReturnType<typeof compile>>();
const coordinateName=(axis:string,name:string)=>`coordinate_${axis}_${name}`;
const compile=(row:HybridCondition)=>{
 const names=[...Object.keys(row.numbers),...Object.keys(row.points).flatMap(name=>['x','y','z'].map(axis=>coordinateName(axis,name)))];
 const prepare=(s:string)=>s.replace(/\b([xyz])\(\s*([A-Za-z][A-Za-z0-9_]*)\s*\)/g,(_,axis:string,name:string)=>coordinateName(axis,name));
 return scalarHybridRelations(row.canonical).map(r=>({...r,a:parseExpression(prepare(r.left),names),b:parseExpression(prepare(r.right),names)}));
};
export const validateScalarHybrid=(row:HybridCondition)=>{compile(row);};
export function scalarHybridResidual(row:HybridCondition,numbers:Map<string,number>,verify=false,points?:Map<string,{p:Vec3}>,frame?:DrawingDocument['coordinateFrame']){
 let parsed=cache.get(row);if(!parsed){parsed=compile(row);cache.set(row,parsed);}
 const scope=Object.fromEntries(Object.entries(row.numbers).map(([name,id])=>[name,numbers.get(id)!]));
 for(const [name,ref] of Object.entries(row.points)){const point=points?.get(ref.id);if(!point)throw Error(`点 ${name} 暂时无效`);const values=frame?[frame.x,frame.y,mul(cross(frame.x,frame.y),frame.zSign)].map(axis=>dot(sub(point.p,frame.origin),axis)):point.p;values.forEach((v,i)=>scope[coordinateName(['x','y','z'][i],name)]=v);}
 return parsed.map(r=>{
  const a=evaluate(r.a,scope),b=evaluate(r.b,scope),d=(a-b)/Math.max(1,Math.abs(a),Math.abs(b));
  if(!Number.isFinite(d))return 100;
  if(r.op==='=')return d;
  if(r.op==='!=')return verify?(d!==0?0:1):Math.max(0,1e-5-Math.abs(d));
  const directed=r.op.startsWith('>')?d:-d;
  return verify?(r.op.length===1?(directed>0?0:1):Math.min(0,directed)):Math.min(0,directed-(r.op.length===1?1e-5:0));
 });
}
