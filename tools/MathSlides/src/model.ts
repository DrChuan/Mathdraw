import type {TableLayout} from './tableLayout';
import {migrateOfficeItem} from './officeMode';
import type { DrawingDocument } from '../../MathDraw/src/types';
export type Kind = 'text'|'image'|'shape'|'table'|'drawing';
export interface Item {id:string;kind:Kind;x:number;y:number;w:number;h:number;html?:string;src?:string;crop?:{left:number;right:number;top:number;bottom:number};imageMode?:'contain'|'stretch'|'tile';rotation?:number;shapeAdjust?:number;wrap?:boolean;locked?:boolean;padding?:[number,number,number,number];verticalAlign?:'top'|'center'|'bottom';office?:{kind:'word';source:string;mode?:'editable'|'preview';previewVersion?:2;preview?:string;equations:number;issues:string[]};shape?:'rect'|'ellipse'|'line'|'roundRect'|'chevron'|'frame';fill:string;stroke:string;fontSize:number;fontFamily:string;color:string;bold:boolean;italic:boolean;underline:boolean;rows?:string[][];tableLayout?:TableLayout;drawing?:DrawingDocument;group?:string;reveal?:boolean;visual?:string;glyphs?:Record<string,{src:string;width:number}>}
export interface Slide {id:string;background:string;items:Item[];notes:string}
export interface Deck {type:'tranmathslides';version:1;title:string;width:number;height:number;slides:Slide[]}
export const uid=()=>crypto.randomUUID();
export const slide=():Slide=>({id:uid(),background:'#ffffff',items:[],notes:''});
export const newDeck=():Deck=>({type:'tranmathslides',version:1,title:'未命名课件',width:1280,height:720,slides:[slide()]});
export const item=(kind:Kind):Item=>({id:uid(),kind,x:120,y:100,w:kind==='text'?520:400,h:kind==='text'?100:260,fill:kind==='shape'?'#dcebe6':'transparent',stroke:'#306f60',fontSize:32,fontFamily:'宋体',color:'#162d27',bold:false,italic:false,underline:false,...(kind==='text'?{html:'双击输入文字；用 $x^2$ 输入公式'}:{}),...(kind==='table'?{rows:Array.from({length:3},()=>Array(3).fill(''))}:{})});
// Keep only editor-supported markup. Imported files never supply executable HTML.
export function sanitize(html:string):string {
 const root=new DOMParser().parseFromString(html,'text/html');
 const allowed=new Set(['B','STRONG','I','EM','U','BR','P','DIV','SPAN','FONT','SUB','SUP']);
 for(const el of [...root.body.querySelectorAll('*')].reverse()){
  if(['SCRIPT','STYLE','IFRAME','OBJECT','SVG','IMG'].includes(el.tagName)){el.remove();continue;}
  if(!allowed.has(el.tagName)){el.replaceWith(...el.childNodes);continue;}
  for(const a of [...el.attributes])if(!['style','color','face','size'].includes(a.name))el.removeAttribute(a.name);
  const style=(el as HTMLElement).style;
  for(const key of [...style])if(!['font-family','font-size','font-weight','font-style','text-decoration','color','text-align','vertical-align','line-height','margin-top','margin-bottom'].includes(key))style.removeProperty(key);
  if(style.color&&!CSS.supports('color',style.color))style.removeProperty('color');
 }
 return root.body.innerHTML;
}
export function parseDeck(text:string):Deck {
 const d=JSON.parse(text) as Deck;
 if(d.type!=='tranmathslides'||d.version!==1||!Array.isArray(d.slides)||!d.slides.length||d.slides.length>1000||![d.width,d.height].every(n=>Number.isFinite(n)&&n>=100&&n<=10000))throw Error('不是有效的 .tms 文件，或文件版本暂不支持');
 const ids=new Set<string>();
 for(const s of d.slides){if(!Array.isArray(s.items)||typeof s.notes!=='string'||typeof s.background!=='string')throw Error('页面数据损坏');
 for(const i of s.items){if(ids.has(i.id)||!['text','image','shape','table','drawing'].includes(i.kind)||![i.x,i.y,i.w,i.h,i.fontSize].every(Number.isFinite)||i.w<=0||i.h<=0)throw Error('对象数据损坏');ids.add(i.id);
 if(i.html)i.html=sanitize(i.html);
 if(i.crop&&(!Object.values(i.crop).every(Number.isFinite)||i.crop.left+i.crop.right>=1||i.crop.top+i.crop.bottom>=1))throw Error('图片裁切数据无效');
 if(i.rotation!==undefined&&!Number.isFinite(i.rotation))throw Error('旋转数据无效');
 if(i.padding&&(!Array.isArray(i.padding)||i.padding.length!==4||i.padding.some(n=>!Number.isFinite(n)||n<0)))throw Error('文字边距无效');
 if(i.tableLayout){const t=i.tableLayout;if(i.kind!=='table'||!Array.isArray(t.columns)||!t.columns.length||t.columns.some(n=>!Number.isFinite(n)||n<=0)||!Array.isArray(t.rows)||t.rows.length!==i.rows?.length||t.rows.some(n=>!Number.isFinite(n)||n<=0)||!Array.isArray(t.cells)||t.cells.length!==i.rows.length||t.cells.some((row,y)=>!Array.isArray(row)||row.length!==i.rows![y].length||row.some(c=>!c||!Number.isInteger(c.colSpan)||!Number.isInteger(c.rowSpan)||c.colSpan<1||c.rowSpan<1||!Array.isArray(c.padding)||c.padding.length!==4||c.padding.some(n=>!Number.isFinite(n)||n<0))))throw Error('表格布局数据无效');}
 if(i.office&&(i.office.kind!=='word'||typeof i.office.source!=='string'||!Array.isArray(i.office.issues)||i.office.issues.some(v=>typeof v!=='string')||!Number.isFinite(i.office.equations)))throw Error('嵌入文档无效');
 if(i.office)migrateOfficeItem(i);
 if(i.glyphs){for(const g of Object.values(i.glyphs)){if(!g||!Number.isFinite(g.width)||g.width<=0||!/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(g.src))throw Error('画板字形数据损坏');}}
 if(i.visual&&!/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(i.visual))delete i.visual;
 if(i.kind==='image'&&!/^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,/.test(i.src??''))throw Error('图片必须包含在文件内');
 if(i.kind==='table'&&(!Array.isArray(i.rows)||!i.rows.length||i.rows.some(r=>!Array.isArray(r)||r.some(c=>typeof c!=='string'))))throw Error('表格数据损坏');
 if(i.kind==='drawing'&&(!i.drawing||!Array.isArray(i.drawing.objects)))throw Error('画板数据损坏');
 }}return d;
}
