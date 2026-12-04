import {coordinateDriverChoices,coordinateInputPoints} from './constraints/inputs';
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { DrawingChange, DrawingDocument, DrawingSolutionSet } from "./types";
import { selectedBranch, installSolutionSet, mirrorSolutionSet, constraintPointName } from "./constraints/document";
import { world, dot, sub, cross } from "./constraints/math";
import { locusPoint,conicParameter } from "./constraints/loci";
import { useConstraintMotion } from "./useConstraintMotion";
import { exactCoordinates } from "./exactNumber";
import { mathPreview } from "./mathPreview";
import { FormulaPreview } from "./FormulaPreview";
import { useConstraintSolver } from "./useConstraintSolver";
import { conditionFaces } from "./constraints/faces";
import { referenceChoices, referenceKey, driverChoices } from "./constraints/reference";

export const locusLabels={line:"直线",segment:"线段",circle:"圆",plane:"平面",sphere:"球面",sampled:"数值轨迹",conic:"圆锥曲线"};
export default function ConstraintSetControls({set,docRef,change,edit,mirror}:{set:DrawingSolutionSet;docRef:RefObject<DrawingDocument>;change:DrawingChange;edit?:()=>void;mirror?:()=>void}) {
  const conicBranches=set.result.branches.length>0&&set.result.branches.every(b=>b.loci.some(l=>l.kind==='conic'&&l.complete));
  const branch=selectedBranch(set),[point,setPoint]=useState(""),[error,setError]=useState("");
  const motion=useConstraintMotion(docRef,change,setError),gesture=useRef(false);
  const referenceSolver=useConstraintSolver(docRef.current.id);
  const coordinate=set.problem.mode==='coordinate',planar=coordinate||set.problem.mode==='plane';
  const references=coordinate?[branch.reference]:referenceChoices(branch),drivers=coordinate?coordinateDriverChoices(set.problem,branch):driverChoices(branch,set.problem.points),inputPoints=coordinateInputPoints(set.problem);
  const [fixedPoints,setFixedPoints]=useState<string[]>(branch.reference);
  const fixedKey=referenceKey(branch.reference);
  const documentObjects=docRef.current.objects;
  const structures=useMemo(()=>{
    const names=new Map(set.problem.planar?.document.objects.filter(o=>o.kind==='point').map(o=>[o.id,o.symbol??o.name]));
    for(const o of documentObjects)if(o.kind==='point'&&(o.constraintSet===set.id||o.construction.type==='constraint'&&o.construction.set===set.id)){
      const name=constraintPointName(set,o);if(name)names.set(o.id,name);
    }
    const groups=new Map<string,{points:string[];label:string}>();
    const add=(points:string[],label:string)=>{if(points.length&&points.every(n=>set.problem.points.includes(n)))groups.set(referenceKey(points),{points,label});};
    for(const n of set.problem.points)add([n],`点 ${n}`);
    for(const points of set.problem.segments)add(points,`线 ${points.join('–')}`);
    if(!coordinate)for(const points of conditionFaces(set.problem,branch.positions))add(points,`面 ${points.join('–')}`);
    for(const o of [...documentObjects,...(set.problem.planar?.document.objects??[])]){
      if(o.kind==='segment'||o.kind==='line'||o.kind==='vector'||o.kind==='triangle'||o.kind==='polygon'){
        const points=o.points.map(id=>names.get(id)??'');
        add(points,`${points.length===2?'线':'面'} ${o.symbol??o.name}`);
      }
    }
    return [...groups.values()];
  },[set.problem,branch.positions,coordinate,documentObjects,set.id]);
  useEffect(()=>setFixedPoints([...branch.reference]),[set.id,set.activeBranch,fixedKey]);
  const driver=set.driver&&drivers.includes(set.driver)?set.driver:branch.loci.find(l=>drivers.includes(l.point))?.point??drivers[0]??"";
  const [gestureActive,setGestureActive]=useState(false),[parameters,setParameters]=useState<{point:string;a:number;b:number}|null>(null);
  const loci=branch.loci.filter(l=>!branch.explicitReference||!branch.reference.includes(l.point));
  const locus=loci.find(l=>l.point===(point||driver))??loci.find(l=>l.point===driver)??loci[0],name=locus?.point??"";
  const p=locus?branch.positions[name]:undefined,delta=p&&locus?sub(p,locus.origin):undefined;
  let a=0,b=0;
  if(locus&&delta) {
    a=locus.kind==='conic'?conicParameter(locus,p!):["circle","sphere"].includes(locus.kind)?Math.atan2(dot(delta,locus.v),dot(delta,locus.u)):dot(delta,locus.u);
    b=locus.kind==="sphere"?Math.asin(Math.max(-1,Math.min(1,dot(delta,cross(locus.u,locus.v))/locus.radius))):dot(delta,locus.v);
  }
  if(parameters?.point===name){a=parameters.a;b=parameters.b;}
  useEffect(()=>{if(!motion.busy&&!gestureActive)setParameters(null);},[motion.busy,gestureActive,set.result,name]);
  const begin=()=>{motion.begin();gesture.current=true;setGestureActive(true);};
  const drag=(value:number,second=false)=>{
    if(!locus)return;if(!gesture.current)begin();
    const next={point:name,a:second?a:value,b:second?value:b};setParameters(next);
    const target=world(locusPoint(locus,next.a,next.b),set.placement),input=set.problem.planar?.document.objects.find(o=>o.kind==='point'&&(o.symbol??o.name)===name);
    if(input&&inputPoints.includes(name))motion.moveInputPoint(set.id,input.id,target);else motion.move(set.id,name,target);
  };
  const finish=()=>{gesture.current=false;setGestureActive(false);};
  useEffect(()=>{const stop=()=>referenceSolver.cancel();window.addEventListener("drawing-history",stop);return()=>window.removeEventListener("drawing-history",stop);},[]);
  const chooseReference=async(reference:string[],preferred:string,explicit=true,activeBranch=set.activeBranch)=>{
    finish();setParameters(null);motion.begin();setError("");
    const before=docRef.current,original=before.objects.find(o=>o.id===set.id);if(original?.kind!=="solutionSet")return;
    try {
      const result=await referenceSolver.solve({problem:original.problem,previous:original.result,budget:1500,reference:{branch:activeBranch,points:reference,explicit}});
      const current=docRef.current.objects.find(o=>o.id===original.id);
      if(current?.kind!=="solutionSet"||current.activeBranch!==original.activeBranch||JSON.stringify(current.result)!==JSON.stringify(original.result)||JSON.stringify(current.problem)!==JSON.stringify(original.problem)||JSON.stringify(current.placement)!==JSON.stringify(original.placement))return;
      const nextBranch=result.branches[activeBranch],choices=coordinate?coordinateDriverChoices(current.problem,nextBranch):driverChoices(nextBranch,current.problem.points);
      const driver=choices.includes(preferred)?preferred:choices[0];
      if(change(installSolutionSet(docRef.current,{...current,result,activeBranch,driver})))setPoint(driver??"");
    }catch(e){if((e as Error).message!=="计算已取消")setError((e as Error).message);}
  };
  return <div className="constraint-set-controls" onPointerDown={e=>e.stopPropagation()}><section className="constraint-configuration-controls" aria-label="构型">
    {set.result.branches.length>1?<label>{conicBranches?'当前分支':'当前构型'}<select disabled={referenceSolver.busy} aria-label={`切换构型 ${set.symbol??set.name}`} value={set.activeBranch} onChange={e=>{
      finish();setParameters(null);motion.begin();try{
        const activeBranch=Number(e.target.value),nextBranch=set.result.branches[activeBranch];
        if(branch.explicitReference&&(!nextBranch.explicitReference||referenceKey(nextBranch.reference)!==fixedKey)){
          void chooseReference(branch.reference,driver,true,activeBranch);return;
        }
        const choices=coordinate?coordinateDriverChoices(set.problem,nextBranch):driverChoices(nextBranch,set.problem.points),nextDriver=set.driver&&choices.includes(set.driver)?set.driver:choices[0];
        change(installSolutionSet(docRef.current,{...set,activeBranch,driver:nextDriver}));
      }catch(e){setError((e as Error).message);}
    }}>{set.result.branches.map((b,i)=><option key={i} value={i}>{conicBranches?'分支':'构型'} {i+1} · {b.dof} 个自由度{!planar&&(!b.mobility||!b.mobility.checked)?'（一阶估计）':''}</option>)}</select></label>:null}
    {!coordinate&&<button disabled={referenceSolver.busy||motion.busy} title="反转 xOy 平面内的顶点绕行方向，保持高度；再次点击恢复" onClick={()=>{finish();setParameters(null);motion.begin();if(mirror)mirror();else change(installSolutionSet(docRef.current,mirrorSolutionSet(set)));}}>切换手性</button>}
    <span className="constraint-configuration-status" title={set.result.complete?"已验证解集完整":"当前构型满足条件，尚未证明已找到全部构型"}>{branch.dof} 个自由度 · 参照下可运动 {branch.motionDof??'—'}</span>{edit&&<button onClick={edit}>编辑条件</button>}
    </section>
    <details className="constraint-custom-reference">
      <summary>固定参照 · {branch.explicitReference?branch.reference.join('、'):'自动'}</summary>
      <label>选择参照对象<select aria-label="选择参照对象" disabled={referenceSolver.busy||motion.busy} value="" onChange={e=>{
        const item=structures.find(item=>referenceKey(item.points)===e.target.value);
        if(item)void chooseReference(item.points,driver);
      }}><option value="">选择点、线或面…</option>{structures.map(item=><option key={referenceKey(item.points)} value={referenceKey(item.points)}>{item.label}</option>)}</select></label>
      <div className="constraint-reference-points">{set.problem.points.map(n=><label key={n}><input type="checkbox" checked={fixedPoints.includes(n)} disabled={referenceSolver.busy||motion.busy} onChange={e=>setFixedPoints(v=>e.target.checked?[...v,n]:v.filter(k=>k!==n))}/>{n}</label>)}</div>
      <button disabled={referenceSolver.busy||motion.busy||!fixedPoints.length||(branch.explicitReference&&referenceKey(fixedPoints)===fixedKey)} onClick={()=>void chooseReference(fixedPoints,driver)}>固定所选点</button>
      {branch.explicitReference&&<button disabled={referenceSolver.busy||motion.busy} onClick={()=>void chooseReference(coordinate?[]:set.problem.points.slice(0,1),driver,false)}>恢复自动参照</button>}
      <small>固定线的端点、面的各顶点或手动勾选的点。拖动时这些点保持原位。</small>
    </details>
    {(drivers.length>0||!!locus)&&<details className="constraint-motion-options"><summary>运动与轨迹</summary>
    {branch.mobility?.removed&&branch.dof===0?<small>极值或相切条件已锁定当前构型，没有可连续拖动的动点。</small>:null}
    {drivers.length>0&&<label>当前拖动点<select aria-label="选择条件作图动点" disabled={referenceSolver.busy||motion.busy} value={driver} onChange={e=>{
      const name=e.target.value;if(coordinate){finish();setParameters(null);motion.begin();change(installSolutionSet(docRef.current,{...set,driver:name}));return;}const reference=!branch.reference.includes(name)?branch.reference:references.find(g=>!g.includes(name));
      if(reference){if(!branch.reference.includes(name)){finish();setParameters(null);motion.begin();change(installSolutionSet(docRef.current,{...set,driver:name}));}else void chooseReference(reference,name,false);}
    }}>{drivers.map(n=><option key={n} value={n}>{n}</option>)}</select></label>}
    {inputPoints.includes(driver)&&<small>可变输入点：拖动后重新验证全部条件，原有路径保持不变。</small>}
    {branch.motionDof!==undefined&&<small>{coordinate?'体系内部可运动维数':'当前参照下可运动维数'}：{branch.motionDof}{!coordinate&&branch.dof>0&&branch.reference.length<3?'（可能含绕参照的整体旋转）':''}。</small>}



    {coordinate&&driver&&!inputPoints.includes(driver)&&!branch.loci.some(l=>l.point===driver&&l.complete)&&<button disabled={referenceSolver.busy||motion.busy} onClick={async()=>{setError('');try{const result=await referenceSolver.solve({problem:set.problem,previous:set.result,budget:7000,trace:{point:driver,branch:set.activeBranch}});change(installSolutionSet(docRef.current,{...set,result,activeBranch:Math.min(set.activeBranch,result.branches.length-1)}));}catch(e){setError((e as Error).message);}}}>计算 {driver} 的条件轨迹</button>}
    {locus&&<>
      {locus.kind==='conic'&&locus.conic&&<FormulaPreview source={mathPreview(locus.conic.equation)}/>}
      <label>查看轨迹<select disabled={referenceSolver.busy} aria-label="选择轨迹动点" value={name} onChange={e=>{finish();setParameters(null);setPoint(e.target.value);}}>{loci.map(l=><option key={l.point} value={l.point}>{l.point} · {locusLabels[l.kind]}</option>)}</select></label>
      <small>{locus.complete?"解析轨迹":"局部/候选轨迹，移动时验证全部条件"}{motion.busy?" · 计算中…":""}</small>
      {locus.kind!=="sampled"&&<>
        <label>{["circle","sphere"].includes(locus.kind)?"方位角":"参数 u"}<input type="range" aria-label="轨迹参数 u"
          min={locus.kind==='conic'?locus.conic!.min:["circle","sphere"].includes(locus.kind)?-Math.PI:locus.kind==="segment"?0:-locus.radius} max={locus.kind==='conic'?locus.conic!.max:["circle","sphere"].includes(locus.kind)?Math.PI:locus.radius} step="any" value={a}
          disabled={referenceSolver.busy} onPointerDown={begin} onPointerUp={finish} onBlur={finish} onKeyUp={finish} onChange={e=>drag(Number(e.target.value))}/></label>
        {["sphere","plane"].includes(locus.kind)&&<label>{locus.kind==="sphere"?"纬度":"参数 v"}<input type="range" aria-label="轨迹参数 v"
          min={locus.kind==="sphere"?-Math.PI/2:-locus.radius} max={locus.kind==="sphere"?Math.PI/2:locus.radius} step="any" value={b}
          disabled={referenceSolver.busy} onPointerDown={begin} onPointerUp={finish} onBlur={finish} onKeyUp={finish} onChange={e=>drag(Number(e.target.value),true)}/></label>}
      </>}
      {p&&<div>{name} {exactCoordinates(world(p,set.placement)).approximate?"≈":"="} <FormulaPreview source={mathPreview(exactCoordinates(world(p,set.placement)).source)}/></div>}
    </>}
    </details>}

    {error&&<small role="alert" className="expression-problem">{error}</small>}
  </div>;
}
