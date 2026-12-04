import { useEffect, useRef, type PointerEvent, type RefObject } from "react";
import { constraintBinding, constraintPoint } from "./constraints/document";
import { project, unprojectForConstraint } from "./geometry";
import type { DrawingChange, DrawingDocument, Vec2, Vec3 } from "./types";
import type { SceneDot } from "./scene";
import { useConstraintMotion } from "./useConstraintMotion";

export function ConstraintPreviewMotion({dots,docRef,enabled,change,onError}:{
  dots:SceneDot[];docRef:RefObject<DrawingDocument>;enabled:boolean;change:DrawingChange;onError:(text:string)=>void;
}) {
  const motion=useConstraintMotion(docRef,change,onError);
  const drag=useRef<{id:number;set:string;point:string;start:Vec2;world:Vec3;doc:DrawingDocument;planar:boolean;placement?:{x:Vec3;y:Vec3}}|null>(null);
  useEffect(()=>{if(!enabled&&drag.current){drag.current=null;motion.begin();}},[enabled]);
  const local=(e:PointerEvent<SVGCircleElement>):Vec2=>{
    const matrix=e.currentTarget.ownerSVGElement?.getScreenCTM();
    if(!matrix)return [0,0];
    const {x,y}=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
    return [x,y];
  };
  const move=(e:PointerEvent<SVGCircleElement>)=>{
    const d=drag.current;
    if(!enabled||!d||d.id!==e.pointerId)return;
    e.stopPropagation();
    const [x,y]=local(e),p=project(d.world,d.doc);
    if(Math.hypot(x-d.start[0],y-d.start[1])<2)return;
    const target:Vec2=[p[0]+(x-d.start[0])/d.doc.view.scale,p[1]+(y-d.start[1])/d.doc.view.scale];
    try{motion.move(d.set,d.point,unprojectForConstraint(target,d.world,d.doc,d.planar?d.placement:undefined));}
    catch(error){onError((error as Error).message);}
  };
  if(!enabled)return null;
  return <g aria-label="可拖动的预览点">{dots.map(dot=>{
    const obj=docRef.current.objects.find(o=>o.id===dot.id);
    const binding=obj?.kind==='point'?constraintBinding(docRef.current,obj):undefined;
    if(binding?.reference&&!binding.movable)return <circle key={dot.id} cx={dot.p[0]} cy={dot.p[1]} r={dot.radius+2.5}
      fill="none" stroke="#638575" pointerEvents="none"><title>{binding.point}（固定参照）</title></circle>;
    if(!binding?.movable||binding.input)return null;
    return <circle key={dot.id} cx={dot.p[0]} cy={dot.p[1]} r={Math.max(8,dot.radius+4)}
      fill="transparent" className="constraint-preview-point" aria-label={`拖动 ${binding.point}`}
      onPointerDown={e=>{
        if(e.button!==0||e.altKey)return;
        e.stopPropagation();e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
        motion.begin();
        const doc=docRef.current,world=constraintPoint(binding.set,binding.point);
        drag.current={id:e.pointerId,set:binding.set.id,point:binding.point,start:local(e),world,doc,planar:binding.set.problem.mode==='plane'||binding.set.problem.mode==='coordinate',placement:binding.set.placement};
      }}
      onPointerMove={move}
      onPointerUp={e=>{if(drag.current?.id===e.pointerId){move(e);drag.current=null;}}}
      onPointerCancel={()=>{drag.current=null;}}
      onLostPointerCapture={()=>{drag.current=null;}}/>;
  })}</g>;
}
