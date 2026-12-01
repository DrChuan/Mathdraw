import {useMemo,useRef,useState,useEffect} from 'react';
import DrawingWorkbench from '../../MathDraw/src/DrawingWorkbench';
import {normalizeDrawing} from '../../MathDraw/src/model';
import {resolveGeometry} from '../../MathDraw/src/geometry';
import {sceneFor} from '../../MathDraw/src/scene';
import {useCurveSampler} from '../../MathDraw/src/useCurveSampler';
import {settleConstraintMotions} from '../../MathDraw/src/constraintPending';
import type {DrawingDocument,Vec2} from '../../MathDraw/src/types';
import '../../MathDraw/src/drawing.css';
import '../../MathDraw/src/workbench.css';
import '../../MathDraw/src/constraints.css';
/** The same point/path/constraint handlers and number sliders as Mathdraw. */
export function DrawingSurface({doc,onChange}:{doc:DrawingDocument;onChange:(d:DrawingDocument,record?:boolean)=>void}){
 const canvas=useRef<HTMLDivElement>(null),svg=useRef<SVGSVGElement>(null),flush=useRef<(()=>void)|null>(null),current=useRef(doc),history=useRef<DrawingDocument[]>([]),future=useRef<DrawingDocument[]>([]);
 current.current=doc;const [size,setSize]=useState<Vec2>([800,500]),[error,setError]=useState(''),[drafts,setDrafts]=useState<Record<string,string>>({});
 const geometry=useMemo(()=>resolveGeometry(doc),[doc]);const {results,pending}=useCurveSampler([...geometry.curves.values()],false,doc.id);const scene=useMemo(()=>sceneFor(doc,results,size),[doc,results,size]);
 useEffect(()=>{if(!canvas.current)return;const observer=new ResizeObserver(([entry])=>setSize([entry.contentRect.width,entry.contentRect.height]));observer.observe(canvas.current);return()=>observer.disconnect();},[]);
 const change=(d:DrawingDocument,record=true)=>{try{const next=normalizeDrawing(d);if(record){history.current.push(current.current);future.current=[];}current.current=next;onChange(next,record);return true;}catch(e){setError(String(e));return false;}};
 return <div className="drawing-app tms-inline-board" onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
 <DrawingWorkbench embedded doc={doc} scene={scene} curves={results} size={size} ready fontsReady pending={pending} fileActions={null} canvas={canvas} svg={svg} flush={flush} change={change} historyCount={history.current.length} redoCount={future.current.length} undo={()=>{const d=history.current.pop();if(d){future.current.push(current.current);current.current=d;onChange(d);}}} redo={()=>{const d=future.current.pop();if(d){history.current.push(current.current);current.current=d;onChange(d);}}} mode={()=>{}} fit={view=>change({...current.current,view:{...current.current.view,...view}},false)} onError={setError} loadFonts={async()=>{await settleConstraintMotions(current.current.id);}} drafts={drafts} expressionPreview={[]} expressionProblem="" onDrafts={setDrafts}/>
 {error&&<div className="tms-board-error" role="alert">{error}<button onClick={()=>setError('')}>关闭</button></div>}
 </div>;
}
