import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {Content} from './render';
import type {Deck} from './model';
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
// Freeze rich text to positioned SVG at export, then outline with the same
// installed font database used by Mathdraw. Source runs remain editable in TMS.
export async function snapshotDeck(source:Deck):Promise<Deck>{
 const deck=structuredClone(source);await document.fonts.ready;
 const host=document.createElement('div');host.className='tms-item';host.style.cssText='position:fixed;left:-20000px;top:0;pointer-events:none';document.body.append(host);const root=createRoot(host);
 try{for(const s of deck.slides)for(const i of s.items){if(i.visual||!['text','table','drawing'].includes(i.kind))continue;
 host.style.width=i.w+'px';host.style.height=i.h+'px';flushSync(()=>root.render(<Content item={{...i,visual:undefined}}/>));await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));
 const encode=(svg:string)=>{const bytes=new TextEncoder().encode(svg);let binary='';for(let at=0;at<bytes.length;at+=8192)binary+=String.fromCharCode(...bytes.subarray(at,at+8192));return 'data:image/svg+xml;base64,'+btoa(binary);};
 if(i.kind==='drawing'){
 const chars=new Set([...Array.from(host.querySelectorAll('text')).map(t=>t.textContent??'').join(''),'0123456789−-+.,() xyz']);i.glyphs={};const context=document.createElement('canvas').getContext('2d')!;
 for(const italic of [false,true])for(const c of chars){context.font=`${italic?'italic ':''}100px "Times New Roman"`;const width=Math.max(5,context.measureText(c).width);let svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width+40}" height="140"><text x="20" y="110" font-family="Times New Roman" font-size="100" font-style="${italic?'italic':'normal'}">${esc(c)}</text></svg>`;if(isTauri())svg=await invoke<string>('slides_outline',{svg});i.glyphs[`${italic}:${c}`]={src:encode(svg),width};}continue;
 }
 const bounds=host.getBoundingClientRect(),parts:string[]=[],measure=document.createElement('canvas').getContext('2d')!;
 if(i.kind==='table')for(const td of host.querySelectorAll('td,[data-table-cell]')){const r=td.getBoundingClientRect(),style=getComputedStyle(td);parts.push(`<rect x="${r.x-bounds.x}" y="${r.y-bounds.y}" width="${r.width}" height="${r.height}" fill="${esc(style.backgroundColor)}" stroke="${esc(style.borderColor)}"/>`);}
 for(const svg of host.querySelectorAll('svg')){const r=svg.getBoundingClientRect(),clone=svg.cloneNode(true) as SVGSVGElement;clone.setAttribute('x',String(r.x-bounds.x));clone.setAttribute('y',String(r.y-bounds.y));clone.setAttribute('color',getComputedStyle(svg).color);clone.setAttribute('width',String(r.width));clone.setAttribute('height',String(r.height));parts.push(clone.outerHTML);}
 // KaTeX uses CSS rules for fraction/overbar strokes and SVG for radicals.
 for(const el of host.querySelectorAll<HTMLElement>('.katex-html span')){const style=getComputedStyle(el),r=el.getBoundingClientRect();for(const edge of ['Top','Bottom'] as const){const width=parseFloat(style[`border${edge}Width`]);if(width>0&&style[`border${edge}Style`]!=='none')parts.push(`<rect x="${r.x-bounds.x}" y="${r.y-bounds.y+(edge==='Bottom'?r.height-width:0)}" width="${r.width}" height="${width}" fill="${esc(style.color)}"/>`);}}
 const walker=document.createTreeWalker(host,NodeFilter.SHOW_TEXT);while(walker.nextNode()){const node=walker.currentNode as Text;if(node.parentElement?.closest('svg'))continue;const style=getComputedStyle(node.parentElement!),range=document.createRange(),fontSize=parseFloat(style.fontSize);let at=0;
 for(const char of node.textContent??''){range.setStart(node,at);at+=char.length;range.setEnd(node,at);const r=range.getBoundingClientRect();measure.font=`${style.fontStyle} ${style.fontWeight} ${fontSize}px ${style.fontFamily}`;const ascent=measure.measureText(char).fontBoundingBoxAscent??r.height*.8;if(r.height&&char.trim())parts.push(`<text x="${r.x-bounds.x}" y="${r.y-bounds.y+ascent}" font-family="${esc(style.fontFamily)}" font-size="${fontSize}" font-weight="${style.fontWeight}" font-style="${style.fontStyle}" text-decoration="${style.textDecorationLine}" fill="${esc(style.color)}">${esc(char)}</text>`);}
 }
 let svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${i.w}" height="${i.h}" viewBox="0 0 ${i.w} ${i.h}">${parts.join('')}</svg>`;
 if(isTauri())svg=await invoke<string>('slides_outline',{svg});
 const bytes=new TextEncoder().encode(svg);let binary='';for(let at=0;at<bytes.length;at+=8192)binary+=String.fromCharCode(...bytes.subarray(at,at+8192));i.visual='data:image/svg+xml;base64,'+btoa(binary);
 }}finally{root.unmount();host.remove();}return deck;
}
