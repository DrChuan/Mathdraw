import {useMemo,useState,useRef,useEffect} from 'react';
import {resolveGeometry} from '../../MathDraw/src/geometry';
import {sampleCurve} from '../../MathDraw/src/curves';
import {sceneFor,shaftData} from '../../MathDraw/src/scene';
import {DrawingSurface} from './DrawingSurface';
import type {Item} from './model';
import type {DrawingDocument} from '../../MathDraw/src/types';
export function Board({doc,onChange,interactive=false,glyphs}:{glyphs?:Item['glyphs'];doc:DrawingDocument;onChange?:(d:DrawingDocument,record?:boolean)=>void;interactive?:boolean}){
 const host=useRef<HTMLDivElement>(null),[size,setSize]=useState<[number,number]>([800,500]);
 useEffect(()=>{if(interactive||!host.current)return;const observer=new ResizeObserver(([e])=>setSize([e.contentRect.width,e.contentRect.height]));observer.observe(host.current);return()=>observer.disconnect();},[interactive]);
 const geometry=useMemo(()=>resolveGeometry(doc),[doc]);
 const samples=useMemo(()=>[...geometry.curves.values()].map(c=>sampleCurve(c,c.range,100,150)),[geometry]);
 const scene=useMemo(()=>sceneFor(doc,samples,size),[doc,samples,size]);
 if(interactive&&onChange)return <DrawingSurface doc={doc} onChange={onChange}/>;
 return <div ref={host} className="tms-board"><svg viewBox={`0 0 ${size[0]} ${size[1]}`} style={{width:'100%',height:'100%'}}>
{scene.paths.map((p,i)=><path key={i} d={shaftData(p)} fill="none" stroke={p.color??'#162d27'} strokeWidth={p.width} strokeDasharray={p.dashed?'5 4':undefined}/>)}{scene.dots.map(p=><circle key={p.id} cx={p.p[0]} cy={p.p[1]} r={p.radius} fill="#162d27"/>)}{scene.texts.map((t,i)=>{if(glyphs&&[...t.text].every(c=>glyphs[`${t.italic}:${c}`])){let x=t.p[0];return <g key={i}>{[...t.text].map((c,n)=>{const g=glyphs[`${t.italic}:${c}`],scale=t.fontSize/100,left=x;x+=g.width*scale;return <image key={n} href={g.src} x={left-20*scale} y={t.p[1]-110*scale} width={(g.width+40)*scale} height={140*scale}/>;})}</g>;}return <text key={i} x={t.p[0]} y={t.p[1]} fontFamily="Times New Roman" fontSize={t.fontSize} fontStyle={t.italic?'italic':'normal'}>{t.text}</text>;})}</svg></div>;
}
