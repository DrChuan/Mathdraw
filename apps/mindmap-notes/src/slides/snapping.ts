import type {Item} from './model';
export interface Guide{axis:'x'|'y';position:number}
/** Snap a whole selection, never its individual members, to page/object anchors. */
export function snapMove(items:Item[],ids:string[],width:number,height:number,dx:number,dy:number,tolerance:number){
 const moving=items.filter(i=>ids.includes(i.id)),others=items.filter(i=>!ids.includes(i.id));
 if(!moving.length)return {dx,dy,guides:[] as Guide[]};
 const x0=Math.min(...moving.map(i=>i.x)),x1=Math.max(...moving.map(i=>i.x+i.w)),y0=Math.min(...moving.map(i=>i.y)),y1=Math.max(...moving.map(i=>i.y+i.h));
 const guides:Guide[]=[];
 const snap=(anchors:number[],targets:number[],delta:number,axis:'x'|'y')=>{let best=tolerance+1,adjust=0,target:number|undefined;for(const a of anchors)for(const t of targets){const gap=t-a-delta;if(Math.abs(gap)<best){best=Math.abs(gap);adjust=gap;target=t;}}if(best<=tolerance&&target!==undefined){guides.push({axis,position:target});return delta+adjust;}return delta;};
 return {dx:snap([x0,(x0+x1)/2,x1],[0,width/2,width,...others.flatMap(i=>[i.x,i.x+i.w/2,i.x+i.w])],dx,'x'),dy:snap([y0,(y0+y1)/2,y1],[0,height/2,height,...others.flatMap(i=>[i.y,i.y+i.h/2,i.y+i.h])],dy,'y'),guides};
}
