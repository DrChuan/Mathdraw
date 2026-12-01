import {useEffect,useRef} from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import {textFont} from './typography';
import {tableCellBox} from './tableLayout';
import {mathRanges} from './mathText';
import {Board} from './Board';
import {sanitize,type Item} from './model';
export function Rich({html,size}:{html:string;size:number}){
 const ref=useRef<HTMLDivElement>(null);
 useEffect(()=>{const root=ref.current!;root.innerHTML=sanitize(html);
 mathRanges(root,false,(tex,display)=>{const formula=document.createElement('span');formula.className='tms-formula';formula.setAttribute('role','math');formula.setAttribute('aria-label',tex);formula.innerHTML=katex.renderToString(tex,{output:'html',displayMode:display,throwOnError:false,strict:false,trust:false});return formula;});
 },[html,size]);return <div ref={ref} className="tms-rich"/>;
}
export function Content({item:i,interactive=false,presentation: _presentation=false,onChange}:{presentation?:boolean;item:Item;interactive?:boolean;onChange?:(i:Item,record?:boolean)=>void}){
 if(i.visual)return <img src={i.visual} draggable={false} style={{width:'100%',height:'100%',objectFit:'contain',objectPosition:'left top'}}/>;
 const style={background:i.fill,fontSize:i.fontSize,fontFamily:textFont(i.fontFamily),color:i.color,fontWeight:i.bold?'bold':'normal',fontStyle:i.italic?'italic':'normal',textDecoration:i.underline?'underline':'none',width:'100%',height:'100%'};
 if(i.kind==='text')return <div className={`tms-text-content ${i.padding?'has-insets':''} ${i.wrap===false?'nowrap':''}`} style={{...style,position:'relative',background:i.shape?'transparent':i.fill,boxSizing:'border-box',padding:i.padding?.map(n=>n+'px').join(' '),display:'flex',flexDirection:'column',justifyContent:i.verticalAlign==='center'?'center':i.verticalAlign==='bottom'?'flex-end':'flex-start'}}>{i.shape&&<div style={{position:'absolute',inset:0,pointerEvents:'none'}}><Content item={{...i,kind:'shape'}}/></div>}<div style={{position:'relative'}}><Rich html={i.html??''} size={i.fontSize}/></div></div>;
 if(i.kind==='image'&&i.imageMode==='tile')return <div style={{width:'100%',height:'100%',backgroundImage:`url("${i.src}")`,backgroundRepeat:'repeat'}}/>;
 if(i.kind==='image'&&i.crop){const c=i.crop,w=1-c.left-c.right,h=1-c.top-c.bottom;return <div style={{position:'relative',width:'100%',height:'100%',overflow:'hidden'}}><img src={i.src} draggable={false} style={{position:'absolute',left:-c.left/w*100+'%',top:-c.top/h*100+'%',width:100/w+'%',height:100/h+'%',maxWidth:'none'}}/></div>;}
 if(i.kind==='image')return <img src={i.src} draggable={false} style={{width:'100%',height:'100%',objectFit:i.imageMode==='stretch'?'fill':'contain'}}/>;
 if(i.kind==='drawing'&&i.drawing)return <Board glyphs={i.glyphs} doc={i.drawing} interactive={interactive} onChange={(d,record)=>onChange?.({...i,drawing:d},record)}/>;
 if(i.kind==='table'&&i.tableLayout)return <div className="tms-table-layout" style={{...style,position:'relative'}}>{i.rows?.flatMap((r,y)=>r.map((c,x)=>{const cell=i.tableLayout!.cells[y][x];if(cell.hidden)return null;const b=tableCellBox(i,y,x);return <div key={`${y}:${x}`} data-table-cell={`${y}:${x}`} style={{position:'absolute',left:b.x,top:b.y,width:b.w,height:b.h,border:`1px solid ${i.stroke}`,boxSizing:'border-box',overflow:'hidden',background:cell.fill,padding:cell.padding.map(n=>n+'px').join(' '),display:'flex',flexDirection:'column',justifyContent:cell.verticalAlign==='center'?'center':cell.verticalAlign==='bottom'?'flex-end':'flex-start'}}><Rich html={c} size={i.fontSize}/></div>;}))}</div>;
 if(i.kind==='table')return <table style={{...style,borderCollapse:'collapse',tableLayout:'fixed'}}><tbody>{i.rows?.map((r,y)=><tr key={y}>{r.map((c,x)=><td key={x} style={{border:`1px solid ${i.stroke}`,padding:8,background:i.fill}}><Rich html={c} size={i.fontSize}/></td>)}</tr>)}</tbody></table>;
 return <svg width="100%" height="100%" viewBox={`0 0 ${i.w} ${i.h}`} preserveAspectRatio="none">{i.shape==='frame'?(()=>{const t=Math.min(i.w,i.h)*(i.shapeAdjust??.125);return <path d={`M0 0H${i.w}V${i.h}H0Z M${t} ${t}V${i.h-t}H${i.w-t}V${t}Z`} fillRule="evenodd" fill={i.fill} stroke={i.stroke}/>;})():i.shape==='chevron'?<polygon points={`1,1 ${i.w*.8},1 ${i.w-1},${i.h/2} ${i.w*.8},${i.h-1} 1,${i.h-1} ${i.w*.2},${i.h/2}`} fill={i.fill} stroke={i.stroke} strokeWidth="2"/>:i.shape==='ellipse'?<ellipse cx={i.w/2} cy={i.h/2} rx={i.w/2-2} ry={i.h/2-2} fill={i.fill} stroke={i.stroke} strokeWidth="2"/>:i.shape==='line'?<line x1="0" y1="0" x2={i.w} y2={i.h} stroke={i.stroke} strokeWidth="3"/>:<rect x="1" y="1" rx={i.shape==='roundRect'?Math.min(i.w,i.h)*.1:0} width={i.w-2} height={i.h-2} fill={i.fill} stroke={i.stroke} strokeWidth="2"/>}</svg>;
}
