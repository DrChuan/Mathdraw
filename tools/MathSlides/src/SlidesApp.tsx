import { ShareDialog, ShareInbox, type ShareRequest } from "../../src/CloudShare";
import { useCloudWindowTitle } from "../../src/cloudAccount";
import { CloudDocuments, cloudWriteMessage, recoverCloudBinding, rememberCloudBinding, saveCloudDocument, type CloudVersion, type CloudWrite } from "../../src/CloudPanel";
import { ToolWindow } from "../../src/ToolWindow";
import {useState,useRef,useEffect,useCallback,lazy,Suspense} from 'react';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {confirm as confirmDialog} from '@tauri-apps/plugin-dialog';
import {closeHandler} from './close';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {newDrawing,type DrawingDocument} from '../../MathDraw/src/types';
import {settleConstraintMotions} from '../../MathDraw/src/constraintPending';
import {normalizeDrawing} from '../../MathDraw/src/model';
import {resizedTableLayout} from './tableLayout';
import {TableEditor} from './TableEditor';
import {Content,Rich} from './render';
import {newDeck,slide,item,uid,parseDeck,sanitize,type Deck,type Item,type Kind} from './model';
import {saveFile,offlineHtml} from './io';
import {fitOfficeText} from './fitOfficeText';
import {snapshotDeck} from './snapshot';
import FontPicker from './FontPicker';
import {pastedItems} from './clipboard';
import {snapMove,type Guide} from './snapping';
import {textFont,clearFontOverrides,clearTextOverrides,scaleFontSizes,defaultTextFont} from './typography';
import {importPptx} from './pptx';
import './slides.css';
const DrawingEditor=lazy(()=>import('./DrawingEditor')); 
export default function SlidesApp(){
 const [deck,setDeck]=useState<Deck>(()=>{try{return parseDeck(localStorage.getItem('tms-recovery')??'');}catch{return newDeck();}}),[page,setPage]=useState(0),[selected,select]=useState<string[]>([]),[editing,edit]=useState<string|null>(null),[board,editBoard]=useState<string|null>(null),[error,setError]=useState(''),[status,setStatus]=useState(''),[path,setPath]=useState<string|null>(null),[zoom,setZoom]=useState(.65),[drawingEditor,setDrawingEditor]=useState<string|null>(null),[tableEditing,setTableEditing]=useState<string|null>(null),[guides,setGuides]=useState<Guide[]>([]),[fontInput,setFontInput]=useState(defaultTextFont),[importing,setImporting]=useState(false),[importReport,setImportReport]=useState<string[]>([]),[showImportReport,setShowImportReport]=useState(false);
 const [sharing,setSharing]=useState<ShareRequest|null>(null);
 const [cloudBase,setCloudBase]=useState<CloudVersion|null>(null);
 const selectionRange=useRef<Range|null>(null),textStart=useRef<Deck|null>(null);
 const recoveryReady=useRef(!isTauri()),recoveryQueue=useRef<Promise<unknown>>(Promise.resolve());
 const history=useRef<Deck[]>([]),future=useRef<Deck[]>([]),deckRef=useRef(deck),saved=useRef(''),editor=useRef<HTMLDivElement>(null),file=useRef<HTMLInputElement>(null),stage=useRef<HTMLDivElement>(null),clipboard=useRef<{slideId:string;items:Item[]}>({slideId:'',items:[]}),gesture=useRef<Deck|null>(null),pageRef=useRef(page);pageRef.current=page;
 deckRef.current=deck;useCloudWindowTitle(deck.title+' · TranMathSlides');
 const s=deck.slides[Math.min(page,deck.slides.length-1)],active=s.items.find(i=>i.id===selected[0]);
 const update=useCallback((d:Deck,record=true)=>{if(record){history.current.push(deckRef.current);if(history.current.length>100)history.current.shift();future.current=[];}deckRef.current=d;setDeck(d);},[]);
 const patch=(id:string,p:Partial<Item>,record=true)=>update({...deckRef.current,slides:deckRef.current.slides.map((s,n)=>n===page?{...s,items:s.items.map(i=>i.id===id?{...i,...p,...(p.rows&&i.tableLayout?{tableLayout:resizedTableLayout(i.tableLayout,p.rows)}:{})}:i)}:s)},record);
 const patchSelected=(p:Partial<Item>)=>{
 const items=s.items.map(i=>{if(!selected.includes(i.id))return i;const ratio=p.fontSize&&i.fontSize?p.fontSize/i.fontSize:1;const format=(html:string)=>{const clean=['bold','italic','underline','color'].some(k=>k in p)?clearTextOverrides(html,p):html;return ratio!==1?scaleFontSizes(clean,ratio):clean;};const html=i.html?format(i.html):i.html,rows=i.rows?.map(r=>r.map(format));
 if(editing===i.id&&editor.current&&html!==i.html)editor.current.innerHTML=html??'';
 return {...i,...p,html,rows,...(['fontSize','color','bold','italic','underline'].some(k=>k in p)?{visual:undefined,...(i.office?{office:{...i.office,mode:'editable' as const}}:{})}:{})};});
 update({...deck,slides:deck.slides.map((s,n)=>n===page?{...s,items}:s)});
 };
 const commit=()=>{if(editing&&editor.current){const html=sanitize(editor.current.innerHTML);const currentItem=deckRef.current.slides[page].items.find(i=>i.id===editing);patch(editing,{html,visual:undefined,...(currentItem?.office?{office:{...currentItem.office,mode:'editable' as const}}:{})},false);if(textStart.current){history.current.push(textStart.current);future.current=[];textStart.current=null;}}edit(null);};
 const add=(kind:Kind,p:Partial<Item>={})=>{commit();const next={...item(kind),...p};update({...deckRef.current,slides:deckRef.current.slides.map((s,n)=>n===pageRef.current?{...s,items:[...s.items,next]}:s)});select([next.id]);};
 const undo=()=>{const d=history.current.pop();if(d){future.current.push(deckRef.current);setDeck(d);deckRef.current=d;edit(null);select([]);setPage(p=>Math.min(p,d.slides.length-1));}};
 const redo=()=>{const d=future.current.pop();if(d){history.current.push(deckRef.current);setDeck(d);deckRef.current=d;}};
 const report=(e:unknown)=>setError(e instanceof Error?e.message:String(e));
 const settleBoards=async()=>{await Promise.all(deckRef.current.slides.flatMap(s=>s.items.filter(i=>i.drawing).map(i=>settleConstraintMotions(i.drawing!.id))));};
 const bindCloud=(version:CloudVersion|null)=>{setCloudBase(version);rememberCloudBinding('slides',deckRef.current.slides[0].id,version);};
 const savedToCloud=(content:string,result:CloudWrite)=>{bindCloud(result.version);saved.current=content;setStatus(cloudWriteMessage(result));};
 const save=async(as=false)=>{try{commit();await settleBoards();const text=JSON.stringify(deckRef.current);
   if(cloudBase&&!as){savedToCloud(text,await saveCloudDocument(deckRef.current.title,text,cloudBase));return;}
   const p=await saveFile(deckRef.current.title,text,'tms',as?null:path);
   if(p||!isTauri()){setPath(p);if(as)bindCloud(null);saved.current=text;setStatus('已保存');}
 }catch(e){report(e);}};
 const load=useCallback(async(content:string,p:string|null=null,recover=false)=>{try{const next=parseDeck(content);if(JSON.stringify(deckRef.current)!==saved.current&&deckRef.current.slides.some(s=>s.items.length)&&!confirm('打开另一份课件？当前课件尚未保存，建议先保存。'))return false;const before=deckRef.current;await fitOfficeText(next);if(deckRef.current!==before){setStatus('课件已变化，请重新打开文件');return false;}update(next);setPage(0);select([]);edit(null);editBoard(null);setPath(p);const previous=recover?recoverCloudBinding('slides',next.slides[0].id):null;setCloudBase(previous);if(!recover)rememberCloudBinding('slides',next.slides[0].id,null);saved.current=JSON.stringify(next);setError('');return true;}catch(e){report(e);return false;}},[update]);
 const open=async()=>{try{if(isTauri()){const f=await invoke<{content:string;path:string}|null>('slides_open');if(f)load(f.content,f.path);}else{file.current!.accept='.tms';file.current!.click();}}catch(e){report(e);}};
 const importFile=async(f:File)=>{if(importing)return;try{if(f.size>100*1024*1024)throw Error('文件超过 100MB');if(f.name.toLowerCase().endsWith('.tms'))load(await f.text());else if(f.name.toLowerCase().endsWith('.pptx')){setImporting(true);try{const result=await importPptx(f,(n,total)=>setStatus(`正在导入 PPTX：${n} / ${total} 页…`));await load(JSON.stringify(result.deck));setImportReport(result.warnings);setStatus(`PPTX 已导入：${result.deck.slides.length} 页。${result.warnings.find(w=>w.startsWith('已恢复'))??''}`);}finally{setImporting(false);}}else if(f.name.toLowerCase().endsWith('.json')){const d=normalizeDrawing(JSON.parse(await f.text()) as DrawingDocument);add('drawing',{drawing:d,w:640,h:400});}else if(/^image\/(png|jpeg|webp|gif)$/.test(f.type)){const reader=new FileReader();reader.onload=()=>add('image',{src:String(reader.result)});reader.readAsDataURL(f);}else throw Error('支持 .tms、.pptx、Mathdraw JSON 和图片');}catch(e){report(e);}};
 const exportHtml=async()=>{try{commit();await settleBoards();const frozen=await snapshotDeck(deckRef.current);await saveFile(deckRef.current.title,offlineHtml(frozen),'html');setStatus('已导出离线演示：打开 HTML 后点击“开始放映”');}catch(e){report(e);}};
 const preview=async()=>{try{commit();await settleBoards();const frozen=await snapshotDeck(deckRef.current),html=offlineHtml(frozen);if(isTauri()){await invoke('slides_preview',{content:html});return;}const blob=new Blob([html],{type:'text/html'}),url=URL.createObjectURL(blob);window.open(url,'_blank');setTimeout(()=>URL.revokeObjectURL(url),60000);}catch(e){report(e);}};
 useEffect(()=>{if(recoveryReady.current&&cloudBase)rememberCloudBinding('slides',deck.slides[0].id,cloudBase);},[deck.slides,cloudBase]);
 const newPresentation=()=>{if(confirm('新建课件？请先保存当前内容。')){update(newDeck());setPage(0);setPath(null);bindCloud(null);select([]);}};
 const pickingAsset=useRef(false);
 const chooseFile=async(kind:'pptx'|'image'|'board')=>{
  if(importing||pickingAsset.current)return;
  if(!isTauri()){
   if(file.current){file.current.accept={pptx:'.pptx',image:'image/png,image/jpeg,image/webp,image/gif',board:'.json'}[kind];file.current.click();}
   return;
  }
  pickingAsset.current=true;
  try {
   const bytes=await invoke<ArrayBuffer>('slides_pick_asset',{kind});
   if(!bytes.byteLength)return;
   const start=2+new DataView(bytes).getUint16(0,true);
   const name=new TextDecoder().decode(new Uint8Array(bytes,2,start-2));
   const extension=name.split('.').at(-1)?.toLowerCase();
   const mime=extension==='jpg'?'jpeg':extension;
   await importFile(new File([bytes.slice(start)],name,{type:kind==='image'?`image/${mime}`:''}));
  } catch(error) { report(error); }
  finally { pickingAsset.current=false; }
 };
 const currentBoard=()=>void invoke<DrawingDocument>('slides_request_drawing')
  .then(drawing=>add('drawing',{drawing:normalizeDrawing(drawing),w:640,h:400})).catch(report);
 const actions={
  new:newPresentation,open,save:()=>save(),'save-as':()=>save(true),
  'import-pptx':()=>chooseFile('pptx'),'export-html':exportHtml,play:preview,
  text:()=>add('text'),table:()=>add('table'),image:()=>chooseFile('image'),
  rectangle:()=>add('shape',{shape:'rect'}),ellipse:()=>add('shape',{shape:'ellipse'}),line:()=>add('shape',{shape:'line'}),
  board:()=>add('drawing',{drawing:newDrawing(),w:640,h:400}),
  'import-board':()=>chooseFile('board'),'current-board':currentBoard,
 };
 const actionsRef=useRef(actions);
 actionsRef.current=actions;
 useEffect(()=>{if(isTauri())return;const before=(e:BeforeUnloadEvent)=>{if(JSON.stringify(deckRef.current)!==saved.current){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',before);return()=>window.removeEventListener('beforeunload',before);},[]);
 useEffect(()=>{const t=setTimeout(()=>{if(!recoveryReady.current)return;const content=JSON.stringify(deck);if(isTauri()){recoveryQueue.current=recoveryQueue.current.catch(()=>{}).then(()=>invoke('slides_recover_save',{content})).catch(e=>setError(`自动恢复保存失败，请保存 .tms 文件：${String(e)}`));}else try{localStorage.setItem('tms-recovery',content);}catch{setStatus('当前课件较大，请保存 .tms 文件保留内容');}},600);return()=>clearTimeout(t);},[deck]);
 useEffect(()=>{if(editing&&editor.current){selectionRange.current=null;textStart.current=structuredClone(deckRef.current);editor.current.innerHTML=active?.html??'';editor.current.focus();}},[editing]);
 useEffect(()=>{if(!isTauri())return;const stops: (()=>void)[]=[];let disposed=false;const own=(f:()=>void)=>disposed?f():stops.push(f);
 void listen<{content:string;path:string}>('slides-file',e=>load(e.payload.content,e.payload.path)).then(own);
 void listen<string>('slides-error',e=>setError(e.payload)).then(own);
 void listen<keyof typeof actions>('slides-action',event=>{
  if(Object.hasOwn(actionsRef.current,event.payload))void actionsRef.current[event.payload]();
 }).then(own);
 void invoke<{content:string;path:string}|null>('slides_ready').then(async f=>{if(f)await load(f.content,f.path);else{const before=deckRef.current;try{const recovered=await invoke<string|null>('slides_recover');if(recovered&&deckRef.current===before){await load(recovered,null,true);saved.current='';setStatus('已恢复上次课件，请保存 .tms 文件');}}catch(e){report(e);}}recoveryReady.current=true;}).catch(report);
 void getCurrentWindow().onCloseRequested(closeHandler({dirty:()=>JSON.stringify(deckRef.current)!==saved.current,confirm:()=>confirmDialog('课件尚未保存到 .tms 文件。关闭后保留自动恢复副本，仍要关闭吗？',{title:'关闭 TranMathSlides',kind:'warning',okLabel:'关闭窗口',cancelLabel:'继续编辑'}),flush:async()=>{if(!recoveryReady.current)return;const content=JSON.stringify(deckRef.current);recoveryQueue.current=recoveryQueue.current.catch(()=>{}).then(()=>invoke('slides_recover_save',{content}));await recoveryQueue.current;},error:e=>setError(`关闭前保留恢复副本失败，请先保存课件：${String(e)}`)})).then(own).catch(report);
 return()=>{disposed=true;stops.forEach(f=>f());};},[load]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if((e.target as HTMLElement).closest('.tms-inline-board'))return;const typing=(e.target as HTMLElement).closest('input,textarea,[contenteditable=true]');const cmd=e.ctrlKey||e.metaKey;
 if(cmd&&e.key.toLowerCase()==='s'){e.preventDefault();void save(e.shiftKey);return;}if(cmd&&e.key.toLowerCase()==='o'){e.preventDefault();void open();return;}if(typing)return;
 if(cmd&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();}
 if(cmd&&e.key.toLowerCase()==='c'){clipboard.current={slideId:s.id,items:structuredClone(s.items.filter(i=>selected.includes(i.id)))};e.preventDefault();}
 if(cmd&&['v','d'].includes(e.key.toLowerCase())){e.preventDefault();const duplicate=e.key.toLowerCase()==='d',src=duplicate?s.items.filter(i=>selected.includes(i.id)):clipboard.current.items;const copies=pastedItems(src,clipboard.current.slideId,s.id,duplicate);update({...deck,slides:deck.slides.map((s,n)=>n===page?{...s,items:[...s.items,...copies]}:s)});select(copies.map(i=>i.id));}
 if(['Delete','Backspace'].includes(e.key)){e.preventDefault();update({...deck,slides:deck.slides.map((s,n)=>n===page?{...s,items:s.items.filter(i=>!selected.includes(i.id))}:s)});select([]);}
 const delta:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};if(delta[e.key]){e.preventDefault();const [x,y]=delta[e.key],n=e.shiftKey?10:1;update({...deck,slides:deck.slides.map((s,nPage)=>nPage===page?{...s,items:s.items.map(i=>selected.includes(i.id)?{...i,x:i.x+x*n,y:i.y+y*n}:i)}:s)});}
 if(e.key==='Escape'){edit(null);editBoard(null);setTableEditing(null);select([]);}if(e.key==='F5'){e.preventDefault();preview();}
 };window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);});
 const drag=(e:React.PointerEvent,i:Item,handle?:string)=>{if(i.locked||editing===i.id||board===i.id||tableEditing===i.id)return;e.preventDefault();e.stopPropagation();commit();const groupIds=i.group?s.items.filter(o=>o.group===i.group).map(o=>o.id):[i.id];const ids=selected.includes(i.id)?[...new Set([...selected,...groupIds])]:e.shiftKey?[...new Set([...selected,...groupIds])]:groupIds;select(ids);const original=deckRef.current;gesture.current=original;const x=e.clientX,y=e.clientY;
 const move=(ev:PointerEvent)=>{let dx=(ev.clientX-x)/zoom,dy=(ev.clientY-y)/zoom;if(!ev.altKey&&!handle){const snapped=snapMove(original.slides[page].items,ids,original.width,original.height,dx,dy,6/zoom);dx=snapped.dx;dy=snapped.dy;setGuides(snapped.guides);}else setGuides([]);
 update({...original,slides:original.slides.map((s,n)=>n===page?{...s,items:s.items.map(o=>{if(!ids.includes(o.id))return o;if(handle){const left=handle.includes('w'),top=handle.includes('n'),w=Math.max(30,o.w+(left?-dx:dx)),h=Math.max(24,o.h+(top?-dy:dy));return {...o,x:left?o.x+o.w-w:o.x,y:top?o.y+o.h-h:o.y,w,h};}return {...o,x:o.x+dx,y:o.y+dy};})}:s)},false);};
 const up=()=>{setGuides([]);window.removeEventListener('pointercancel',up);window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);if(gesture.current&&gesture.current!==deckRef.current){history.current.push(gesture.current);future.current=[];}gesture.current=null;};window.addEventListener('pointermove',move);window.addEventListener('pointerup',up,{once:true});window.addEventListener('pointercancel',up,{once:true});};
 const restoreRange=()=>{editor.current?.focus();if(selectionRange.current){const selection=getSelection();selection?.removeAllRanges();selection?.addRange(selectionRange.current);}};
 const format=(command:string,value?:string)=>{restoreRange();document.execCommand(command,false,value);if(editing&&editor.current)patch(editing,{html:sanitize(editor.current.innerHTML)},false);};
 useEffect(()=>{const capture=()=>{const selection=getSelection();if(selection?.rangeCount&&editor.current?.contains(selection.anchorNode))selectionRange.current=selection.getRangeAt(0).cloneRange();};document.addEventListener('selectionchange',capture);return()=>document.removeEventListener('selectionchange',capture);},[]);
 useEffect(()=>{setFontInput(active?.fontFamily??defaultTextFont);},[active?.id,active?.fontFamily]);
 const applyFont=(font:string)=>{if(!font.trim())return;const range=selectionRange.current;
 if(editing&&range&&!range.collapsed&&editor.current?.contains(range.commonAncestorContainer)){format('fontName',textFont(font));return;}
 const current=deckRef.current;
 const next={...current,slides:current.slides.map((s,n)=>n===page?{...s,items:s.items.map(i=>selected.includes(i.id)?{...i,fontFamily:font,visual:undefined,...(i.office?{office:{...i.office,mode:'editable' as const}}:{}),html:i.html?clearFontOverrides(i.html):i.html,rows:i.rows?.map(r=>r.map(clearFontOverrides))}:i)}:s)};
 if(editing&&editor.current)editor.current.innerHTML=clearFontOverrides(editor.current.innerHTML);
 update(next);setFontInput(font);
 };
 const align=(axis:'left'|'center'|'right'|'top'|'middle'|'bottom')=>{const targets=s.items.filter(i=>selected.includes(i.id));if(!targets.length)return;const minX=Math.min(...targets.map(i=>i.x)),maxX=Math.max(...targets.map(i=>i.x+i.w)),minY=Math.min(...targets.map(i=>i.y)),maxY=Math.max(...targets.map(i=>i.y+i.h));update({...deck,slides:deck.slides.map((s,n)=>n===page?{...s,items:s.items.map(i=>!selected.includes(i.id)?i:{...i,x:axis==='left'?minX:axis==='right'?maxX-i.w:axis==='center'?(minX+maxX-i.w)/2:i.x,y:axis==='top'?minY:axis==='bottom'?maxY-i.h:axis==='middle'?(minY+maxY-i.h)/2:i.y})}:s)});};
 return <div className="tms-app" onDragOver={e=>{e.preventDefault();}} onDrop={e=>{e.preventDefault();if(e.dataTransfer.files[0])void importFile(e.dataTransfer.files[0]);}}>
 <ShareDialog request={sharing} close={()=>setSharing(null)} />
 <header><strong>MathSlides</strong><input aria-label="课件名称" value={deck.title} onChange={e=>update({...deck,title:e.target.value})}/>
 <CloudDocuments base={cloudBase} setBase={bindCloud} saved={savedToCloud} disabled={importing}
   snapshot={async()=>{commit();await settleBoards();return {title:deckRef.current.title,content:JSON.stringify(deckRef.current)};}}
   load={async content=>!!await load(content)} />
 {isTauri()&&<>
   <button onClick={()=>setSharing({title:deck.title,content:async()=>{commit();await settleBoards();return JSON.stringify(deckRef.current);}})}>分享课件</button>
   <ShareInbox destinations={["下载到本地","保存到云端"]} receive={async(_note,content,destination)=>{
     const next=parseDeck(content);
     return destination===0 ? !!await saveFile(next.title,content,'tms',null)
       : !!(await saveCloudDocument(next.title,content,null)).version;
   }} />
 </>}
 {!isTauri()&&<><button onClick={actions.new}>新建</button><button onClick={actions.open}>打开 .tms</button>
 <button onClick={actions.save}>保存</button><button onClick={actions['save-as']}>另存为</button>
 <button disabled={importing} onClick={actions['import-pptx']}>导入 PPTX</button>
 <button onClick={actions['export-html']}>导出离线演示</button><button onClick={actions.play}>放映 / PDF</button></>}
 </header>
 <div className="tms-toolbar"><button onClick={undo} disabled={!history.current.length}>撤销</button><button onClick={redo} disabled={!future.current.length}>重做</button>
 {!isTauri()&&<><button onClick={actions.text}>文本框</button><button onClick={actions.table}>表格</button>
 <button onClick={actions.image}>图片</button><select aria-label="插入形状" value="" onChange={e=>{const action=e.target.value;if(action==='rectangle'||action==='ellipse'||action==='line')actions[action]();}}>
 <option value="">形状</option><option value="rectangle">矩形</option><option value="ellipse">椭圆</option><option value="line">直线</option></select>
 <button onClick={actions.board}>MathDraw 画板</button><button onClick={actions['import-board']}>导入画板</button></>}
 <FontPicker value={fontInput} disabled={!s.items.some(i=>selected.includes(i.id)&&['text','table'].includes(i.kind))} onSelect={font=>{setFontInput(font);applyFont(font);}}/><input aria-label="字号" type="number" min="6" max="300" value={active?.fontSize??32} onChange={e=>{const n=Number(e.target.value);if(n>=6&&n<=300){if(editing){restoreRange();const range=getSelection()?.rangeCount?getSelection()!.getRangeAt(0):null;if(range&&!range.collapsed){const span=document.createElement('span');span.style.fontSize=n+'px';span.append(range.extractContents());range.insertNode(span);patch(editing,{html:sanitize(editor.current!.innerHTML)},false);}else patchSelected({fontSize:n});}else patchSelected({fontSize:n});}}}/>
 {(['bold','italic','underline'] as const).map((key,n)=><button key={key} onMouseDown={e=>e.preventDefault()} className={active?.[key]?'active':''} onClick={()=>editing?format(key):patchSelected({[key]:!active?.[key]})}>{['B','I','U'][n]}</button>)}<input aria-label="文字颜色" type="color" value={active?.color??'#162d27'} onChange={e=>editing?format('foreColor',e.target.value):patchSelected({color:e.target.value})}/><button onMouseDown={e=>e.preventDefault()} onClick={()=>{if(editing)format('insertText','$\\dfrac{a}{b}$');else add('text',{html:'$\\dfrac{a}{b}$'});}}>公式</button></div>
 <main><aside className="tms-pages">{deck.slides.map((sl,n)=><button key={sl.id} className={n===page?'active':''} onClick={()=>{commit();setPage(n);select([]);editBoard(null);}} draggable onDragStart={e=>e.dataTransfer.setData('tms-slide',String(n))} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.stopPropagation();const from=Number(e.dataTransfer.getData('tms-slide'));if(!Number.isInteger(from))return;const slides=[...deck.slides],moved=slides.splice(from,1)[0];slides.splice(n,0,moved);update({...deck,slides});setPage(n);}}><span>{n+1}</span><div className="tms-thumbnail" style={{background:sl.background}}>{sl.items.slice(0,3).map(i=><div key={i.id}>{i.kind==='text'?i.html?.replace(/<[^>]*>/g,'').slice(0,40):i.kind==='drawing'?'◈ Mathdraw':i.kind==='table'?'▦ 表格':'▧'}</div>)}</div></button>)}<button onClick={()=>{commit();const slides=[...deck.slides];slides.splice(page+1,0,slide());update({...deckRef.current,slides});setPage(page+1);select([]);}}>＋ 新建页面</button><button onClick={()=>{const copy=structuredClone(s);copy.id=uid();copy.items=copy.items.map(i=>({...i,id:uid()}));const slides=[...deck.slides];slides.splice(page+1,0,copy);update({...deck,slides});setPage(page+1);}}>复制页面</button><button disabled={deck.slides.length===1} onClick={()=>{update({...deck,slides:deck.slides.filter((_,n)=>n!==page)});setPage(Math.max(0,page-1));}}>删除页面</button></aside>
 <div className="tms-center"><div className="tms-canvas-space"><div style={{width:deck.width*zoom,height:deck.height*zoom,margin:'auto'}}><div ref={stage} className="tms-stage" style={{width:deck.width,height:deck.height,background:s.background,transform:`scale(${zoom})`}} onPointerDown={e=>{if(e.target===stage.current){commit();select([]);editBoard(null);setTableEditing(null);}}}>{s.items.map(i=><div key={i.id} data-tms-id={i.id} className={`tms-item ${selected.includes(i.id)?'selected':''}`} style={{pointerEvents:i.locked?'none':undefined,left:i.x,top:i.y,width:i.w,height:i.h,transform:i.rotation?`rotate(${i.rotation}deg)`:undefined}} onPointerDown={e=>drag(e,i)} onDoubleClick={e=>{e.stopPropagation();select([i.id]);if(i.kind==='text'){if(i.office)patch(i.id,{visual:undefined,office:{...i.office,mode:'editable'}});edit(i.id);}if(i.kind==='table')setTableEditing(i.id);if(i.kind==='drawing')editBoard(i.id);}}>
 {tableEditing===i.id&&i.tableLayout?<TableEditor item={i} onCell={(y,x,html)=>patch(i.id,{rows:i.rows!.map((r,yy)=>r.map((v,xx)=>xx===x&&yy===y?html:v))})}/>:tableEditing===i.id?<table className="tms-table-editor" style={{fontSize:i.fontSize,fontFamily:textFont(i.fontFamily),color:i.color}} onPointerDown={e=>e.stopPropagation()}><tbody>{i.rows!.map((r,y)=><tr key={y}>{r.map((c,x)=><td key={x} style={{border:`1px solid ${i.stroke}`}}><div contentEditable suppressContentEditableWarning dangerouslySetInnerHTML={{__html:sanitize(c)}} onBlur={e=>patch(i.id,{rows:i.rows!.map((r,yy)=>r.map((v,xx)=>xx===x&&yy===y?sanitize(e.currentTarget.innerHTML):v))})} onPaste={e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'));}}/></td>)}</tr>)}</tbody></table>:editing===i.id?<div ref={editor} className="tms-text-editor" contentEditable suppressContentEditableWarning style={{fontFamily:textFont(i.fontFamily),fontSize:i.fontSize,color:i.color,fontWeight:i.bold?'bold':'normal',fontStyle:i.italic?'italic':'normal',textDecoration:i.underline?'underline':'none'}} onPointerDown={e=>e.stopPropagation()} onInput={()=>{if(editor.current)patch(i.id,{html:sanitize(editor.current.innerHTML),visual:undefined,h:Math.max(i.h,editor.current.scrollHeight)},false);}} onPaste={e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'));}}/>:<Content item={i} interactive={board===i.id} onChange={(next,record)=>patch(i.id,next,record??false)}/>}
 {selected.includes(i.id)&&editing!==i.id&&board!==i.id&&tableEditing!==i.id&&['nw','ne','sw','se'].map(h=><span key={h} className={`tms-handle ${h}`} onPointerDown={e=>drag(e,i,h)}/>)}
 </div>)}{guides.map(g=><div key={g.axis} className={`tms-guide ${g.axis==='x'?'vertical':'horizontal'}`} style={g.axis==='x'?{left:g.position}:{top:g.position}}/>)}</div></div></div><footer>{importReport.length>0&&<button onClick={()=>setShowImportReport(v=>!v)}>导入报告</button>}<span>{status||'单击选择 · 双击编辑 · Shift 多选 · 自动对齐吸附，Alt 自由拖动'}</span><input aria-label="缩放" type="range" min=".25" max="1.2" step=".05" value={zoom} onChange={e=>setZoom(Number(e.target.value))}/><span>{Math.round(zoom*100)}%</span></footer><textarea className="tms-notes" placeholder="本页演讲备注（不会显示在放映中）" value={s.notes} onChange={e=>update({...deck,slides:deck.slides.map((s,n)=>n===page?{...s,notes:e.target.value}:s)})}/></div>
 <aside className="tms-properties"><h3>{active?'对象属性':'页面'}</h3>{active?<><label>X <input type="number" value={Math.round(active.x)} onChange={e=>patchSelected({x:Number(e.target.value)})}/></label><label>Y <input type="number" value={Math.round(active.y)} onChange={e=>patchSelected({y:Number(e.target.value)})}/></label><label>宽 <input type="number" min="30" value={Math.round(active.w)} onChange={e=>patchSelected({w:Math.max(30,Number(e.target.value))})}/></label><label>高 <input type="number" min="24" value={Math.round(active.h)} onChange={e=>patchSelected({h:Math.max(24,Number(e.target.value))})}/></label><label>填充 <input type="color" value={active.fill==='transparent'?'#ffffff':active.fill} onChange={e=>patchSelected({fill:e.target.value})}/></label><label>边框 <input type="color" value={active.stroke} onChange={e=>patchSelected({stroke:e.target.value})}/></label><div className="tms-align">{(['left','center','right','top','middle','bottom'] as const).map((a,n)=><button key={a} onClick={()=>align(a)}>{['左对齐','水平居中','右对齐','顶对齐','垂直居中','底对齐'][n]}</button>)}</div><button onClick={()=>{const group=uid();update({...deck,slides:deck.slides.map((s,n)=>n===page?{...s,items:s.items.map(i=>selected.includes(i.id)?{...i,group}:i)}:s)});}}>组合所选</button><button onClick={()=>patchSelected({group:undefined})}>取消组合</button><button onClick={()=>{const items=[...s.items.filter(i=>!selected.includes(i.id)),...s.items.filter(i=>selected.includes(i.id))];update({...deck,slides:deck.slides.map((s,n)=>n===page?{...s,items}:s)});}}>置于顶层</button><button onClick={()=>{const items=[...s.items.filter(i=>selected.includes(i.id)),...s.items.filter(i=>!selected.includes(i.id))];update({...deck,slides:deck.slides.map((s,n)=>n===page?{...s,items}:s)});}}>置于底层</button><label><input type="checkbox" checked={!!active.reveal} onChange={e=>patchSelected({reveal:e.target.checked})}/>放映时点击出现</label>
 {active.kind==='text'&&<>{active.office&&<div className="tms-office-source"><p>嵌入 Word：{active.office.equations} 个可编辑公式{active.office.mode==='preview'?' · 只读原稿预览':' · 可编辑文本与公式'}</p><button onClick={()=>patch(active.id,{visual:undefined,office:{...active.office!,mode:'editable'}})}>编辑文字与公式</button>{active.office.preview&&<button onClick={()=>{commit();patch(active.id,{visual:active.office!.preview,office:{...active.office!,mode:'preview'}});}}>查看原稿预览（只读）</button>}{active.office.issues.length>0&&<p>部分旧公式暂未转换，原稿外观仍保留。请在修改前核对。</p>}</div>}<p>文字内用 $…$ 输入公式。下方实时预览：</p><div className="tms-live-preview" style={{fontSize:active.fontSize,color:active.color,fontFamily:textFont(active.fontFamily)}}><Rich html={active.html??''} size={active.fontSize}/></div></>}
 {active.kind==='drawing'&&<><button onClick={()=>editBoard(board?null:active.id)}>{board?'结束画板交互':'进入画板交互'}</button><button disabled={!!drawingEditor} onClick={()=>setDrawingEditor(active.id)}>完整编辑画板</button><p>复用 Mathdraw 的拖点、参数滑块和两条视角控制条；完整编辑操作作用于嵌入副本。</p></>}
 {active.kind==='table'&&<><button onClick={()=>patch(active.id,{rows:[...active.rows!,Array(active.rows![0].length).fill('')]})}>增加行</button><button onClick={()=>patch(active.id,{rows:active.rows!.map(r=>[...r,''])})}>增加列</button><button disabled={active.rows!.length<=1} onClick={()=>patch(active.id,{rows:active.rows!.slice(0,-1)})}>删除末行</button><button disabled={active.rows![0].length<=1} onClick={()=>patch(active.id,{rows:active.rows!.map(r=>r.slice(0,-1))})}>删除末列</button>{active.rows!.map((r,y)=><div key={y}>{r.map((c,x)=><input key={x} aria-label={`第${y+1}行第${x+1}列`} value={c} onChange={e=>patch(active.id,{rows:active.rows!.map((r,yy)=>r.map((v,xx)=>xx===x&&yy===y?e.target.value:v))})}/>)}</div>)}</>}
 </>:<label>页面背景 <input type="color" value={s.background} onChange={e=>update({...deck,slides:deck.slides.map((s,n)=>n===page?{...s,background:e.target.value}:s)})}/></label>}</aside></main>
 {drawingEditor&&<ToolWindow key={drawingEditor} layout="workspace" title="编辑嵌入的 Mathdraw 画板" onClose={()=>setDrawingEditor(null)}>
   <Suspense fallback={<div className="tms-error">正在打开画板…</div>}>
     {deck.slides.some(slide=>slide.items.some(item=>item.id===drawingEditor&&item.drawing)) ? <DrawingEditor
       initial={deck.slides.flatMap(slide=>slide.items).find(item=>item.id===drawingEditor)!.drawing!}
       close={()=>setDrawingEditor(null)}
       save={drawing=>{
         update({...deckRef.current,slides:deckRef.current.slides.map(slide=>({...slide,items:slide.items.map(item=>item.id===drawingEditor?{...item,drawing}:item)}))});
         setDrawingEditor(null);
       }}/> : <p className="tms-error">原画板已从课件移除。</p>}
   </Suspense>
 </ToolWindow>}
 {showImportReport&&<ToolWindow title="PPTX 导入报告" onClose={()=>setShowImportReport(false)}>
   <div className="tms-import-report"><button onClick={()=>setShowImportReport(false)}>关闭</button><h3>PPTX 导入报告</h3>{importReport.map((w,n)=><p key={n}>{w}</p>)}</div>
 </ToolWindow>}
 {error&&<div role="alert" className="tms-error">{error}<button onClick={()=>setError('')}>关闭</button></div>}<input ref={file} type="file" hidden onChange={e=>{if(e.target.files?.[0])void importFile(e.target.files[0]);e.target.value='';}}/>
 </div>;
}
