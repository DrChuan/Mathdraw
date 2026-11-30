import {uid,type Item} from './model';
export function pastedItems(items:Item[],sourceSlide:string,targetSlide:string,duplicate=false):Item[]{
 const offset=duplicate||sourceSlide===targetSlide?24:0,groups=new Map<string,string>();
 return structuredClone(items).map(i=>{if(i.group&&!groups.has(i.group))groups.set(i.group,uid());return {...i,id:uid(),group:i.group?groups.get(i.group):undefined,x:i.x+offset,y:i.y+offset};});
}
