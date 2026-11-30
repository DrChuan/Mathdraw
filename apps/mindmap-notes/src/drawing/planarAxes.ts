import type { DrawingDocument, Vec3 } from './types';
import { coordinateAxis, cross, dot, mul, norm, sub, unit, add } from './geometry';

export function planarFrame(doc:DrawingDocument) {
  return {origin:coordinateAxis(doc,'x').origin,x:coordinateAxis(doc,'x').direction,
    y:coordinateAxis(doc,'y').direction,zSign:doc.coordinateFrame?.zSign??1 as 1|-1};
}

/** Keep geometry fixed while choosing the nearest origin on the new horizontal. */
export function horizontalAxes(doc:DrawingDocument,a:Vec3,b:Vec3):DrawingDocument {
  const frame=planarFrame(doc),direction=sub(b,a);
  if(norm(direction)<1e-9)throw Error('不能选择长度为零的线');
  let x=unit(direction);
  const plane=doc.planes.find(p=>p.id===doc.view.planeId)!;
  if(Math.abs(dot(x,unit(cross(plane.u,plane.v))))>1e-6)throw Error('请选择当前平面内的直线');
  if(dot(x,plane.u)<0)x=mul(x,-1);
  const origin=add(a,mul(x,dot(sub(frame.origin,a),x)));
  let y=unit(cross(cross(plane.u,plane.v),x));
  if(dot(frame.y,plane.v)<0)y=mul(y,-1);
  const viewPlane={...plane,id:crypto.randomUUID(),name:'水平线坐标平面',origin,u:x,v:dot(y,plane.v)<0?mul(y,-1):y};
  return {...doc,coordinateFrame:{...frame,origin,x,y},coordinateOriginId:undefined,coordinateReferences:undefined,
    planes:[...doc.planes,viewPlane],view:{...doc.view,mode:'plane',planeId:viewPlane.id,axes:true}};
}

export function translateAxes(doc:DrawingDocument,origin:Vec3,pointId?:string):DrawingDocument {
  return {...doc,coordinateFrame:{...planarFrame(doc),origin},coordinateOriginId:pointId,
    coordinateReferences:undefined,view:{...doc.view,axes:true}};
}

export function flipPlanarY(doc:DrawingDocument):DrawingDocument {
  const frame=planarFrame(doc);
  return {...doc,coordinateFrame:{...frame,y:mul(frame.y,-1)},coordinateReferences:undefined};
}
