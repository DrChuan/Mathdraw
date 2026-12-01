import katex from 'katex';
import {symbolUnicode} from './symbolEncoding';
/** Normalize Office/fullwidth math without changing punctuation in prose. */
export function normalizeMath(source:string){
 const symbols:Record<string,string>={'∁':'\\complement ','≠':'\\ne ','≤':'\\le ','≥':'\\ge ','∈':'\\in ','∉':'\\notin ','⊆':'\\subseteq ','⊂':'\\subset ','∪':'\\cup ','∩':'\\cap ','∅':'\\varnothing ','∞':'\\infty ','Δ':'\\Delta ','α':'\\alpha ','β':'\\beta ','γ':'\\gamma ','π':'\\pi ','θ':'\\theta ','×':'\\times ','÷':'\\div '};
 return symbolUnicode(source).replace(/[−－﹣–]/g,'-').replace(/[＋＝＜＞（）：]/g,c=>({'＋':'+','＝':'=','＜':'<','＞':'>','（':'(','）':')','：':':'}[c]!)).replace(/[∁≠≤≥∈∉⊆⊂∪∩∅∞Δαβγπθ×÷]/g,c=>symbols[c]).replace(/\\(?:tfrac|frac)\b/g,'\\dfrac').replace(/[²³]/g,c=>c==='²'?'^{2}':'^{3}');
}
function latexNodes(node:Node,escapeBraces=false):string{
 if(node.nodeType===Node.TEXT_NODE)return escapeBraces?(node.textContent??'').replace(/[{}]/g,c=>'\\'+c):node.textContent??'';
 const el=node as HTMLElement,body=Array.from(node.childNodes).map(n=>latexNodes(n,escapeBraces)).join('');
 if(el.tagName==='BR')return ' ';
 if(el.tagName==='SUP'||el.style?.verticalAlign==='super')return `^{${body}}`;
 if(el.tagName==='SUB'||el.style?.verticalAlign==='sub')return `_{${body}}`;
 return body;
}
/** Paragraph-local ranges span Office formatting runs; do not match each run
 * independently. Range retains surrounding text and its original formatting. */
export function mathRanges(root:HTMLElement,automatic:boolean,replace:(tex:string,display:boolean,range:Range)=>Node){
 const blocks=[...root.querySelectorAll<HTMLElement>('p,div')].filter(el=>!el.querySelector('p,div'));if(!blocks.length)blocks.push(root);
 for(const block of blocks){const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT),nodes:Text[]=[];while(walker.nextNode())nodes.push(walker.currentNode as Text);const text=nodes.map(n=>n.data).join('');let position=0;const scripts=nodes.flatMap(n=>{const start=position;position+=n.length;let el=n.parentElement;while(el&&el!==block){if(['SUP','SUB'].includes(el.tagName)||['super','sub'].includes(el.style.verticalAlign))return [{start,end:position}];el=el.parentElement;}return [];});
 const explicit=/\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+?\$/g;const matches=[...text.matchAll(explicit)].map(m=>({at:m.index!,length:m[0].length,display:m[0].startsWith('$$'),explicit:true}));
 if(automatic){const pattern=/[A-Za-z0-9Δαβγπθ或且∞∅∁∈∉⊆⊂∪∩≠≤≥＋＝＜＞−－﹣–+\-=<>×÷*/^{}()[\]|.,，²³\uF020-\uF0FF]+(?:[ \u00a0]+[A-Za-z0-9Δαβγπθ或且∞∅∁∈∉⊆⊂∪∩≠≤≥＋＝＜＞−－﹣–+\-=<>×÷*/^{}()[\]|.,，²³\uF020-\uF0FF]+)*/g;
 for(const m of text.matchAll(pattern)){const raw=m[0],at=m.index!;if(matches.some(e=>at<e.at+e.length&&at+raw.length>e.at))continue;if((!/[=<>≠≤≥∈∉⊆⊂∪∩＋＝＜＞−－﹣–+\-×÷^²³]/.test(normalizeMath(raw))&&!scripts.some(s=>s.start<at+raw.length&&s.end>at))||!/[A-Za-z0-9Δαβγπθ]/.test(raw)||/^[-_]+$/.test(raw))continue;matches.push({at,length:raw.length,display:false,explicit:false});}}
 for(const m of matches.sort((a,b)=>b.at-a.at)){const locate=(offset:number,end=false)=>{let n=offset;for(const node of nodes){if(n<node.length||end&&n<=node.length)return {node,offset:n};n-=node.length;}return {node:nodes.at(-1)!,offset:nodes.at(-1)!.length};};if(!nodes.length)continue;const start=locate(m.at),end=locate(m.at+m.length,true),range=document.createRange();range.setStart(start.node,start.offset);range.setEnd(end.node,end.offset);let tex=latexNodes(range.cloneContents(),!m.explicit);if(m.explicit){const n=m.display?2:1;tex=tex.slice(n,-n);}tex=normalizeMath(tex.trim()).replace(/\\text\{[^{}]*\}|[或且]/g,c=>c.length>1?c:'\\text{'+c+'}');tex=tex.replace(/\}\^\{/g,'').replace(/\}_\{/g,'');if(!m.explicit){try{katex.renderToString(tex,{throwOnError:true,strict:false,trust:false});}catch{continue;}}const replacement=replace(tex,m.display,range);range.deleteContents();range.insertNode(replacement);}
 }
}
export function importedMath(html:string){const root=document.createElement('div');root.innerHTML=html;mathRanges(root,true,(tex,display,range)=>{const span=document.createElement('span'),parent=range.startContainer.parentElement;if(parent&&parent!==root)span.style.cssText=parent.style.cssText;span.style.removeProperty('vertical-align');span.textContent=(display?'$$':'$')+tex+(display?'$$':'$');return span;});return root.innerHTML;}
