import {invoke,isTauri} from '@tauri-apps/api/core';
import {base64} from './officeXml';
import {symbolUnicode} from './symbolEncoding';
import {textFont} from './typography';
/** Metafile parsing/drawing is provided by the shared metafile converter. */
export async function officeImage(bytes:Uint8Array,path:string,width:number,height:number):Promise<string>{
 const ext=path.split('.').pop()!.toLowerCase(),raster:Record<string,string>={png:'png',jpg:'jpeg',jpeg:'jpeg',gif:'gif',webp:'webp'};
 if(raster[ext])return `data:image/${raster[ext]};base64,${base64(bytes)}`;
 let svg:string;
 if(ext==='svg')svg=new TextDecoder().decode(bytes);
 else if(ext==='emf'||ext==='wmf'){
 const {convertMetafileToSvg}=await import('emf-converter');
 const converted=await convertMetafileToSvg(Uint8Array.from(bytes).buffer,{ansiCodePage:936});
 if(!converted)throw Error('矢量图无法解码');svg=converted;
 const doc=new DOMParser().parseFromString(svg,'image/svg+xml');for(const t of doc.querySelectorAll('[font-family]')){const family=t.getAttribute('font-family')!;if(/(^|[\s,"'])Symbol([\s,"']|$)/i.test(family)){const walker=doc.createTreeWalker(t,NodeFilter.SHOW_TEXT);while(walker.nextNode())walker.currentNode.textContent=symbolUnicode(walker.currentNode.textContent??'');}t.setAttribute('font-family',textFont(family));}
 // Raster consumers must not depend on <svg>'s CSS dimensions.
 doc.documentElement.setAttribute('width',String(width));doc.documentElement.setAttribute('height',String(height));doc.documentElement.setAttribute('preserveAspectRatio','xMinYMin meet');
 doc.documentElement.setAttribute('xmlns','http://www.w3.org/2000/svg');svg=new XMLSerializer().serializeToString(doc.documentElement);
 }else throw Error(`不支持的图片格式 ${ext}`);
 if(isTauri())svg=await invoke<string>('slides_outline',{svg});
 return 'data:image/svg+xml;base64,'+base64(new TextEncoder().encode(svg));
}
