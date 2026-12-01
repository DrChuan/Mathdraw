import {useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {Content} from './render';
import {parseDeck,type Deck} from './model';
import css from './slides.css?inline';
import mathCSS from 'katex/dist/katex.min.css?inline';
import drawCSS from '../../MathDraw/src/drawing.css?inline';
import workbenchCSS from '../../MathDraw/src/workbench.css?inline';
import constraintsCSS from '../../MathDraw/src/constraints.css?inline';
function Player(){const [deck,setDeck]=useState<Deck>(()=>parseDeck(document.getElementById('tms-data')!.textContent!));const [page,setPage]=useState(0),[step,setStep]=useState(0),[started,start]=useState(false),[scale,setScale]=useState(1);
 const s=deck.slides[page],count=s.items.filter(i=>i.reveal).length;
 const next=()=>{if(step<count)setStep(step+1);else if(page<deck.slides.length-1){setPage(page+1);setStep(0);}};
 useEffect(()=>{const resize=()=>setScale(Math.min(innerWidth/deck.width,(innerHeight-36)/deck.height));resize();addEventListener('resize',resize);return()=>removeEventListener('resize',resize);},[deck.width,deck.height]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if((e.target as HTMLElement).closest('input,textarea,.tms-inline-board'))return;if(['ArrowRight','ArrowDown',' ','PageDown'].includes(e.key)){e.preventDefault();next();}if(['ArrowLeft','ArrowUp','PageUp'].includes(e.key)){setPage(Math.max(0,page-1));setStep(0);}if(e.key==='Home'){setPage(0);setStep(0);}};addEventListener('keydown',key);return()=>removeEventListener('keydown',key);});
 let seen=0;
 return <div className="tms-player">{!started?<div className="tms-player-start"><h1>{deck.title}</h1><p>TranMathSlides · 离线演示</p><button onClick={()=>{start(true);document.documentElement.requestFullscreen?.().catch(()=>{});}}>开始放映 · 全屏</button></div>:<><div className="tms-player-page" style={{width:deck.width*scale,height:deck.height*scale}}><div style={{position:'relative',width:deck.width,height:deck.height,background:s.background,transform:`scale(${scale})`,transformOrigin:'top left'}}>{s.items.map(i=>{const show=!i.reveal||++seen<=step;return <div key={i.id} style={{position:'absolute',left:i.x,top:i.y,width:i.w,height:i.h,transform:i.rotation?`rotate(${i.rotation}deg)`:undefined,visibility:show?'visible':'hidden'}}><Content item={i} interactive presentation onChange={item=>setDeck({...deck,slides:deck.slides.map((s,n)=>n===page?{...s,items:s.items.map(i=>i.id===item.id?item:i)}:s)})}/></div>;})}</div></div><nav><button onClick={()=>{setPage(Math.max(0,page-1));setStep(0);}}>上一页</button><span>{page+1} / {deck.slides.length}</span><button onClick={next}>下一步</button><button onClick={()=>document.documentElement.requestFullscreen?.().catch(()=>{})}>全屏</button><button onClick={()=>window.print()}>打印 / PDF</button></nav></>}
 <div className="tms-print">{deck.slides.map(s=><section key={s.id} style={{width:deck.width,height:deck.height,background:s.background,position:'relative'}}>{s.items.map(i=><div key={i.id} style={{position:'absolute',left:i.x,top:i.y,width:i.w,height:i.h,transform:i.rotation?`rotate(${i.rotation}deg)`:undefined}}><Content item={i} presentation/></div>)}</section>)}</div></div>;
}
const style=document.createElement('style');style.textContent=mathCSS+drawCSS+workbenchCSS+constraintsCSS+css;document.head.append(style);createRoot(document.getElementById('root')!).render(<Player/>);
