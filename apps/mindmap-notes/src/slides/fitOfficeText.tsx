import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {tableRowSizes} from './tableLayout';
import {Content} from './render';
import {scaleFontSizes} from './typography';
import type {Deck} from './model';
/** Fit recovered text uniformly with the actual shared KaTeX renderer. Never
 * squeeze glyphs independently along x/y to fill an imported object's bounds. */
export async function fitOfficeText(deck:Deck){
 const tables=deck.slides.flatMap(s=>s.items).filter(i=>i.kind==='table'&&i.tableLayout&&i.rows);
 const declared=new Map(tables.map(i=>[i.id,[...i.tableLayout!.rows]]));
 for(const i of tables)i.tableLayout!.rows=tableRowSizes(i.h,i.tableLayout!.rows,i.tableLayout!.rows.map(()=>1));
 const items=deck.slides.flatMap(s=>s.items).filter(i=>i.office?.mode==='editable'&&i.html);
 if(!items.length&&!tables.length)return deck;
 await document.fonts.ready;
 const host=document.createElement('div');host.style.cssText='position:fixed;left:-40000px;top:0;visibility:hidden;pointer-events:none';document.body.append(host);const root=createRoot(host);
 try{
 for(let pass=0;pass<5;pass++){
  flushSync(()=>root.render(<>{[...items,...tables].map(i=><div key={i.id} data-fit-office={i.id} className="tms-item" style={{position:'relative',width:i.w,height:i.h}}><Content item={i}/></div>)}</>));
  await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));await document.fonts.ready;
  let changed=false;
  for(const table of tables){const layout=table.tableLayout!,element=host.querySelector<HTMLElement>(`[data-fit-office="${CSS.escape(table.id)}"]`)!;
   if(pass===0){const natural=table.rows!.map((r,y)=>Math.max(1,...r.map((_,x)=>{const rich=element.querySelector<HTMLElement>(`[data-table-cell="${y}:${x}"] .tms-rich`);const cell=layout.cells[y][x];return cell.hidden?0:(rich?.scrollHeight??1)+cell.padding[0]+cell.padding[2];})));layout.rows=tableRowSizes(table.h,declared.get(table.id)!,natural);changed=true;continue;}
   table.rows=table.rows!.map((r,y)=>r.map((html,x)=>{const cell=element.querySelector<HTMLElement>(`[data-table-cell="${y}:${x}"]`),rich=cell?.querySelector<HTMLElement>('.tms-rich');if(!cell||!rich)return html;const padding=layout.cells[y][x].padding,w=cell.clientWidth-padding[1]-padding[3],h=cell.clientHeight-padding[0]-padding[2],scale=Math.min(1,(w+1)/Math.max(1,rich.scrollWidth),(h+1)/Math.max(1,rich.scrollHeight));if(scale<.995){changed=true;return scaleFontSizes(html,scale*.99);}return html;}));
  }
  for(const item of items){const rich=host.querySelector<HTMLElement>(`[data-fit-office="${CSS.escape(item.id)}"] .tms-rich`);if(!rich)continue;const scale=Math.min(1,(item.w+1)/Math.max(1,rich.scrollWidth),(item.h+1)/Math.max(1,rich.scrollHeight));if(scale<.995){item.html=scaleFontSizes(item.html!,scale*.99);item.fontSize*=scale*.99;changed=true;}}
  if(!changed)break;
 }
 }finally{root.unmount();host.remove();}return deck;
}
