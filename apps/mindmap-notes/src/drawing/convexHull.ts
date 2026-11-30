import { cross, dot, norm, sub, unit } from "./constraints/math";
import type { Vec3 } from "./types";

/** Group supporting planes and return their convex, cyclic boundaries. */
export function convexHullFaces(points:Vec3[]):number[][] {
  if(points.length<4||points.length>64)throw Error("多面体需要 4～64 个顶点");
  const local=points.map(p=>sub(p,points[0]));
  const scale=Math.max(...local.map(norm)),eps=scale*1e-8;
  if(!scale||local.some((p,i)=>local.slice(i+1).some(q=>norm(sub(p,q))<=eps)))
    throw Error("多面体顶点不能重合");

  const faces=new Map<string,number[]>();
  for(let i=0;i<local.length-2;i++)for(let j=i+1;j<local.length-1;j++)for(let k=j+1;k<local.length;k++){
    const u=unit(sub(local[j],local[i])),raw=cross(u,sub(local[k],local[i]));
    if(norm(raw)<=eps)continue;
    const n=unit(raw);
    const distances=local.map(p=>dot(sub(p,local[i]),n));
    const above=distances.some(d=>d>eps),below=distances.some(d=>d<-eps);
    if(above===below)continue;
    const ids=distances.flatMap((d,index)=>Math.abs(d)<=eps?[index]:[]);
    const key=ids.join(",");
    if(faces.has(key))continue;

    const v=cross(above?n.map(d=>-d) as Vec3:n,u);
    const planar=ids.map(id=>({id,x:dot(local[id],u),y:dot(local[id],v)}))
      .sort((a,b)=>a.x-b.x||a.y-b.y);
    const chain=(ordered:typeof planar)=>{
      const result:typeof planar=[];
      for(const p of ordered){
        while(result.length>=2){
          const a=result[result.length-2],b=result[result.length-1];
          if((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x)>eps*scale)break;
          result.pop();
        }
        result.push(p);
      }
      return result.slice(0,-1);
    };
    faces.set(key,[...chain(planar),...chain([...planar].reverse())].map(p=>p.id));
  }
  const result=[...faces.values()];
  if(result.length<4)throw Error("这些点共面或退化，无法围成多面体");
  if(new Set(result.flat()).size!==points.length)throw Error("部分点在凸包内部或边上，不能作为多面体顶点");
  return result;
}
