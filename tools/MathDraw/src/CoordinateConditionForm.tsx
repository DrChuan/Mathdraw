import {ConditionDraftFreedom,type ConditionTrial} from "./ConditionDraftFreedom";
import type {ConstraintCurve} from './constraints/types';
import type {DrawingDocument} from './types';
import {splitArguments} from './model';
import {tangencySources} from './constraints/circleCreation';
import {conditionFormReferences} from './constraints/formReferences';
import {useId} from 'react';
import {useState} from 'react';

export default function CoordinateConditionForm({append,document,curves=[],trial}:{curves?:ConstraintCurve[];append:(s:string[])=>boolean;document?:DrawingDocument;trial?:ConditionTrial}){
  const refs=useId(),names=[...new Set([...(document?.objects.map(o=>o.symbol??o.name)??[]),...curves.map(c=>c.name)])];
  const [kind,setKind]=useState('equation'),[fields,setFields]=useState<string[]>(['','']),[value,setValue]=useState('1');
  const tangentLines=[...new Set([...(document?.objects.filter(o=>o.kind==='line'&&!o.ray).map(o=>o.symbol??o.name)??[]),...conditionFormReferences(document,curves).choices.filter(c=>c.label==='直线').map(c=>c.name)])];
 const definitions:Record<string,{name:string;labels:string[]}>= {equation:{name:'坐标 / 参数等式与范围',labels:['表达式']},slope:{name:'直线斜率',labels:['直线（名称或两点）']},onCurve:{name:'点在曲线或直线上',labels:['点','曲线或直线']},intersection:{name:'两图形交点',labels:['交点','第一图形','第二图形']},tangent:{name:'直线与曲线相切',labels:['直线（逗号分隔可多选）','曲线']},center:{name:'曲线中心',labels:['中心点','曲线']},focus:{name:'焦点',labels:['焦点','曲线','焦点序号（1 / 2）']},directrix:{name:'准线',labels:['直线','曲线','序号（1 / 2）']},a:{name:'半实轴 / 长半轴',labels:['曲线']},b:{name:'半虚轴 / 短半轴',labels:['曲线']},eccentricity:{name:'离心率',labels:['曲线']},focalDistance:{name:'焦距（两焦点距离）',labels:['曲线']},radius:{name:'圆半径',labels:['圆']},p:{name:'抛物线参数 p',labels:['曲线']}};
  const source=()=>kind==='equation'?fields[0]:['a','b','eccentricity','focalDistance','radius','p','slope'].includes(kind)?`${kind==='slope'?'k':kind}(${fields[0]})=${value}`:`${kind}(${definitions[kind].labels.map((_,i)=>fields[i]??'').join(',')})`;
  const ready=definitions[kind].labels.every((_,i)=>fields[i]?.trim());
  const sources=()=>kind==='tangent'?tangencySources(fields[0]??'',fields[1]??''):[source()];
  let draft:string[]=[];
  if(trial&&ready)try{draft=sources();}catch{/* Incomplete form. */}
  return <section className="planar-coordinate-conditions"><datalist id={refs}>{names.map(n=><option key={n} value={n}/>)}</datalist><form className="constraint-full-form" onSubmit={e=>{e.preventDefault();append(sources());}}><label>条件类型<select value={kind} onChange={e=>{setKind(e.target.value);setFields(['focus','directrix'].includes(e.target.value)?['','','1']:[]);}}>{Object.entries(definitions).map(([k,v])=><option key={k} value={k}>{v.name}</option>)}</select></label>{definitions[kind].labels.map((label,i)=><label key={i}>{label}<input aria-label={label} list={refs} value={fields[i]??''} onChange={e=>setFields(v=>{const q=[...v];q[i]=e.target.value;return q;})} placeholder={kind==='equation'?'x(A)=2；a>0':undefined}/></label>)}{['a','b','eccentricity','focalDistance','radius','p','slope'].includes(kind)&&<label>数值<input value={value} onChange={e=>setValue(e.target.value)}/></label>}{kind==='tangent'&&tangentLines.length>0&&<fieldset className="coordinate-tangent-choices"><legend>相切直线</legend>{tangentLines.map(n=><label key={n}><input type="checkbox" checked={splitArguments((fields[0]??'').replace(/，/g,',')).map(s=>s.trim()).includes(n)} onChange={e=>setFields(v=>{const list=splitArguments((v[0]??'').replace(/，/g,',')).map(s=>s.trim()).filter(Boolean);return [e.target.checked?[...new Set([...list,n])].join(','):list.filter(s=>s!==n).join(','),v[1]??''];})}/>{n}</label>)}</fieldset>}<button disabled={definitions[kind].labels.some((_,i)=>!fields[i]?.trim())||['a','b','eccentricity','focalDistance','radius','p','slope'].includes(kind)&&!value.trim()}>加入关系</button></form>{trial&&<ConditionDraftFreedom trial={trial} sources={draft}/>}</section>;
}
