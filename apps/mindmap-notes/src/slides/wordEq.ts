import {normalizeMath} from './mathText';
/** Read Word's documented EQ field switches; layout itself is left to KaTeX. */
export function wordEqToLatex(instruction:string):string{
 const source=instruction.replace(/^\s*EQ\s*/i,'').replace(/\uf028/g,'(').replace(/\uf029/g,')').replace(/[＋－＝＜＞]/g,c=>({'＋':'+','－':'-','＝':'=','＜':'<','＞':'>'}[c]!));
 let at=0;const skip=()=>{while(source[at]===' ')at++;};
 const delimiter=(s:string)=>s==='{'?'\\{':s==='}'?'\\}':s==='|'?'\\vert':s===' '||!s?'.':s;
 const readDelimiter=()=>{if(source[at]==='\\')at++;return source[at++]??' ';};
 function options(){const opts:Record<string,string>={};while(source[at]==='\\'){
 const saved=at;at++;const key=source.slice(at).match(/^[a-z]+/i)?.[0]??'';at+=key.length;
 if(['lc','rc','bc'].includes(key.toLowerCase()))opts[key.toLowerCase()]=readDelimiter();
 else if(['al','ac','ar','vs','hs','co','up','do','fo','ba'].includes(key.toLowerCase())){opts[key.toLowerCase()]=source.slice(at).match(/^-?\d+/)?.[0]??'';at+=opts[key.toLowerCase()].length;}
 else {at=saved;break;}
 }return opts;}
 function group():string[]{skip();if(source[at]!=='(')throw Error('EQ 域缺少括号');at++;const args:string[]=[];let text='';while(at<source.length){const c=source[at];if(c===')'){at++;args.push(text);return args;}if(c===','){args.push(text);text='';at++;continue;}if(c==='('){at++;text+='('+sequence(')')+')';continue;}text+=token();}throw Error('EQ 域括号不完整');}
 function sequence(stop=''):string{let result='';while(at<source.length){if(stop&&source[at]===stop){at++;return result;}if(source[at]==='('){at++;result+='('+sequence(')')+')';}else result+=token();}if(stop)throw Error('EQ 域括号不完整');return result;}
 function token():string{
 if(source[at]!=='\\'){const c=source[at++];return c==='%'?'\\%':c==='#'?'\\#':c==='&'?'\\&':c;}
 at++;const name=source.slice(at).match(/^[a-z]+/i)?.[0];if(!name){const c=source[at++];return c==='{'?'\\{':c==='}'?'\\}':c??'';}at+=name.length;const op=name.toLowerCase(),opts=options(),args=group();
 if(op==='f'){if(args.length!==2)throw Error('EQ 分式参数错误');return `\\dfrac{${args[0]}}{${args[1]}}`;}
 if(op==='r')return args.length===1?`\\sqrt{${args[0]}}`:`\\sqrt[${args[0]}]{${args[1]}}`;
 if(op==='a'){const columns=Math.max(1,Number(opts.co)||1);if(args.length===1)return args[0];const rows:string[]=[];for(let n=0;n<args.length;n+=columns)rows.push(args.slice(n,n+columns).join('&'));return `\\begin{${columns===1?'gathered':'matrix'}}${rows.join('\\\\')}\\end{${columns===1?'gathered':'matrix'}}`;}
 if(op==='b'){const left=opts.lc??opts.bc??'(',right=opts.rc??(opts.lc?' ':opts.bc??')');return `\\left${delimiter(left)} ${args.join(',')} \\right${delimiter(right)}`;}
 if(op==='s')return `${'do' in opts?'_':'^'}{${args.join(',')}}`;
 if(op==='o')return `\\overset{${args[1]??''}}{${args[0]??''}}`;
 throw Error(`暂不支持 EQ 开关 \\${name}`);
 }
 const tex=sequence().trim();if(!tex)throw Error('EQ 公式为空');return normalizeMath(tex);
}
