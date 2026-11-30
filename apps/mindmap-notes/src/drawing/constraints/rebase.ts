import type { DrawingDocument, GeometryObject, Vec3 } from "../types";
import { identityPose, type Pose } from "./types";
import { add, sub, dot, cross, mul, norm, local, unit } from "./math";
import { normalizeDrawing, definition } from "../model";
import { coordinateAxis, resolveGeometry } from "../geometry";

/** Re-express every stored world quantity, preserving construction dependencies. */
export function applyCoordinateFrame(input:DrawingDocument,referenceIds?:string[]):DrawingDocument {
  const frame=input.coordinateFrame;if(!frame)throw new Error("请先使用空间坐标系工具建立所需坐标系");
  const pose={...frame,z:mul(cross(frame.x,frame.y),frame.zSign)};
  return transformDrawing(input,pose,frame.zSign<0,false,referenceIds);
}

function transformDrawing(input:DrawingDocument,pose:Pose,reversesOrientation:boolean,keepView:boolean,referenceIds?:string[]):DrawingDocument {
  const basis=[pose.x,pose.y,pose.z];
  const point=(p:Vec3)=>local(p,pose),direction=(v:Vec3):Vec3=>basis.map(axis=>dot(v,axis)) as Vec3;
  const doc=structuredClone(input);doc.schemaVersion=3;
  doc.planes=doc.planes.map(p=>({...p,origin:point(p.origin),u:direction(p.u),v:direction(p.v)}));
  if(!keepView){
    const camera=doc.view.camera??identityPose();
    doc.view.camera={origin:point(camera.origin),x:direction(camera.x),y:direction(camera.y),z:direction(camera.z)};
    doc.coordinateFrame=undefined;
  }
  if(referenceIds)doc.coordinateReferences=undefined;
  else if(doc.coordinateReferences)doc.coordinateReferences=doc.coordinateReferences.map(ref=>{
    const object=input.objects.find(o=>o.id===ref.id);
    return keepView&&object?.kind==='point'&&object.construction.type==='origin'?ref:{...ref,position:point(ref.position)};
  });
  const vectorExpression=(values:string[],offset:boolean)=>basis.map(axis=>axis.flatMap((v,i)=>
    Math.abs(v)<1e-14?[]:[`(${v})*((${values[i]??"0"})${offset&&pose.origin[i]!==0?`-(${pose.origin[i]})`:""})`]).join("+")||"0");
  doc.objects=doc.objects.map(original=>{
    const o=structuredClone(original);
    if (o.kind==="label" || o.kind==="solid" || o.kind==="point"&&o.construction.type==="free") delete o.literalSource;
    if(!keepView&&o.kind==="point"&&o.construction.type==="origin"&&doc.coordinateOriginId&&doc.coordinateOriginId!==o.id) {
      o.construction={type:"free",position:[0,0,0]};o.hidden=true;o.auxiliary=true;o.showName=false;
    }
    if(o.kind==="point"&&o.construction.type==="free")o.construction.position=point(o.construction.position);
    if(o.hybridFrame){
      o.hybridFrame.axes=o.hybridFrame.axes.map(direction);
      if(reversesOrientation&&o.hybridFrame.values.length===4)o.hybridFrame.values[3]*=-1;
      if(o.hybridFrame.origin||norm(pose.origin)>1e-12)o.hybridFrame.origin=point(o.hybridFrame.origin??[0,0,0]);
    }
    if(o.kind==="point"&&o.construction.type==="planeOffset"&&reversesOrientation)o.construction.offset[2]*=-1;
    if(o.kind==="point"&&o.construction.type==="rotation"&&reversesOrientation)
      o.construction.orientation=o.construction.orientation===-1?1:-1;
    if(o.kind==="label")o.position=o.measurement?direction(o.position):point(o.position);
    if(o.kind==="solid") {
      o.origin=point(o.origin);o.basis=(o.basis??[[1,0,0],[0,1,0],[0,0,1]]).map(direction) as [Vec3,Vec3,Vec3];
      if(o.construction?.type==="extrusion")o.construction.direction=direction(o.construction.direction);
    }
    if(o.kind==="solutionSet")o.placement={origin:point(o.placement.origin),x:direction(o.placement.x),y:direction(o.placement.y),z:direction(o.placement.z)};
    if(o.parameters) {
      const fields=o.parameters.fields,old=original.parameters!.fields;
      for(const [path,source] of Object.entries(old))if(typeof source!=="string"&&!source.planeId&&path!=="construction.seed") {
        const offset=!(source.direction||path==="construction.direction"||path==="position"&&o.kind==="label"&&o.measurement);
        fields[path]={...source,coordinates:vectorExpression(source.coordinates,offset)};
      }
      // Solid origins historically used separate scalar parameter fields.
      if(o.kind==="solid"&&original.kind==="solid"&&[0,1,2].some(i=>typeof old[`origin.${i}`]==="string")) {
        const sources=[0,1,2].map(i=>typeof old[`origin.${i}`]==="string"?old[`origin.${i}`] as string:String(original.origin[i]));
        vectorExpression(sources,true).forEach((source,i)=>fields[`origin.${i}`]=source);
      }
      const raw={...o,parameters:undefined} as GeometryObject;
      if(o.kind==="point"&&o.construction.type==="free") {
        const coords=fields["construction.position"];
        o.parameters.source=typeof coords!=="string"&&coords?`(${coords.coordinates.join(", ")})`:definition(doc,raw).split(" = ").slice(1).join(" = ");
      } else if(o.kind==="label"&&!o.measurement) {
        const coords=fields.position;
        o.parameters.source=`Text(${JSON.stringify(o.text)}, (${typeof coords!=="string"&&coords?coords.coordinates.join(", "):o.position.join(", ")}))`;
      } else if(o.kind==="solid"&&!o.construction) {
        const number=(field:string,value:number)=>typeof fields[field]==="string"?fields[field] as string:String(value);
        const command={cube:"Cube",cuboid:"Cuboid",prism:"RegularPrism",pyramid:"RegularPyramid",frustum:"Frustum",cylinder:"Cylinder",cone:"Cone",coneFrustum:"ConeFrustum",sphere:"Sphere"}[o.shape];
        o.parameters.source=`${command}(${[
          ...(["width","depth","height","radius","topRadius","sides"] as const).map(field=>number(field,o[field])),
          ...o.origin.map((v,i)=>number(`origin.${i}`,v)),...o.rotation.map((v,i)=>number(`rotation.${i}`,v)),
        ].join(", ")})`;
      } else if(o.kind==="solid"&&o.construction?.type==="extrusion") {
        const c=o.construction,base=doc.objects.find(p=>p.id===c.base)?.symbol??c.base,vector=fields["construction.direction"];
        o.parameters.source=`Prism(${base}, ${c.vector?doc.objects.find(p=>p.id===c.vector)?.symbol??c.vector:`(${typeof vector!=="string"&&vector?vector.coordinates.join(", "):c.direction.join(", ")})`})`;
      }
      // Other definitions retain local dimensions/angles; the additional body
      // basis records the change of world coordinates without freezing sliders.
    }
    return o;
  });
  // In a plane view, the transformed workplane already preserves the picture.
  // Camera coordinates preserve an arbitrary spatial view and its rotation.
  const next=normalizeDrawing(doc);
  if(referenceIds){
    const points=resolveGeometry(next).points;
    next.coordinateReferences=[...new Set(referenceIds)].map(id=>{
      const resolved=points.get(id);
      if(!resolved)throw Error("无法确定坐标系参照点的位置");
      return {id,position:resolved.p};
    });
  }
  return next;
}

export function frameRoundTripError(p:Vec3,input:DrawingDocument) {
  const f=input.coordinateFrame;if(!f)return 0;
  const q=local(p,{...f,z:mul(cross(f.x,f.y),f.zSign)});
  return norm(sub(p,add(f.origin,add(mul(f.x,q[0]),add(mul(f.y,q[1]),mul(cross(f.x,f.y),q[2]*f.zSign))))));
}

/** Use the visible axes when enabled, or the view's up direction and base otherwise. */
export function reflectDrawing(input:DrawingDocument,axis:"y"|"z"):DrawingDocument {
  const view=input.view.camera??identityPose();
  const viewedPlane=axis==='z'&&input.view.mode==='plane'?input.planes.find(plane=>plane.id===input.view.planeId):undefined;
  const viewUp=viewedPlane?{origin:viewedPlane.origin,direction:viewedPlane.v}:{origin:view.origin,direction:view.z};
  const reflection=axis==='y'?coordinateAxis(input,'y'):
    input.view.axes?coordinateAxis(input,'z'):viewUp;
  const normal=unit(reflection.direction);
  const mirrorDirection=(v:Vec3)=>sub(v,mul(normal,2*dot(v,normal)));
  const mirrorPoint=(p:Vec3)=>sub(p,mul(normal,2*dot(sub(p,reflection.origin),normal)));
  const pose:Pose={origin:mirrorPoint([0,0,0]),x:mirrorDirection([1,0,0]),y:mirrorDirection([0,1,0]),z:mirrorDirection([0,0,1])};
  const axes=['x','y','z'] as const;
  const coordinateFrame=axes.map(axis=>coordinateAxis(input,axis));
  const coefficients=coordinateFrame.map(({direction})=>coordinateFrame.map(other=>dot(direction,mirrorDirection(other.direction))));
  const offset=coordinateFrame.map(({origin,direction})=>dot(sub(mirrorPoint(origin),origin),direction));
  const fixedPoints=new Set(input.objects.flatMap(o=>o.kind==='point'&&o.construction.type==='origin'?[o.id]:[]));
  const axisParameters=new Map<string,{scale:number;offset:number;planeId?:string}>();
  const reflectedAxesPlane={id:crypto.randomUUID(),name:'翻转后的轴线',origin:coordinateFrame[0].origin,
    u:coordinateFrame[0].direction,v:coordinateFrame[1].direction};
  const zParameterSign=dot(cross(reflectedAxesPlane.u,reflectedAxesPlane.v),coordinateFrame[2].direction)>0?-1:1;
  for(const o of input.objects){
    if(o.kind!=='point'||o.construction.type!=='onAxis')continue;
    const c=o.construction;
    if(c.planeId){
      if(c.axis==='z')axisParameters.set(o.id,{scale:-1,offset:0});
      continue;
    }
    const {origin,direction}=coordinateAxis(input,c.axis);
    const displacement=sub(mirrorPoint(origin),origin),along=dot(displacement,direction);
    const scale=dot(mirrorDirection(direction),direction);
    if(Math.abs(Math.abs(scale)-1)<1e-8&&norm(sub(displacement,mul(direction,along)))<1e-8)
      axisParameters.set(o.id,{scale:scale<0?-1:1,offset:along});
    else axisParameters.set(o.id,{scale:c.axis==='z'?zParameterSign:1,offset:0,planeId:reflectedAxesPlane.id});
  }
  // Evaluate old coordinate expressions in the inverse mirror, which is the mirror itself.
  const rewrite=(source:string,refs:Record<string,string>)=>source.replace(/\b([xyz])\(\s*([A-Za-z][A-Za-z0-9_]*)\s*\)/g,(match,component:string,name:string)=>{
    if(fixedPoints.has(refs[name]??''))return match;
    const index=axes.indexOf(component as typeof axes[number]);
    const terms=coefficients[index].flatMap((v,i)=>Math.abs(v)<1e-14?[]:
      [v===1?`${axes[i]}(${name})`:v===-1?`-${axes[i]}(${name})`:`(${v})*${axes[i]}(${name})`]);
    if(Math.abs(offset[index])>1e-14)terms.push(`(${offset[index]})`);
    return terms.length===1&&terms[0]===match?match:`(${terms.join('+')})`;
  });
  const prepared=structuredClone(input);
  if([...axisParameters.values()].some(adjustment=>adjustment.planeId))prepared.planes.push(reflectedAxesPlane);
  for(const o of prepared.objects){
    const adjustment=axisParameters.get(o.id);
    if(adjustment&&o.kind==='point'&&o.construction.type==='onAxis'){
      o.construction.parameter=o.construction.parameter*adjustment.scale+adjustment.offset;
      if(adjustment.planeId)o.construction.planeId=adjustment.planeId;
    }
    if(o.kind==="number")o.expression=rewrite(o.expression,o.references);
    if(!o.parameters)continue;
    const {fields,references}=o.parameters;
    for(const [field,value] of Object.entries(fields))
      fields[field]=typeof value==="string"?rewrite(value,references):{...value,coordinates:value.coordinates.map(s=>rewrite(s,references))};
    if(adjustment&&o.kind==='point'&&o.construction.type==='onAxis'&&typeof fields['construction.parameter']==='string'){
      const c=o.construction;
      const value=`(${adjustment.scale})*(${fields['construction.parameter']})+(${adjustment.offset})`;
      fields['construction.parameter']=value;
      o.parameters.source=`AxisPoint("${c.axis}", ${value}${c.planeId?`, ${JSON.stringify(c.planeId)}`:''})`;
    }else o.parameters.source=rewrite(o.parameters.source,references);
  }
  if(prepared.hybrid)prepared.hybrid.conditions=prepared.hybrid.conditions.map(row=>{
    if(!row.scalar)return row;
    const refs={...row.numbers,...Object.fromEntries(Object.entries(row.points).map(([name,p])=>[name,p.id]))};
    return {...row,source:rewrite(row.source,refs),canonical:rewrite(row.canonical,refs)};
  });
  const result=transformDrawing(prepared,pose,true,true);
  if(!viewedPlane)return result;
  // Keep the original projection while workplanes attached to geometry reflect with it.
  const matching=result.planes.find(plane=>(['origin','u','v'] as const).every(component=>
    norm(sub(plane[component],viewedPlane[component]))<1e-10));
  const plane=matching??{...viewedPlane,id:crypto.randomUUID()};
  return normalizeDrawing({...result,planes:matching?result.planes:[...result.planes,plane],view:{...result.view,planeId:plane.id}});
}
