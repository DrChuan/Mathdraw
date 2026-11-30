import {sanitize,type Item} from './model';
import {tableCellBox} from './tableLayout';
import {textFont} from './typography';
export function TableEditor({item:i,onCell}:{item:Item;onCell:(row:number,col:number,html:string)=>void}){
 return <div className="tms-table-layout" style={{position:'relative',width:'100%',height:'100%',fontSize:i.fontSize,fontFamily:textFont(i.fontFamily),color:i.color,cursor:'text',userSelect:'text'}} onPointerDown={e=>e.stopPropagation()}>{i.rows!.flatMap((r,y)=>r.map((html,x)=>{const cell=i.tableLayout!.cells[y][x];if(cell.hidden)return null;const b=tableCellBox(i,y,x);return <div key={`${y}:${x}`} style={{position:'absolute',left:b.x,top:b.y,width:b.w,height:b.h,border:`1px solid ${i.stroke}`,padding:cell.padding.map(n=>n+'px').join(' '),background:cell.fill,overflow:'auto'}}><div contentEditable suppressContentEditableWarning style={{minHeight:'100%',outline:'none'}} dangerouslySetInnerHTML={{__html:sanitize(html)}} onBlur={e=>onCell(y,x,sanitize(e.currentTarget.innerHTML))} onPaste={e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'));}}/></div>;}))}</div>;
}
