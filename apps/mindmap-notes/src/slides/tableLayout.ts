import type {Item} from './model';
export interface TableCell{rowSpan:number;colSpan:number;hidden:boolean;padding:[number,number,number,number];verticalAlign:'top'|'center'|'bottom';fill:string}
export interface TableLayout{columns:number[];rows:number[];cells:TableCell[][]}
/** Resolve zero/automatic rows from their measured content, within frame bounds. */
export function tableRowSizes(height:number,declared:number[],natural:number[]){const fixed=declared.reduce((a,b)=>a+Math.max(0,b),0),auto=declared.map((n,i)=>n>0?0:Math.max(1,natural[i]??1)),weight=auto.reduce((a,b)=>a+b,0);const sizes=declared.map((n,i)=>n>0?n:Math.max(0,height-fixed)*auto[i]/Math.max(1,weight));const total=sizes.reduce((a,b)=>a+b,0);return sizes.map(n=>n*height/Math.max(1,total));}
export function tableCellBox(i:Item,row:number,col:number){const layout=i.tableLayout!,sum=(a:number[])=>a.reduce((x,y)=>x+y,0),cols=layout.columns.map(n=>n*i.w/sum(layout.columns)),rows=layout.rows.map(n=>n*i.h/sum(layout.rows)),cell=layout.cells[row][col];return {x:sum(cols.slice(0,col)),y:sum(rows.slice(0,row)),w:sum(cols.slice(col,col+cell.colSpan)),h:sum(rows.slice(row,row+cell.rowSpan))};}
/** Keep imported geometry when editing table structure. New cells are plain,
 * while retained merged cells are clipped to the remaining rows/columns. */
export function resizedTableLayout(layout:TableLayout,rows:string[][]):TableLayout{
 const height=rows.length,width=rows[0].length,oldCell=layout.cells[0]?.[0];
 const columns=Array.from({length:width},(_,x)=>layout.columns[x]??layout.columns.at(-1)??1),sizes=Array.from({length:height},(_,y)=>layout.rows[y]??layout.rows.at(-1)??1);
 const cells=rows.map((r,y)=>r.map((_,x)=>{const cell=layout.cells[y]?.[x];return cell?{...cell,padding:[...cell.padding] as TableCell['padding'],rowSpan:Math.min(cell.rowSpan,height-y),colSpan:Math.min(cell.colSpan,width-x)}:{rowSpan:1,colSpan:1,hidden:false,padding:[...(oldCell?.padding??[4,8,4,8])] as TableCell['padding'],verticalAlign:oldCell?.verticalAlign??'center',fill:'transparent'};}));
 return {columns,rows:sizes,cells};
}
