import * as CFB from 'cfb';
import katex from 'katex';
import {importedMath} from './mathText';
import {wordEqToLatex} from './wordEq';
import {all,first,child,attr,esc,parseXml,base64} from './officeXml';
import {textFont} from './typography';
import {unzip} from './pptx';
export interface WordContent{html:string;package:string;equations:number;issues:string[]}
export async function embeddedWord(data:Uint8Array,point:number):Promise<WordContent>{
 if(data.length>50*1024*1024)throw Error('嵌入文档过大');
 const container=CFB.read(data,{type:'array'}),entry=CFB.find(container,'Package');if(!entry?.content)throw Error('嵌入对象不包含 Word Package');
 const bytes=Uint8Array.from(entry.content as ArrayLike<number>),files=await unzip(bytes.buffer),doc=parseXml(files.get('word/document.xml')),issues:string[]=[];let equations=0;
 const styles=files.has('word/styles.xml')?parseXml(files.get('word/styles.xml')):undefined;
 const defaults=styles&&first(styles,'rPrDefault')?first(first(styles,'rPrDefault'),'rPr'):undefined;
 const styleMap=new Map(styles?all(styles,'style').map(s=>[attr(s,'styleId'),s]):[]);
 const styleProps=(id:string,seen=new Set<string>()):Element[]=>{const s=styleMap.get(id);if(!s||seen.has(id))return [];seen.add(id);return [...styleProps(attr(child(s,'basedOn'),'val'),seen),child(s,'rPr')].filter((e):e is Element=>!!e);};
 const props=(elements:(Element|undefined)[])=>{
 const result:Record<string,string>={};for(const e of elements){if(!e)continue;
 const fonts=child(e,'rFonts');if(fonts){const latin=attr(fonts,'ascii',attr(fonts,'hAnsi')),east=attr(fonts,'eastAsia');const names=[...new Set([latin,east].filter(Boolean))];if(names.length)result['font-family']=names.map(textFont).join(',');}
 const size=attr(child(e,'sz'),'val');if(size)result['font-size']=`${Number(size)/2*point}px`;
 for(const [tag,key,value] of [['b','font-weight','bold'],['i','font-style','italic'],['u','text-decoration','underline']] as const){const n=child(e,tag);if(n)result[key]=['0','false','none'].includes(attr(n,'val'))?'normal':value;}
 const color=attr(child(e,'color'),'val');if(/^[0-9a-f]{6}$/i.test(color))result.color='#'+color;
 }return Object.entries(result).map(([k,v])=>`${k}:${v}`).join(';');};
 const paragraphs=all(doc,'p').filter(p=>!p.parentElement?.closest('drawing'));
 const html=paragraphs.map(p=>{
 const ppr=child(p,'pPr'),base=[defaults,...styleProps(attr(child(ppr,'pStyle'),'val')),child(ppr,'rPr')];let out='';
 const fields:{parts:{text:string;script:string}[];result:boolean;style:string}[]=[];
 const append=(value:string)=>{if(fields.length)fields.at(-1)!.parts.push({text:value,script:''});else out+=value;};
 for(const r of all(p,'r')){const rpr=child(r,'rPr'),style=props([...base,rpr]),script=attr(child(rpr,'vertAlign'),'val');
 for(const n of Array.from(r.children)){
 if(n.localName==='fldChar'){
 const type=attr(n,'fldCharType');if(type==='begin')fields.push({parts:[],result:false,style});else if(type==='separate'&&fields.length)fields.at(-1)!.result=true;else if(type==='end'&&fields.length){const field=fields.pop()!;let raw='';for(let at=0;at<field.parts.length;){const part=field.parts[at];let text=part.text;let next=at+1;while(next<field.parts.length&&field.parts[next].script===part.script)text+=field.parts[next++].text;if(part.script==='superscript'||part.script==='subscript')raw+=`${part.script==='superscript'?'^':'_'}{${text}}`;else raw+=text;at=next;}
 try{const tex=wordEqToLatex(raw);katex.renderToString(tex,{throwOnError:true,strict:false,trust:false});equations++;append(`<span style="${esc(field.style)}">$${esc(tex)}$</span>`);}catch(e){issues.push(String(e));append(`<span>[未转换公式：${esc(raw)}]</span>`);}
 }continue;}
 if(n.localName==='instrText'&&fields.length&&!fields.at(-1)!.result){fields.at(-1)!.parts.push({text:n.textContent??'',script});continue;}
 if(fields.length)continue;
 let text=n.localName==='t'?esc(n.textContent??''):n.localName==='tab'?'\t':n.localName==='br'?'<br>':'';
 if(!text)continue;if(script==='superscript')text=`<sup>${text}</sup>`;if(script==='subscript')text=`<sub>${text}</sub>`;out+=`<span style="${esc(style)}">${text}</span>`;
 }}
 if(fields.length)issues.push('Word 域不完整');
 const align=attr(child(ppr,'jc'),'val'),spacing=child(ppr,'spacing'),line=Number(attr(spacing,'line','0')),lineRule=attr(spacing,'lineRule'),css=[['text-align',({center:'center',right:'right',both:'justify'} as Record<string,string>)[align]??'left'],['line-height',line?(lineRule==='exact'?`${line/20*point}px`:String(line/240)):'1.2']];
 return `<div style="${css.map(([k,v])=>`${k}:${v}`).join(';')}">${out||'<br>'}</div>`;
 }).join('');
 return {html:importedMath(html),package:base64(bytes),equations,issues:[...new Set(issues)]};
}
