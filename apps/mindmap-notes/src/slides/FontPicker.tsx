import {useState,useRef,useEffect,useId,useMemo} from 'react';
import {createPortal} from 'react-dom';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {fontOptions,filterFonts} from './fontOptions';
import {textFont} from './typography';
let installedPromise:Promise<string[]>|undefined;
function installedFonts(){
 if(!installedPromise)installedPromise=isTauri()?invoke<string[]>('slides_fonts').catch(e=>{installedPromise=undefined;throw e;}):Promise.resolve(['Songti SC','Heiti SC','Kaiti SC','PingFang SC','Times New Roman','Arial','Calibri','Courier New','Georgia','Verdana']);
 return installedPromise;
}
export default function FontPicker({value,disabled=false,onSelect}:{value:string;disabled?:boolean;onSelect:(name:string)=>void}){
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[installed,setInstalled]=useState<string[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState(''),[active,setActive]=useState(0),[position,setPosition]=useState({left:0,top:0});
 const button=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null),search=useRef<HTMLInputElement>(null),list=useRef<HTMLDivElement>(null),id=useId();
 const fonts=useMemo(()=>fontOptions(installed),[installed]),filtered=useMemo(()=>filterFonts(fonts,query),[fonts,query]);
 const load=()=>{setLoading(true);setError('');void installedFonts().then(setInstalled).catch(e=>setError(`无法读取字体列表：${String(e)}`)).finally(()=>setLoading(false));};
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 useEffect(()=>{if(!open)return;setQuery('');setActive(0);load();const place=()=>{const r=button.current!.getBoundingClientRect();setPosition({left:Math.max(8,Math.min(r.left,innerWidth-352)),top:Math.max(8,innerHeight-r.bottom<280?r.top-398:r.bottom+5)});};place();
 const focus=requestAnimationFrame(()=>search.current?.focus());
 const outside=(e:PointerEvent)=>{if(!menu.current?.contains(e.target as Node)&&!button.current?.contains(e.target as Node))setOpen(false);};
 const blur=(e:FocusEvent)=>{if(!menu.current?.contains(e.target as Node)&&!button.current?.contains(e.target as Node))setOpen(false);};
 window.addEventListener('pointerdown',outside,true);window.addEventListener('focusin',blur);window.addEventListener('resize',place);
 return()=>{cancelAnimationFrame(focus);window.removeEventListener('pointerdown',outside,true);window.removeEventListener('focusin',blur);window.removeEventListener('resize',place);};},[open]);
 useEffect(()=>{list.current?.querySelector(`[data-font-index="${active}"]`)?.scrollIntoView({block:'nearest'});},[active]);
 const choose=(name:string)=>{onSelect(name);setOpen(false);};
 return <div className="tms-font-picker"><button ref={button} type="button" aria-label="字体" aria-haspopup="listbox" aria-expanded={open} aria-controls={open?id:undefined} disabled={disabled} title={value} className="tms-font-trigger" onMouseDown={e=>e.preventDefault()} onClick={()=>setOpen(v=>!v)} onKeyDown={e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();e.stopPropagation();setOpen(true);}}}><span>{value}</span><span aria-hidden="true">▾</span></button>
 {open&&createPortal(<div ref={menu} className="tms-font-menu" style={position} onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();setOpen(false);button.current?.focus();}if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setActive(i=>Math.max(0,Math.min(filtered.length-1,i+(e.key==='ArrowDown'?1:-1))));}if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();if(filtered[active])choose(filtered[active].name);}if(e.key==='Tab')setOpen(false);}}>
 <div className="tms-font-search"><input ref={search} type="search" aria-label="搜索字体" role="combobox" aria-expanded="true" aria-controls={id} aria-autocomplete="list" aria-activedescendant={filtered[active]?`${id}-${active}`:undefined} value={query} placeholder="搜索字体名称" onChange={e=>{setQuery(e.target.value);setActive(0);}}/></div>
 <div ref={list} id={id} role="listbox" aria-label="可用字体" className="tms-font-list">
 {loading?<p className="tms-font-message">正在读取本机字体…</p>:error?<div className="tms-font-message" role="alert">{error}<button onClick={load}>重试</button></div>:!filtered.length?<p className="tms-font-message">没有找到该字体</p>:filtered.map((font,index)=><div key={font.name}>
 {!query&&(index===0||font.common!==filtered[index-1]?.common)&&<div className="tms-font-section">{font.common?'常用字体':'所有本机字体'}</div>}
 <button id={`${id}-${index}`} type="button" role="option" aria-selected={font.name===value||font.family===value} data-font-index={index} className={`tms-font-option ${index===active?'highlighted':''}`} onMouseDown={e=>e.preventDefault()} onPointerMove={()=>setActive(index)} onClick={()=>choose(font.name)} title={font.family}><span className="tms-font-check" aria-hidden="true">{font.name===value||font.family===value?'✓':''}</span><span className="tms-font-name" style={{fontFamily:textFont(font.name)}}>{font.name}</span><span className="tms-font-sample" style={{fontFamily:textFont(font.name)}}>Aa 字</span></button></div>)}
 </div><div className="tms-font-caption">{isTauri()?'本机可用字体':'常用字体'}{!loading&&!error?` · ${filtered.length}`:''}</div>
 </div>,document.body)}
 </div>;
}
