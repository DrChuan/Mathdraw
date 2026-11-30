import {newDeck,slide,item,sanitize,uid,type Deck,type Item} from './model';
import {importedMath} from './mathText';
import {fitOfficeText} from './fitOfficeText';
import {embeddedWord} from './officeWord';
import {officeImage} from './officeImages';
import {all as descendants,first,child,attr,parseXml as xml} from './officeXml';
import {textFont,primaryFontSize} from './typography';
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
// Read central-directory entries instead of trusting ZIP local-header sizes.
export async function unzip(buffer:ArrayBuffer){
 const data=new Uint8Array(buffer),v=new DataView(buffer),files=new Map<string,Uint8Array>();let eocd=-1,total=0;
 for(let p=data.length-22;p>=Math.max(0,data.length-65557);p--)if(v.getUint32(p,true)===0x06054b50){eocd=p;break;}
 if(eocd<0)throw Error('PPTX 压缩包损坏');let p=v.getUint32(eocd+16,true);const count=v.getUint16(eocd+10,true);if(count>10000)throw Error('PPTX 包含过多文件');
 for(let n=0;n<count;n++){
 if(p+46>data.length||v.getUint32(p,true)!==0x02014b50)throw Error('PPTX 文件目录损坏');
 const flags=v.getUint16(p+8,true),method=v.getUint16(p+10,true),packed=v.getUint32(p+20,true),size=v.getUint32(p+24,true),len=v.getUint16(p+28,true),extra=v.getUint16(p+30,true),comment=v.getUint16(p+32,true),offset=v.getUint32(p+42,true),name=new TextDecoder().decode(data.slice(p+46,p+46+len));p+=46+len+extra+comment;
 total+=size;if(total>250*1024*1024||size>50*1024*1024)throw Error('PPTX 解压后过大');if(flags&1)throw Error('不支持加密 PPTX');
 if(offset+30>data.length||v.getUint32(offset,true)!==0x04034b50)throw Error('PPTX 文件条目损坏');const start=offset+30+v.getUint16(offset+26,true)+v.getUint16(offset+28,true);if(start+packed>data.length)throw Error('PPTX 数据不完整');
 const bytes=data.slice(start,start+packed);let out=bytes;
 if(method===8){try{const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));const reader=stream.getReader(),chunks:Uint8Array[]=[];let length=0;while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>size||length>50*1024*1024){await reader.cancel();throw Error('解压数据超出声明大小');}chunks.push(value);}out=new Uint8Array(length);let at=0;for(const chunk of chunks){out.set(chunk,at);at+=chunk.length;}}catch{throw Error('PPTX 解压失败，请使用新版系统或浏览器');}}else if(method!==0)throw Error('不支持此 PPTX 压缩方式');
 if(out.length!==size)throw Error('PPTX 文件大小校验失败');files.set(name,out);
 }return files;
}
function resolve(base:string,target:string){const parts=(target.startsWith('/')?target.slice(1):base+'/'+target).split('/'),out:string[]=[];for(const p of parts){if(p==='..')out.pop();else if(p&&p!=='.')out.push(p);}return out.join('/');}
function relationships(files:Map<string,Uint8Array>,path:string){const at=path.lastIndexOf('/'),r=files.get(path.slice(0,at)+'/_rels/'+path.slice(at+1)+'.rels'),result=new Map<string,string>();if(r)for(const e of descendants(xml(r),'Relationship'))if(attr(e,'TargetMode')!=='External')result.set(attr(e,'Id'),resolve(path.slice(0,at),attr(e,'Target')));return result;}
/** Choose one compatibility branch. Importing both duplicates OLE pictures. */
function compatibility(doc:Document){for(const node of [...descendants(doc,'AlternateContent')].reverse()){const fallback=child(node,'Fallback'),choice=child(node,'Choice'),use=fallback??choice;if(use)node.replaceWith(...Array.from(use.childNodes));}}
const themeName=(n:string,theme:Document|undefined)=>{if(!n.startsWith('+'))return n;const set=theme&&first(theme,n.startsWith('+mj')?'majorFont':'minorFont'),font=set&&first(set,n.endsWith('-ea')?'ea':'latin');return attr(font,'typeface',n.endsWith('-ea')?'宋体':'Arial')||'宋体';};
function color(node:Element|undefined,theme:Document|undefined,fallback='transparent'):string{
 if(!node)return fallback;const srgb=first(node,'srgbClr');if(srgb)return '#'+attr(srgb,'val');const sys=first(node,'sysClr');if(sys)return '#'+attr(sys,'lastClr','000000');const scheme=first(node,'schemeClr');if(scheme&&theme){const name=attr(scheme,'val'),map:Record<string,string>={bg1:'lt1',bg2:'lt2',tx1:'dk1',tx2:'dk2'},target=first(theme,'clrScheme'),entry=target&&child(target,map[name]??name);if(entry)return color(entry,undefined,fallback);}return fallback;
}
function textHtml(node:Element,point:number,theme:Document|undefined,inheritedStyles:Element[]=[]){
 const body=first(node,'txBody')??node,list=child(body,'lstStyle');
 return Array.from(body.children).filter(p=>p.localName==='p').map(p=>{
 const pp=child(p,'pPr'),level=Number(attr(pp,'lvl','0'))+1,levelProps=child(list,`lvl${level}pPr`),defaults=[...inheritedStyles.flatMap(style=>[child(child(style,'defPPr'),'defRPr'),child(child(style,`lvl${level}pPr`),'defRPr')]),child(levelProps,'defRPr'),child(pp,'defRPr')];
 const fontRef=child(child(node,'style'),'fontRef');
 const styleFor=(r:Element)=>{const props=[...defaults,fontRef?(()=>{const pr=node.ownerDocument.createElementNS('http://schemas.openxmlformats.org/drawingml/2006/main','a:defRPr'),fill=node.ownerDocument.createElementNS('http://schemas.openxmlformats.org/drawingml/2006/main','a:solidFill');for(const n of Array.from(fontRef.children))fill.append(n.cloneNode(true));pr.append(fill);return pr;})():undefined,child(r,'rPr')].filter((e):e is Element=>!!e);const values:Record<string,string>={};if(fontRef)values.color=color(fontRef,theme,'#000000');for(const pr of props){const sz=attr(pr,'sz');if(sz)values['font-size']=`${Number(sz)/100*point}px`;if(pr.hasAttribute('b'))values['font-weight']=attr(pr,'b')==='1'?'bold':'normal';if(pr.hasAttribute('i'))values['font-style']=attr(pr,'i')==='1'?'italic':'normal';if(pr.hasAttribute('u'))values['text-decoration']=attr(pr,'u')==='none'?'none':'underline';const latin=themeName(attr(child(pr,'latin'),'typeface'),theme),east=themeName(attr(child(pr,'ea'),'typeface'),theme);const fonts=[...new Set([latin,east].filter(Boolean))];if(fonts.length)values['font-family']=fonts.map(textFont).join(',');if(child(pr,'solidFill'))values.color=color(child(pr,'solidFill'),theme,'#000000');const baseline=Number(attr(pr,'baseline','0'));if(baseline)values['vertical-align']=baseline>0?'super':'sub';}return Object.entries(values).map(([k,v])=>`${k}:${v}`).join(';');};
 const align=attr(pp,'algn',attr(levelProps,'algn','l')),line=child(pp,'lnSpc')??child(levelProps,'lnSpc'),pct=child(line,'spcPct'),pts=child(line,'spcPts');const css=[`text-align:${({ctr:'center',r:'right',just:'justify'} as Record<string,string>)[align]??'left'}`,`line-height:${pct?Number(attr(pct,'val'))/100000:pts?Number(attr(pts,'val'))/100*point+'px':'1.15'}`];
 for(const [tag,key] of [['spcBef','margin-top'],['spcAft','margin-bottom']]){const sp=child(child(pp,tag),'spcPts');if(sp)css.push(`${key}:${Number(attr(sp,'val'))/100*point}px`);}
 const html=Array.from(p.children).map(r=>{if(r.localName==='br')return '<br>';if(!['r','fld'].includes(r.localName))return '';return `<span style="${esc(styleFor(r))}">${esc(first(r,'t')?.textContent??'')}</span>`;}).join('');return importedMath(`<div style="${css.join(';')}">${html||'<br>'}</div>`);
 }).join('');
}
export async function importPptx(file:File,onProgress?:(page:number,total:number)=>void):Promise<{deck:Deck;warnings:string[]}>{
 const files=await unzip(await file.arrayBuffer()),deck=newDeck();deck.title=file.name.replace(/\.pptx$/i,'');deck.slides=[];
 const presentation=xml(files.get('ppt/presentation.xml')),size=first(presentation,'sldSz'),cx=Number(attr(size,'cx','12192000')),cy=Number(attr(size,'cy','6858000'));deck.height=Math.round(1280*cy/cx);const unit=1280/cx,point=12700*unit,rels=relationships(files,'ppt/presentation.xml'),warnings=new Set<string>(),theme=files.has('ppt/theme/theme1.xml')?xml(files.get('ppt/theme/theme1.xml')):undefined;
 const imageCache=new Map<string,Promise<string>>();let restoredObjects=0,restoredEquations=0;
 const slideIds=descendants(presentation,'sldId');
 for(const [slideIndex,sid] of slideIds.entries()){onProgress?.(slideIndex+1,slideIds.length);await new Promise<void>(resolve=>setTimeout(resolve,0));
 const path=rels.get(sid.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')??attr(sid,'r:id'));if(!path)continue;const doc=xml(files.get(path));compatibility(doc);const r=relationships(files,path),s=slide(),layoutPath=[...r.values()].find(p=>/slideLayouts\/slideLayout\d+\.xml$/.test(p)),layout=layoutPath&&files.get(layoutPath)?xml(files.get(layoutPath)):undefined,lr=layoutPath?relationships(files,layoutPath):new Map<string,string>(),masterPath=[...lr.values()].find(p=>/slideMasters\/slideMaster\d+\.xml$/.test(p)),master=masterPath&&files.get(masterPath)?xml(files.get(masterPath)):undefined;
 const bg=first(doc,'bg')??(layout&&first(layout,'bg'))??(master&&first(master,'bg'));s.background=color(bg,theme,'#ffffff');
 const bgBlip=bg&&first(bg,'blip');if(bgBlip){const owner=first(doc,'bg')?r:layout&&first(layout,'bg')?lr:relationships(files,masterPath!),target=owner.get(attr(bgBlip,'embed')),bytes=target&&files.get(target);if(bytes&&target)try{const image=item('image');image.x=0;image.y=0;image.w=deck.width;image.h=deck.height;image.src=await officeImage(bytes,target,deck.width,deck.height);image.locked=true;image.imageMode=first(bg!,'tile')?'tile':'stretch';s.items.push(image);}catch(e){warnings.add(`背景图未导入：${String(e)}`);}}

 const flattened:{node:Element;sx:number;sy:number;ox:number;oy:number;group?:string;background:boolean;rels:Map<string,string>}[]=[];
 const flatten=(parent:Element,links:Map<string,string>,sx=1,sy=1,ox=0,oy=0,group?:string,background=false)=>{for(const node of Array.from(parent.children)){
 if(background&&first(node,'ph'))continue;
 if(node.localName!=='grpSp'){flattened.push({node,sx,sy,ox,oy,group,background,rels:links});continue;}const transform=child(child(node,'grpSpPr'),'xfrm'),off=child(transform,'off'),ext=child(transform,'ext'),chOff=child(transform,'chOff'),chExt=child(transform,'chExt'),x=Number(attr(off,'x','0')),y=Number(attr(off,'y','0')),gx=Number(attr(ext,'cx','1'))/Math.max(1,Number(attr(chExt,'cx','1'))),gy=Number(attr(ext,'cy','1'))/Math.max(1,Number(attr(chExt,'cy','1')));flatten(node,links,sx*gx,sy*gy,ox+sx*(x-gx*Number(attr(chOff,'x','0'))),oy+sy*(y-gy*Number(attr(chOff,'y','0'))),group??uid(),background);
 }};
 if(master&&attr(doc.documentElement,'showMasterSp')!=='0'){compatibility(master);const tree=first(master,'spTree');if(tree)flatten(tree,relationships(files,masterPath!),1,1,0,0,undefined,true);}
 if(layout){compatibility(layout);const tree=first(layout,'spTree');if(tree)flatten(tree,lr,1,1,0,0,undefined,true);}
 const tree=first(doc,'spTree');if(tree)flatten(tree,r);
 for(const {node,sx,sy,ox,oy,group,background,rels:links} of flattened){
 if(!['sp','pic','graphicFrame','cxnSp'].includes(node.localName))continue;
 const table=first(node,'tbl'),ole=first(node,'oleObj'),kind=node.localName==='pic'?'image':table?'table':ole?'text':first(node,'txBody')&&descendants(first(node,'txBody'),'t').some(t=>!!t.textContent?.trim())?'text':'shape',i:Item=item(kind);
 const ph=first(node,'ph'),inherited=layout&&ph?descendants(layout,'sp').find(sp=>{const q=first(sp,'ph');return q&&attr(ph,'idx','0')===attr(q,'idx','0');}):undefined;
 const props=child(node,'spPr'),xfrm=child(node,'xfrm')??child(props,'xfrm')??(inherited&&first(inherited,'xfrm'))??first(node,'xfrm'),off=child(xfrm,'off'),ext=child(xfrm,'ext');
 i.x=(Number(attr(off,'x','0'))*sx+ox)*unit;i.y=(Number(attr(off,'y','0'))*sy+oy)*unit;i.w=Math.max(1,Number(attr(ext,'cx','3800000'))*unit*Math.abs(sx));i.h=Math.max(1,Number(attr(ext,'cy','950000'))*unit*Math.abs(sy));i.color='#000000';i.group=group;i.locked=background;i.rotation=Number(attr(xfrm,'rot','0'))/60000;
 const fill=child(props,'solidFill'),ln=child(props,'ln');i.fill=color(fill,theme);i.stroke=child(ln,'noFill')||!ln?'none':color(ln,theme,'#000000');
 if(kind==='text'&&!ole){const inheritedStyles=[first(presentation,'defaultTextStyle'),ph&&master?first(master,['title','ctrTitle'].includes(attr(ph,'type'))?'titleStyle':'bodyStyle'):undefined,inherited&&first(inherited,'lstStyle')].filter((e):e is Element=>!!e);i.html=sanitize(textHtml(node,point*Math.abs(sy),theme,inheritedStyles));i.fontSize=primaryFontSize(i.html,24*point);const body=first(node,'bodyPr');i.padding=[Number(attr(body,'tIns','45720'))*unit,Number(attr(body,'rIns','91440'))*unit,Number(attr(body,'bIns','45720'))*unit,Number(attr(body,'lIns','91440'))*unit];i.wrap=attr(body,'wrap')!=='none';i.verticalAlign=({ctr:'center',b:'bottom'} as Record<string,string>)[attr(body,'anchor')] as Item['verticalAlign']??'top';}
 if(kind==='table'){
 const trs=Array.from(table!.children).filter(e=>e.localName==='tr');i.rows=trs.map(tr=>Array.from(tr.children).filter(e=>e.localName==='tc').map(tc=>sanitize(textHtml(first(tc,'txBody')??tc,point*Math.abs(sy),theme))));i.fontSize=20*point;i.stroke='#000000';
 i.tableLayout={columns:descendants(child(table!,'tblGrid')!,'gridCol').map(c=>Number(attr(c,'w','1'))),rows:trs.map(tr=>Number(attr(tr,'h','0'))*unit*Math.abs(sy)),cells:trs.map(tr=>Array.from(tr.children).filter(e=>e.localName==='tc').map(tc=>{const pr=child(tc,'tcPr');return {rowSpan:Number(attr(tc,'rowSpan','1')),colSpan:Number(attr(tc,'gridSpan','1')),hidden:attr(tc,'hMerge')==='1'||attr(tc,'vMerge')==='1',padding:[Number(attr(pr,'marT','45720'))*unit,Number(attr(pr,'marR','91440'))*unit,Number(attr(pr,'marB','45720'))*unit,Number(attr(pr,'marL','91440'))*unit] as [number,number,number,number],verticalAlign:({ctr:'center',b:'bottom'} as Record<string,'center'|'bottom'>)[attr(pr,'anchor')]??'top',fill:color(child(pr,'solidFill'),theme)};}))};
 }
 if(kind==='shape'||kind==='text'&&!ole){const preset=attr(first(node,'prstGeom'),'prst');i.shape=preset==='ellipse'?'ellipse':node.localName==='cxnSp'||preset==='line'?'line':preset==='roundRect'?'roundRect':preset==='chevron'?'chevron':preset==='frame'?'frame':'rect';if(!['ellipse','line','rect','roundRect','chevron','frame',''].includes(preset))warnings.add('部分装饰形状已转为基础形状');if(preset==='frame')i.shapeAdjust=Number(attr(first(node,'gd'),'fmla','val 12500').split(' ').at(-1))/100000;}
 const crop=first(node,'srcRect');if(crop)i.crop={left:Number(attr(crop,'l','0'))/100000,right:Number(attr(crop,'r','0'))/100000,top:Number(attr(crop,'t','0'))/100000,bottom:Number(attr(crop,'b','0'))/100000};
 const loadImage=async()=>{const blip=first(node,'blip'),target=links.get(attr(blip,'embed')),bytes=target&&files.get(target);if(!target||!bytes)throw Error('缺少图片资源');const key=target+':'+Math.round(i.w)+':'+Math.round(i.h);if(!imageCache.has(key))imageCache.set(key,officeImage(bytes,target,i.w,i.h));return imageCache.get(key)!;};
 if(ole){const target=links.get(attr(ole,'id')),bytes=target&&files.get(target);let preview:string|undefined;try{preview=await loadImage();}catch(e){warnings.add(`嵌入对象预览：${String(e)}`);}
 try{if(!bytes)throw Error('缺少嵌入文档');const word=await embeddedWord(bytes,point);i.html=sanitize(word.html);i.fontSize=primaryFontSize(i.html,24*point);i.padding=[0,0,0,0];i.visual=word.issues.length?preview:undefined;i.office={kind:'word',source:word.package,mode:word.issues.length?'preview':'editable',previewVersion:2,preview,equations:word.equations,issues:word.issues};restoredObjects++;restoredEquations+=word.equations;if(word.issues.length)warnings.add('少量旧公式无法转为可编辑形式，已保留原稿矢量外观');}
 catch(e){i.kind='image';if(preview)i.src=preview;else{i.kind='text';i.html='[嵌入对象无法读取]';warnings.add(String(e));}}
 }else if(kind==='image'){i.imageMode='stretch';try{i.src=await loadImage();}catch(e){warnings.add(`图片未导入：${String(e)}`);continue;}}
 if(first(node,'chart')){i.kind='text';i.html='[此处的图表暂未转换，请参考原 PPTX]';i.fill='#fff0d9';warnings.add('复杂图表尚未完整转换');}s.items.push(i);
 }
 if(first(doc,'timing'))warnings.add('原稿动画未导入');deck.slides.push(s);
 }
 if(!deck.slides.length)throw Error('PPTX 中没有可读取的页面');if(restoredObjects)warnings.add(`已恢复 ${restoredObjects} 个嵌入 Word 对象、${restoredEquations} 个可编辑公式；默认使用可编辑排版，原稿预览可单独查看`);await fitOfficeText(deck);return {deck,warnings:[...warnings]};
}
