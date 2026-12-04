import { ConstraintPreviewMotion } from "./ConstraintPreviewMotion";
import { ConstraintFreedom } from "./ConstraintFreedom";
import { ToolWindow } from "../../src/ToolWindow";
import {submitConstraintDrawing} from './constraintSubmission';
import {setPlanarRole,setPlanarPointInput,type PlanarRole} from './constraints/inputs';
import {screenPoint} from './interaction';
import {CoordinateObjectCatalog,CoordinateObjectDialog} from './CoordinateObjects';
import {normalizeCoordinateDraft,proposeCoordinateObjects,proposeCoordinateShape,proposeCoordinatePoints,proposeCoordinateRelations,relationNames,removeCoordinateObject,updateLegacyCurves,replaceCoordinateObject,expandCoordinateReferences,type CoordinateDraft,type CoordinateProposal} from './coordinateWorkspace';
import RecentChanges from './RecentChanges';
import InputFeedback from './InputFeedback';
import {ConfigurationMenu,SolverStatus} from './ConstraintUI';
import { createPortal } from 'react-dom';
import { useEffect,useMemo,useRef,useState,type RefObject } from 'react';
import type { DrawingChange,DrawingDocument,DrawingSolutionSet } from './types';
import type { ConstraintProblem,ConstraintResult,Condition,ConstraintCurve,PlanarContext } from './constraints/types';
import { cross } from './constraints/math';
import { pointNames,segmentsFrom,parseConditions,validateProblem,validateCondition } from './constraints/input';
import { planarContext,contextPoints,unknownFields,unknownValue,objectSymbol,addPlanarDefinition,coordinatePlane,renamePlanarSource } from './constraints/planarModel';
import { parsePlanarInput } from './constraints/planarExpressions';
import { solutionSetObject,installSolutionSet } from './constraints/document';
import { configurationFiles,decodeConfiguration,type ConstraintConfiguration } from './constraints/configuration';
import { conditionStatement } from './constraints/statement';
import { applyDefinition } from './model';
import { conicCoefficients } from './conics';
import { resolveGeometry,project,fromPlane } from './geometry';
import { sceneFor,shaftData,arrowData,labelPlainText } from './scene';
import { sampleCurve } from './curves';
import { mathPreview,symbolLatex } from './mathPreview';
import { exactNumber } from './exactNumber';
import {exactCoordinateSource} from './constraints/exactDisplay';
import { FormulaPreview } from './FormulaPreview';
import ConditionInput from './ConditionInput';
import ConstraintCurves from './ConstraintCurves';
import ConstraintSetControls from './ConstraintSetControls';
import { useLiveConstraints } from './useLiveConstraints';
import './constraints.css';
import type {RecognizedQuestion} from './recognition/types';
import {RecognitionOrigin} from './recognition/RecognitionOrigin';
import {alignRecognitionOrigin} from './recognition/model';
type Props={docRef:RefObject<DrawingDocument>;existing?:DrawingSolutionSet;change:DrawingChange;close:()=>void;highlight:(ids:string[])=>void;initial?:ConstraintConfiguration;openRecognition?:(q?:RecognizedQuestion)=>void;embedded?:boolean};
const message=(e:unknown)=>e instanceof Error?e.message:String(e);
export default function PlanarConstraintWorkbench(props:Props){
  const [fileTarget,setFileTarget]=useState<HTMLSpanElement|null>(null);
  const [mode,setMode]=useState<'coordinate'|'plane'>((props.initial?.mode??props.existing?.problem.mode)==='plane'?'plane':'coordinate');
  const [loaded,setLoaded]=useState<{configuration:ConstraintConfiguration;sequence:number}|undefined>(()=>props.initial?{configuration:props.initial,sequence:1}:undefined);
  if(props.embedded)return <PlanarWorkspace {...props} mode={mode} active fileTarget={null} loaded={loaded} load={()=>{}}/>;
  return <div className="constraint-overlay" onKeyDown={e=>{e.stopPropagation();if(e.nativeEvent.isComposing){if(['Enter','Escape'].includes(e.key))e.preventDefault();return;}if(e.key==='Escape')props.close();}}><section className="constraint-dialog planar-constraint-dialog" role={props.embedded?undefined:"dialog"} aria-modal={props.embedded?undefined:true} aria-label="平面按条件作图">
    <header><strong>平面按条件作图</strong><div className="constraint-mode-switch"><button className={mode==='coordinate'?'active':''} onClick={()=>setMode('coordinate')}>有坐标</button><button className={mode==='plane'?'active':''} onClick={()=>setMode('plane')}>无坐标</button></div><div className="constraint-file-actions">{props.openRecognition&&<button onClick={()=>props.openRecognition?.(loaded?.configuration.recognition??props.existing?.problem.recognition)}>题干识别</button>}<ConfigurationMenu><span ref={setFileTarget} className="planar-file-actions"/></ConfigurationMenu><button onClick={()=>props.close()} aria-label="关闭条件作图">×</button></div></header>
    {(['coordinate','plane'] as const).map(m=><PlanarWorkspace key={m} {...props} fileTarget={fileTarget} existing={props.existing?.problem.mode===m?props.existing:undefined} mode={m} active={mode===m} loaded={loaded?.configuration.mode===m?loaded:undefined} load={c=>{if(c.version===1||c.mode==='spatial')throw Error('这是立体条件配置，请在立体模式打开');setLoaded({configuration:c,sequence:Date.now()});setMode(c.mode as 'plane'|'coordinate');}}/>)}
  </section></div>;
}
function PlanarWorkspace({docRef,existing,change,close,highlight,mode,active,load,loaded,fileTarget,initial,embedded}:Props&{fileTarget:HTMLSpanElement|null;mode:'coordinate'|'plane';active:boolean;load:(c:ConstraintConfiguration)=>void;loaded?:{configuration:ConstraintConfiguration;sequence:number}}){
  const [recognition,setRecognition]=useState(initial?.recognition??existing?.problem.recognition);
  const [driver,setDriver]=useState(initial?.placement.driver??existing?.driver);
  const [context,setContext]=useState<PlanarContext>(()=>mode==='coordinate'?normalizeCoordinateDraft({context:{...planarContext(docRef.current,true),automaticSearch:true},points:existing?.problem.points.join(' ')??'',segments:existing?.problem.segments.map(e=>e.join(' ')).join(', ')??'',conditions:[],curves:[]}).context:existing?.problem.planar??({...planarContext({...docRef.current,objects:docRef.current.objects.filter(o=>o.kind==='point'&&o.construction.type==='origin')}),document:{...structuredClone(docRef.current),objects:[]}}));
  const [points,setPoints]=useState(mode==='coordinate'?contextPoints(context).join(' '):existing?.problem.points.join(' ')??''),[segments,setSegments]=useState(mode==='coordinate'?'':existing?.problem.segments.map(s=>s.join(' ')).join(', ')??''),[curves,setCurves]=useState<ConstraintCurve[]>(mode==='coordinate'?context.inheritedCurves??[]:existing?.problem.curves??[]),[conditions,setConditions]=useState<Condition[]>(mode==='coordinate'?context.inheritedConditions??[]:existing?.problem.conditions??[]);
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[definition,setDefinition]=useState(''),[editObject,setEditObject]=useState<string>(),[search,setSearch]=useState('');
  const [result,setResult]=useState<ConstraintResult|undefined>(existing?.result),[problem,setProblem]=useState<ConstraintProblem|undefined>(existing?.problem),[branch,setBranch]=useState(existing?.activeBranch??0),[fileBusy,setFileBusy]=useState(false);
  const [shape,setShape]=useState(false),[shapeKind,setShapeKind]=useState('triangle'),[shapeNames,setShapeNames]=useState('A B C');
  const [legacyCurveEditor,setLegacyCurveEditor]=useState<string>();
  const [objectDialog,setObjectDialog]=useState<{kind?:string;reference?:string;fromRelation?:boolean}>(),[objectProposal,setObjectProposal]=useState<CoordinateProposal>(),[objectError,setObjectError]=useState(''),[selectedObject,setSelectedObject]=useState(''),[selectedRelation,setSelectedRelation]=useState(''),[relationSeed,setRelationSeed]=useState<{source:string;revision:number}>();
  const proposalBaseline=useRef('');
  const draft:CoordinateDraft={context,points,segments,conditions,curves};
  const revision=useRef(0),baseline=useRef(JSON.stringify(docRef.current)),rootId=useRef(existing?.id??crypto.randomUUID()),previewRef=useRef(docRef.current),container=useRef<HTMLDivElement>(null);
  const [inputKey,setInputKey]=useState(0),[editing,setEditing]=useState<string>(),[rowSource,setRowSource]=useState('');
  useEffect(()=>{if(active&&!embedded)container.current?.focus();},[active,embedded]);
  useEffect(()=>{if(!loaded)return;try{const c=alignRecognitionOrigin(loaded.configuration,docRef.current);invalidate();setRecognition(c.recognition);setDriver(c.placement.driver);const baseContext=c.planar??{...context,equations:[],unknowns:[]};const normalized=mode==='coordinate'?normalizeCoordinateDraft({context:baseContext,points:c.points,segments:c.segments,curves:c.curves??[],conditions:[]}):undefined;setContext(normalized?.context??baseContext);setPoints(normalized?.points??c.points);setSegments(normalized?.segments??c.segments);setCurves(c.curves??[]);setConditions(c.conditions.flatMap(v=>parseConditions(mode==='coordinate'?expandCoordinateReferences(v.source,normalized!.context):v.source,pointNames(c.points,2000,contextPoints(normalized?.context??baseContext)),v.id,c.curves??[]).map(p=>({...p,enabled:v.enabled}))));setInputKey(v=>v+1);setNotice('已加载自包含配置；确认前请检查对象名称及条件。');}catch(e){setError(message(e));}},[loaded?.sequence]);
  const append=(sources:string[])=>{
    try{if(mode==='coordinate'){const proposed=proposeCoordinateRelations(draft,sources);if(proposed.created.length){stageProposal(proposed,true);return false;}commitDraft(proposed.draft);return true;}const names=pointNames(points),parsed=sources.map(s=>({conditions:parseConditions(s,names,undefined,curves),equations:[]}));
      const added=parsed.flatMap(p=>p.conditions),equations=parsed.flatMap(p=>p.equations);if(conditions.length+context.equations.length+added.length+equations.length>200)throw Error('最多支持 200 条条件');
      invalidate();setConditions(v=>[...v,...added]);setContext(v=>({...v,equations:[...v.equations,...equations]}));return true;
    }catch(e){setError(message(e));return false;}
  };
  const getProblem=():ConstraintProblem=>{const names=pointNames(points,mode==='coordinate'?2000:50,mode==='coordinate'?contextPoints(context):existing?.problem.points);if(mode==='coordinate'&&contextPoints(context).some(n=>!names.includes(n)))throw Error('已纳入的点不能只从点名栏移除，请修改其对象定义');const draft=editing?(mode==='coordinate'?parsePlanarInput(expandCoordinateReferences(rowSource,context),names,curves):{conditions:parseConditions(rowSource,names,editing,curves),equations:[]}):undefined;if(draft){const enabled=[...conditions,...context.equations].find(c=>c.id===editing)?.enabled??true;draft.conditions=draft.conditions.map(c=>({...c,enabled}));draft.equations=draft.equations.map(c=>({...c,enabled}));}const p:ConstraintProblem={mode,recognition,points:names,segments:segmentsFrom(segments,names),conditions:[...conditions.filter(c=>c.id!==editing&&(c.enabled||(()=>{try{validateCondition(c,names,curves);return true;}catch{return false;}})())),...(draft?.conditions??[])],curves,planar:draft?{...context,equations:[...context.equations.filter(e=>e.id!==editing),...draft.equations]}:context};validateProblem(p);return p;};
  const problemKey=JSON.stringify([points,segments,curves,conditions,context,editing,rowSource]);
  const live=useLiveConstraints({documentId:docRef.current.id,initial:existing?{result:existing.result,branch:existing.activeBranch}:undefined,active,inputKey:problemKey,build:getProblem,accept:(p,r)=>{setProblem(p);setResult(r);setBranch(0);}});
  const solver=live.solver;
  const undoInput=useRef<{points:string;segments:string;conditions:Condition[];curves:ConstraintCurve[];context:PlanarContext}|undefined>(undefined);
  const invalidate=()=>{if(live.ready)undoInput.current=structuredClone({points,segments,conditions,curves,context});revision.current++;live.invalidate();setError('');setNotice('');};
  const commitDraft=(next:CoordinateDraft)=>{undoInput.current=structuredClone(draft);invalidate();setContext(next.context);setPoints(next.points);setSegments(next.segments);setConditions(next.conditions);setCurves(next.curves);};
  const createObjects=(next:CoordinateProposal)=>{commitDraft(next.draft);setObjectDialog(undefined);setObjectProposal(undefined);setObjectError('');};
  const stageProposal=(next:CoordinateProposal,fromRelation=false)=>{proposalBaseline.current=JSON.stringify(draft);setObjectProposal(next);setObjectDialog(v=>fromRelation?{fromRelation:true}:v??{});setObjectError('');};
  const chooseObject=(id:string)=>{setSelectedObject(id);setSelectedRelation('');setSearch('');if(id)requestAnimationFrame(()=>{const el=container.current?.querySelector<HTMLElement>(`[data-planar-object="${CSS.escape(id)}"]`);el?.scrollIntoView({block:'nearest'});});};
  const chooseRelation=(id:string)=>{setSelectedRelation(id);setSelectedObject('');requestAnimationFrame(()=>container.current?.querySelector<HTMLElement>(`[data-coordinate-relation="${CSS.escape(id)}"]`)?.scrollIntoView({block:'nearest'}));};
  const calculate=(deep=false)=>live.run(deep);
  const fit=useRef<{scale:number;center:[number,number]}|undefined>(undefined),[fitRevision,setFitRevision]=useState(0);
  const preview=useMemo<{set:DrawingSolutionSet;doc:DrawingDocument;scene:ReturnType<typeof sceneFor>}|{error:string}|undefined>(()=>{
    if(!result?.branches.length||!problem)return;
    try{
      const set={...solutionSetObject(problem,result),id:rootId.current,activeBranch:branch,driver:driver&&problem.points.includes(driver)?driver:undefined,placement:(()=>{const p=coordinatePlane(problem.planar?.document??context.document);return {origin:p.origin,x:p.u,y:p.v,z:cross(p.u,p.v)};})()};
      const source=problem.planar?.document??context.document,base=mode==='coordinate'?source:{...source,objects:[]},doc=installSolutionSet(base,set),g=resolveGeometry(doc),ps=[...g.points.values()].filter(p=>p.object&&!p.object.hidden).map(p=>project(p.p,doc));
      // A finite conic must fit even when every given point lies on its upper arc.
      for(const c of g.curves.values()){if(c.hidden)continue;const q=conicCoefficients(c.equation);if(!q)continue;const [A,B,C,D,E,F]=q,det=4*A*C-B*B;if(det<=1e-12)continue;const x=(B*E-2*C*D)/det,y=(B*D-2*A*E)/det,k=-(A*x*x+B*x*y+C*y*y+D*x+E*y+F),rx=Math.sqrt(4*C*k/det),ry=Math.sqrt(4*A*k/det);if(!Number.isFinite(rx+ry))continue;const frame=c.frame??coordinatePlane(doc);for(const [u,v]of [[x-rx,y-ry],[x+rx,y+ry]])ps.push(project(fromPlane(frame,u,v),doc));}
      if(ps.length){const x=ps.map(p=>p[0]),y=ps.map(p=>p[1]),xmin=Math.min(...x),xmax=Math.max(...x),ymin=Math.min(...y),ymax=Math.max(...y);doc.view={...doc.view,center:[(xmin+xmax)/2,(ymin+ymax)/2],scale:Math.max(2,Math.min(70,380/Math.max(1,xmax-xmin),240/Math.max(1,ymax-ymin)))};}
      if(ps.length&&doc.objects.some(o=>o.kind!=='solutionSet'&&!o.hidden&&!(o.kind==='point'&&o.construction.type==='origin'))){fit.current??={scale:doc.view.scale,center:doc.view.center};doc.view={...doc.view,...fit.current};}
      const samples=[...g.curves.values()].map(c=>sampleCurve(c,c.range,100,120));return {set,doc,scene:sceneFor(doc,samples,[480,340])};
    }catch(e){return {error:message(e)};}
  },[result,problem,branch,mode,fitRevision,driver]);
  previewRef.current=preview&&'doc'in preview?preview.doc:docRef.current;
  const place=()=>{
    try{if(!live.ready)throw Error('当前条件尚未满足，不能确认旧预览');if(!preview||!('set'in preview))throw Error(preview?.error??'请先求解条件');if(JSON.stringify(docRef.current)!==baseline.current)throw Error('画布在预览期间已变化，请关闭并重新打开条件作图，避免覆盖新编辑');
      const members=new Set(problem?.planar?.document.objects.map(o=>o.id)),names=new Set(problem?.planar?.document.objects.map(objectSymbol));
      const collisions=docRef.current.objects.filter(o=>!members.has(o.id)&&o.id!==existing?.id&&o.constraintSet!==existing?.id&&names.has(objectSymbol(o)));
      if(collisions.length)throw Error(`存在同名对象：${collisions.map(objectSymbol).join('、')}。请在定义列表重命名后再确认。`);
      const next=installSolutionSet(docRef.current,preview.set);next.view={...next.view,center:preview.doc.view.center,scale:preview.doc.view.scale};submitConstraintDrawing(next,change);highlight([preview.set.id]);close();
    }catch(e){setError(message(e));}
  };
  const save=async()=>{setFileBusy(true);try{const p=getProblem();const c:ConstraintConfiguration={format:'mathdraw-conditions',version:2,mode,recognition,points,segments,curves,planar:p.planar,conditions:conditions.map(c=>({id:c.id,source:c.source,enabled:c.enabled})),placement:{planeNames:[],side:1,orientationPoint:'',keepPlacement:true,mirrored:false,driver}};const path=await configurationFiles.save(c);if(path)setNotice('条件配置已保存');}catch(e){setError(message(e));}finally{setFileBusy(false);}};
  const open=async()=>{setFileBusy(true);try{const file=await configurationFiles.open();if(file)load(decodeConfiguration(file.content));}catch(e){setError(message(e));}finally{setFileBusy(false);}};
  const angleEdges=useMemo(()=>{
    const names=new Map(context.document.objects.filter(o=>o.kind==='point').map(o=>[o.id,objectSymbol(o)]));
    const edges:[string,string][]=[];
    for(const o of context.document.objects){
      const ids='points'in o&&Array.isArray(o.points)?o.points:[];
      const pairs=['segment','vector','line'].includes(o.kind)&&ids.length===2?[[ids[0],ids[1]]]:['polygon','triangle'].includes(o.kind)?ids.map((id,i)=>[id,ids[(i+1)%ids.length]]):[];
      for(const [a,b]of pairs)if(names.has(a)&&names.has(b))edges.push([names.get(a)!,names.get(b)!]);
    }return edges;
  },[context.document]);
  const submitDefinition=()=>{try{const next=editObject?(mode==='coordinate'?replaceCoordinateObject(context,editObject,definition):{...context,document:applyDefinition(context.document,definition,editObject)}):addPlanarDefinition(context,definition);next.unknowns=next.unknowns.flatMap(u=>{const o=next.document.objects.find(o=>o.id===u.object);return o&&unknownFields(o).includes(u.field)?[{...u,initial:mode==='coordinate'?u.initial:unknownValue(next.document,o,u.field)}]:[];});const before=context.document.objects.find(o=>o.id===editObject),after=next.document.objects.find(o=>o.id===editObject),from=before&&objectSymbol(before),to=after&&objectSymbol(after),oldNames=points.split(/\s+/).filter(Boolean);
    invalidate();if(from&&to&&from!==to){const rename=(s:string)=>renamePlanarSource(s,from,to,oldNames);setConditions(v=>v.map(c=>({...c,refs:c.refs.map(r=>r.map(n=>n===from?to:n)),source:rename(c.source)})));next.equations=next.equations.map(e=>({...e,source:rename(e.source)}));setSegments(rename(segments));setCurves(v=>v.map(c=>({...c,name:c.name===from?to:c.name,points:c.points.map(n=>n===from?to:n),plane:c.plane?.map(n=>n===from?to:n)})));}
    setContext(next);const added=contextPoints(next);setPoints(v=>[...new Set([...v.split(/\s+/).filter(Boolean).map(n=>n===from?to!:n),...added])].join(' '));setDefinition('');setEditObject(undefined);}catch(e){setError(message(e));}};
  const changeRole=(id:string,field:string,role:PlanarRole)=>{try{const next=setPlanarRole(context,id,field,role,live.ready?result?.branches[branch]?.values?.[`${id}.${field}`]:undefined);invalidate();setContext(next);}catch(e){setError(message(e));}};
  const addShape=()=>{try{const n=pointNames(shapeNames);if(shapeKind==='triangle'&&n.length!==3||['rectangle','parallelogram','square'].includes(shapeKind)&&n.length!==4)throw Error('顶点数量与图形不符');const all=[...new Set([...points.split(/\s+/).filter(Boolean),...n])],source=[`${shapeKind==='polygon'||shapeKind==='triangle'?'convexPolygon':shapeKind}(${n.join(',')})`],added=source.flatMap(s=>parseConditions(s,all));invalidate();setPoints(all.join(' '));setSegments(v=>[v,...n.map((p,i)=>`${p} ${n[(i+1)%n.length]}`)].filter(Boolean).join(', '));setConditions(v=>[...v,...added]);setShape(false);}catch(e){setError(message(e));}};
  const editCondition=(id:string,source:string)=>{setEditing(id);setRowSource(source);if(mode==='coordinate')chooseRelation(id);};
  const finishEdit=()=>{if(!editing)return;try{const names=pointNames(points,mode==='coordinate'?2000:50,mode==='coordinate'?contextPoints(context):existing?.problem.points),parsed=mode==='coordinate'?parsePlanarInput(expandCoordinateReferences(rowSource,context),names,curves):{conditions:parseConditions(rowSource,names,undefined,curves),equations:[]};invalidate();let index=0;const stable=()=>index++===0?editing:`${editing}:edit:${index}`;const enabled=[...conditions,...context.equations].find(c=>c.id===editing)?.enabled??true;const nextConditions=parsed.conditions.map(c=>({...c,id:stable(),enabled})),nextEquations=parsed.equations.map(e=>({...e,id:stable(),enabled}));setConditions(v=>[...v.filter(c=>c.id!==editing),...nextConditions]);setContext(c=>({...c,equations:[...c.equations.filter(e=>e.id!==editing),...nextEquations]}));setRecognition(q=>q?{...q,revision:q.revision+1,items:q.items.map(i=>editing===i.id||editing.startsWith(i.id+':')?{...i,modified:true}:i)}:q);setEditing(undefined);}catch(e){setError(message(e));}};
  const focusNames=selectedRelation?relationNames([...conditions,...context.equations].find(c=>c.id===selectedRelation)??{id:'',source:'',enabled:true},context):[];
  const previewIds=new Set([selectedObject,...context.document.objects.filter(o=>focusNames.includes(objectSymbol(o))).map(o=>o.id)]);
  const focusMarkers=preview&&'doc'in preview?[...resolveGeometry(preview.doc).points.values()].filter(p=>previewIds.has(p.id)).map(p=>({id:p.id,screen:screenPoint(preview.doc,[480,340],p.p)})):[];
  const readyForMotion=useRef(false);readyForMotion.current=live.ready;
  const updatePreview:DrawingChange=next=>{
    if(!readyForMotion.current)return false;
    const set=next.objects.find(o=>o.id===rootId.current);if(set?.kind!=='solutionSet')return false;
    live.remember(set.result,set.activeBranch);setResult(set.result);setBranch(set.activeBranch);setDriver(set.driver);return true;
  };
  const visual=<><ConstraintFreedom branch={result?.branches[branch]} status={live.status} coordinate={mode==='coordinate'}/><div className="constraint-visual"><div className="constraint-view-controls"><span>图形预览</span><button onClick={()=>{fit.current=undefined;setFitRevision(v=>v+1);}}>全图</button></div>{preview&&'scene'in preview?<svg viewBox="0 0 480 340" aria-label="平面条件图形预览">{preview.scene.paths.map((p,i)=><g key={i}><path d={shaftData(p)} fill="none" stroke={p.color??'#24314a'} strokeWidth={previewIds.has(p.owner)?p.width+2:p.width} strokeOpacity={previewIds.has(p.owner)?0.75:1} strokeDasharray={p.dashed?'5 4':undefined}/>{p.arrow&&<path d={arrowData(p.points,p.width)} fill={p.color??'#24314a'}/>}</g>)}{preview.scene.dots.map(p=><circle key={p.id} cx={p.p[0]} cy={p.p[1]} r={previewIds.has(p.id)?p.radius+2:p.radius} fill={previewIds.has(p.id)?'#2d8267':'#24314a'}/>)}{preview.scene.texts.map((t,i)=><text key={i} x={t.p[0]} y={t.p[1]} fontSize={t.fontSize} fontFamily="Times New Roman" fontStyle={t.italic?'italic':'normal'}>{labelPlainText(t.text)}</text>)}<g pointerEvents="none">{focusMarkers.map(p=><circle key={p.id} cx={p.screen[0]} cy={p.screen[1]} r={5} fill="#5aab8022" stroke="#2d8267" strokeWidth={1.5}/>)}</g><ConstraintPreviewMotion dots={preview.scene.dots} docRef={previewRef} enabled={!embedded&&live.ready} change={updatePreview} onError={setError}/></svg>:<p>{preview?.error??'添加对象后，将自动生成预览'}</p>}</div><SolverStatus status={live.status} message={live.message} stale={!!preview&&!live.ready} badge={result?(result.precision==='algebraic'?(result.exactAnalysis?.certified||result.branches[branch]?.exactCertificate&&!result.exactAnalysis?'精确代数解':'代数表示（已校验）'):result.precision==='construction'?'解析构造':'近似求解'):undefined} search={embedded?undefined:()=>void calculate(true)}/></>;
  if(embedded)return <div className="constraint-readonly-preview" aria-label="识别图形预览">{visual}</div>;
  return <div hidden={!active} data-workspace-mode={mode} className="planar-constraint-workspace" ref={container} tabIndex={-1}>
    {active&&fileTarget&&createPortal(<><button disabled={solver.busy||fileBusy} onClick={()=>void open()}>加载配置</button><button disabled={solver.busy||fileBusy} onClick={()=>void save()}>保存配置</button></>,fileTarget)}
    {notice&&<div role="status" className="constraint-file-notice">{notice}</div>}
    <div className="constraint-content live-workspace">
    <div className="constraint-editor">
      <RecentChanges before={undoInput.current} current={{points,segments,conditions,curves,context}} status={live.status} edit={editCondition} toggle={(id,enabled)=>{invalidate();setConditions(v=>v.map(c=>c.id===id?{...c,enabled}:c));setContext(v=>({...v,equations:v.equations.map(c=>c.id===id?{...c,enabled}:c)}));}} locate={id=>{const el=container.current?.querySelector<HTMLElement>(id==='points'?'[aria-label="声明平面点名"]':id==='segments'?'[aria-label="声明平面线段"]':`[data-planar-object="${CSS.escape(id??'')}"]`);if(el){for(let p=el.parentElement;p;p=p.parentElement)if(p instanceof HTMLDetailsElement)p.open=true;el.scrollIntoView({block:'nearest'});el.focus();}}}/>
      {mode==='coordinate'&&<section className="coordinate-object-section" aria-label="坐标对象">
       <CoordinateObjectCatalog legacyCurve={setLegacyCurveEditor} add={()=>{setObjectDialog({});setObjectError('');setObjectProposal(undefined);}} draft={draft} solution={preview&&'doc'in preview?preview.doc:undefined} ready={live.ready} selected={selectedObject} search={search} setSearch={setSearch} select={chooseObject}
        edit={(id,source)=>{setDefinition(source);setEditObject(id);chooseObject(id);}} remove={id=>{try{commitDraft(removeCoordinateObject(draft,id));setSelectedObject('');}catch(e){setError(message(e));chooseObject(id);}}}
        relation={row=>editCondition(row.id,row.source)} limit={source=>{setRelationSeed({source,revision:Date.now()});container.current?.querySelector('.coordinate-relation-section')?.scrollIntoView({block:'nearest'});}}
        role={changeRole} pointInput={id=>{try{commitDraft({...draft,context:setPlanarPointInput(context,id)});}catch(e){setError(message(e));}}} range={(id,bound,value)=>{if(value!==undefined&&!Number.isFinite(value))return;invalidate();setContext(c=>({...c,unknowns:c.unknowns.map(u=>u.id===id?{...u,[bound]:value??(bound==='initial'?u.initial:undefined)}:u)}));}} feature={(kind,reference)=>{setObjectDialog({kind,reference});setObjectError('');setObjectProposal(undefined);}}/>
       {editObject&&<form className="coordinate-definition-editor" onSubmit={e=>{e.preventDefault();submitDefinition();}} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setEditObject(undefined);setDefinition('');}}}><label>编辑原定义<input autoFocus aria-label="添加或修改条件对象定义" value={definition} onChange={e=>setDefinition(e.target.value)}/></label><FormulaPreview source={mathPreview(definition)}/><button>保存定义</button><button type="button" onClick={()=>{setEditObject(undefined);setDefinition('');}}>取消</button></form>}
      </section>}
      {mode==='plane'&&<>
      <section className="planar-declarations"><div className="constraint-section-heading"><strong>点与线段</strong><button onClick={()=>setShape(true)}>＋ 声明平面图形</button></div><div className="constraint-declarations"><label>点名<input aria-label="声明平面点名" value={points} onChange={e=>{invalidate();setPoints(e.target.value);}} placeholder="A B C D"/></label><label>线段<input aria-label="声明平面线段" value={segments} onChange={e=>{invalidate();setSegments(e.target.value);}} placeholder="AB, BC, CA"/></label></div></section>
      {mode==='plane'&&<ConstraintCurves planar points={points} curves={curves} conditions={conditions} change={c=>{invalidate();setCurves(c);}} onError={setError}/>}
      </>}
      <section className={mode==='coordinate'?'coordinate-relation-section':''} aria-label={mode==='coordinate'?'对象关系':undefined}>
      <ConditionInput key={inputKey} mode={mode} points={points} segments={segments} angleEdges={mode==='coordinate'?angleEdges:undefined} curves={curves} conditions={conditions} document={mode==='coordinate'?context.document:undefined} seed={relationSeed} trial={{documentId:docRef.current.id,revision:problemKey,branch:result?.branches[branch],build:sources=>{
        const p=getProblem();
        if(mode==='coordinate'){
          const next=proposeCoordinateRelations(draft,sources).draft,names=pointNames(next.points,2000,contextPoints(next.context));
          return {...p,points:names,segments:segmentsFrom(next.segments,names),conditions:next.conditions,planar:next.context,curves:next.curves};
        }
        return {...p,conditions:[...p.conditions,...sources.flatMap(s=>parseConditions(s,p.points,undefined,p.curves))]};
      }}} append={append} onError={setError}/>
      <section><div className="constraint-section-heading"><strong>{mode==='coordinate'?'关系':'条件'} · {conditions.length+context.equations.length}</strong></div><div className="constraint-condition-flow">
        {conditions.map(c=><div className={`constraint-condition-chip ${undoInput.current&&!undoInput.current.conditions.some(o=>o.id===c.id&&o.source===c.source&&o.enabled===c.enabled)?"changed":""}`} data-coordinate-relation={c.id} data-selected={selectedRelation===c.id} key={c.id}><RecognitionOrigin question={recognition} id={c.id}/><input aria-label={`启用 ${c.source}`} type="checkbox" checked={c.enabled} onChange={e=>{invalidate();setConditions(v=>v.map(x=>x.id===c.id?{...x,enabled:e.target.checked}:x));}}/><button onClick={()=>editCondition(c.id,c.source)}>{conditionStatement(c,curves).map((p,i)=>'math'in p?<FormulaPreview key={i} source={p.math}/>:<span key={i}>{p.text}</span>)}</button><button className="constraint-delete" aria-label={`删除 ${c.source}`} onClick={()=>{invalidate();setConditions(v=>v.filter(x=>x.id!==c.id));}}>×</button></div>)}
        {context.equations.map(q=><div className={`constraint-condition-chip ${undoInput.current&&!undoInput.current.context.equations.some(o=>o.id===q.id&&o.source===q.source&&o.enabled===q.enabled)?"changed":""}`} data-coordinate-relation={q.id} data-selected={selectedRelation===q.id} key={q.id}><RecognitionOrigin question={recognition} id={q.id}/><input aria-label={`启用 ${q.source}`} type="checkbox" checked={q.enabled} onChange={e=>{invalidate();setContext(c=>({...c,equations:c.equations.map(x=>x.id===q.id?{...x,enabled:e.target.checked}:x)}));}}/><button onClick={()=>editCondition(q.id,q.source)}><FormulaPreview source={mathPreview(q.source)}/></button><button className="constraint-delete" aria-label={`删除 ${q.source}`} onClick={()=>{invalidate();setContext(c=>({...c,equations:c.equations.filter(x=>x.id!==q.id)}));}}>×</button></div>)}
      </div>{editing&&<form className="planar-definition" onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();setEditing(undefined);setError('');}}} onSubmit={e=>{e.preventDefault();finishEdit();}}><input aria-label="编辑平面条件" value={rowSource} onChange={e=>setRowSource(e.target.value)}/><button>确定</button><button type="button" onClick={()=>setEditing(undefined)}>取消</button>{live.status==='invalid'&&<small role="alert" className="constraint-field-error">{live.message}</small>}</form>}</section>
            <details className="planar-search"><summary>近似搜索范围（解析求解无需设置）</summary><small>此处只限定数值搜索，不作为几何条件。题目录入默认自动扩展搜索；手填上下界可缩小搜索范围。限制位置请添加坐标不等式。</small>
        {mode==='plane'?<label>搜索尺寸：已知长度尺度的倍数<input type="number" value={context.searchScale??20} min={1} max={1000000} onChange={e=>{invalidate();setContext(c=>({...c,searchScale:Number(e.target.value)}));}}/></label>:points.split(/\s+/).filter(n=>n&&!contextPoints(context).includes(n)).map(n=><div key={n} className="planar-search-row"><strong>{n}</strong>{(['xMin','xMax','yMin','yMax']as const).map((field,i)=><label key={field}>{['x 下界','x 上界','y 下界','y 上界'][i]}<input type="number" value={context.searchBounds?.[n]?.[field]??''} onChange={e=>{invalidate();setContext(c=>({...c,searchBounds:{...c.searchBounds,[n]:{...c.searchBounds?.[n],[field]:e.target.value===''?undefined:Number(e.target.value)}}}));}}/></label>)}</div>)}
      </details>
      </section>
    </div><div className="constraint-live-preview">{visual}
          {result&&<section className="constraint-live-options"><aside className="constraint-result-controls"><fieldset disabled={!live.ready}>
      {preview&&'set'in preview&&<ConstraintSetControls set={preview.set} docRef={previewRef} change={updatePreview}/>}
      <details><summary>计算结果</summary>
      {result?.branches[branch]?.values&&Object.entries(result.branches[branch].values!).filter(([id])=>!id.startsWith('point.')).map(([id,v])=>{const u=problem?.planar?.unknowns.find(u=>u.id===id),o=(problem?.planar?.document??context.document).objects.find(o=>o.id===u?.object),exact=result.branches[branch].exactValues?.[id],source=exactCoordinateSource(result.branches[branch],id,problem);return <div key={id}><small>{o&&objectSymbol(o)} {u?.field}</small><FormulaPreview source={source?mathPreview(source):String(Number(v.toPrecision(10)))}/>{exact&&!exact.expression&&<small>代数实根 · {exact.polynomial.join(', ')}；隔离区间 [{exact.interval.join(', ')}]</small>}</div>;})}
      {mode==='coordinate'&&result?.branches[branch]&&<details><summary>点坐标</summary>{Object.entries(result.branches[branch].positions).map(([name,p])=>{const o=(problem?.planar?.document??context.document).objects.find(o=>o.kind==='point'&&objectSymbol(o)===name),b=result.branches[branch],parts=[0,1].map(axis=>exactCoordinateSource(b,o?`${o.id}.${axis?'y':'x'}`:`point.${name}.${axis}`,problem)??exactNumber(p[axis]).source);return <FormulaPreview key={name} source={`${symbolLatex(name)}=(${parts.map(mathPreview).join(',')})`}/>;})}</details>}
      </details><details className="constraint-solver-details"><summary>求解详情</summary><button disabled={solver.busy||fileBusy} onClick={()=>void calculate(true)}>深入搜索</button>{result?.approximationReason&&<p>{result.approximationReason}</p>}
      {result?.exactAnalysis?.family&&<p>保留连续解族及有效域；当前显示其中的可行构型。</p>}
      {result?.modelSummary&&<details><summary>计算模型</summary><p>独立未知量：{result.modelSummary.independent.join('、')||'无'}</p><p>按定义消去的从动点：{result.modelSummary.eliminated.join('、')||'无'}</p>{result.modelSummary.equations.map((s,i)=><FormulaPreview key={`eq${i}`} source={mathPreview(s)}/>)}{result.modelSummary.domains.length>0&&<p>有效域：</p>}{result.modelSummary.domains.map((s,i)=><FormulaPreview key={`domain${i}`} source={mathPreview(s)}/>)}{result.modelSummary.unresolved.map((s,i)=><p key={`unresolved${i}`}>{s}</p>)}</details>}
      {result?.branches[branch]?.exactCertificate&&<details><summary>代数根定义</summary>{Object.values(result.branches[branch].exactCertificate!.roots).map((root,i)=><div key={i}><FormulaPreview source={`t_${i+1}: ${root.polynomial.map((c,k)=>`(${c})${k?`*t^${k}`:''}`).join('+')}=0`}/><small>隔离区间 [{(root.rationalInterval??root.interval).join(', ')}]</small></div>)}</details>}
      {result?.diagnostics.map((s,i)=><p key={i}>{s}</p>)}
    </details></fieldset></aside></section>}</div>
    </div>
    {(error||solver.error)&&<div role="alert" className="constraint-error"><InputFeedback source={editing?rowSource:definition} message={error||solver.error}/></div>}
    <footer><button disabled={!undoInput.current} onClick={()=>{const v=undoInput.current;if(!v)return;live.invalidate();setPoints(v.points);setSegments(v.segments);setConditions(v.conditions);setCurves(v.curves);setContext(v.context);setEditing(undefined);setError('');undoInput.current=undefined;}}>撤销本次变更</button><span>{live.ready&&result?.branches[branch]?`${result.branches[branch].dof} 个${mode==='plane'?'构型':''}自由度`:live.status==='pending'?'更新中…':'待处理'}</span><button disabled={!live.ready||!preview||!('set'in preview)||fileBusy||!!editing} className="primary" onClick={place}>{existing?'更新图形':'放入绘图区'}</button></footer>
    {mode==='coordinate'&&legacyCurveEditor&&<div className="coordinate-legacy-curve-editor"><ConstraintCurves key={legacyCurveEditor} planar editCurve={curves.find(c=>c.id===legacyCurveEditor)} points={points} curves={curves} conditions={conditions} change={next=>commitDraft(updateLegacyCurves(draft,next))} onError={setError} onClose={()=>setLegacyCurveEditor(undefined)}/></div>}
    {mode==='coordinate'&&objectDialog&&<CoordinateObjectDialog document={context.document} initialKind={objectDialog.kind} initialReference={objectDialog.reference} error={objectError} proposal={objectProposal} close={()=>{setObjectDialog(undefined);setObjectProposal(undefined);setObjectError('');}}
      proposeObject={source=>{try{createObjects(proposeCoordinateObjects(draft,source));return true;}catch(e){setObjectError(message(e));return false;}}}
      proposeShape={(kind,source)=>{try{createObjects(proposeCoordinateShape(draft,kind,source));}catch(e){setObjectError(message(e));}}}
      proposePoints={source=>{try{createObjects(proposeCoordinatePoints(draft,source));}catch(e){setObjectError(message(e));}}}
      back={()=>{setObjectProposal(undefined);setObjectError('');if(objectDialog.fromRelation)setObjectDialog(undefined);}} confirm={()=>{if(!objectProposal)return;if(proposalBaseline.current!==JSON.stringify(draft)){setObjectError('对象或关系已变化，请返回重新核对。');return;}commitDraft(objectProposal.draft);if(objectDialog.fromRelation)setRelationSeed({source:'',revision:Date.now()});setObjectDialog(undefined);setObjectProposal(undefined);}}/>}
    {shape&&<ToolWindow title="声明平面图形" onClose={()=>setShape(false)}><div className="constraint-shape-overlay" onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'&&!e.nativeEvent.isComposing)setShape(false);}}><section role="dialog" aria-label="声明平面图形" className="constraint-shape-modal"><header><strong>声明平面图形</strong><button onClick={()=>setShape(false)}>×</button></header><div className="constraint-curve-form"><label>图形<select value={shapeKind} onChange={e=>{setShapeKind(e.target.value);setShapeNames(e.target.value==='triangle'?'A B C':'A B C D');}}>{[['triangle','三角形'],['polygon','凸多边形'],['rectangle','矩形'],['parallelogram','平行四边形'],['square','正方形'],['regularPolygon','正多边形']].map(([v,n])=><option value={v} key={v}>{n}</option>)}</select></label><label>顶点（依次）<input value={shapeNames} onChange={e=>setShapeNames(e.target.value)}/></label><button onClick={addShape}>加入</button></div></section></div></ToolWindow>}
  </div>;
}
