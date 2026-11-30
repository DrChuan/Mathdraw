import {invoke,isTauri} from '@tauri-apps/api/core';
import player from '../../.generated/tms-player.js?raw';
import type {Deck} from './model';
export async function saveFile(name:string,content:string,extension:string,path?:string|null){
 if(isTauri())return invoke<string|null>('slides_save',{name,content,extension,path:path??null});
 const url=URL.createObjectURL(new Blob([content],{type:extension==='html'?'text/html':'application/json'}));const a=document.createElement('a');a.href=url;a.download=name+'.'+extension;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return null;
}
export function offlineHtml(deck:Deck){
 return `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TranMathSlides</title><style>@page{size:${deck.width}px ${deck.height}px;margin:0}</style><body><div id="root"></div><script id="tms-data" type="application/json">${JSON.stringify(deck).replace(/</g,'\\u003c')}</script><script>${player.replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
}
