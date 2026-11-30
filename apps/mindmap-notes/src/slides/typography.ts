export const defaultTextFont='宋体';
const families:Record<string,string>={
 '宋体':'"SimSun", "宋体", "Songti SC", serif',SimSun:'"SimSun", "宋体", "Songti SC", serif',
 '仿宋':'"FangSong", "仿宋", "STFangsong", "Songti SC", serif',
 '黑体':'"SimHei", "黑体", "Heiti SC", sans-serif',
 '楷体':'"KaiTi", "楷体", "Kaiti SC", serif',
 '微软雅黑':'"Microsoft YaHei", "微软雅黑", "PingFang SC", sans-serif',
 'Times New Roman':'"Times New Roman", "SimSun", "宋体", "Songti SC", serif',
};
export const textFont=(font:string)=>families[font]??font;
/** A whole-box font change must replace overrides imported from PPTX too. */
export function clearFontOverrides(html:string){
 const root=new DOMParser().parseFromString(html,'text/html');
 for(const el of root.body.querySelectorAll<HTMLElement>('*')){el.style.removeProperty('font-family');el.removeAttribute('face');}
 return root.body.innerHTML;
}
/** Preserve relative run sizes when changing a whole imported text box. */
export function scaleFontSizes(html:string,ratio:number){
 const root=new DOMParser().parseFromString(html,'text/html');for(const el of root.body.querySelectorAll<HTMLElement>('[style]')){for(const property of ['font-size','line-height']){const size=el.style.getPropertyValue(property);if(/^[\d.]+(?:px|pt)$/.test(size))el.style.setProperty(property,String(parseFloat(size)*ratio)+(size.endsWith('pt')?'pt':'px'));}}return root.body.innerHTML;
}
export function primaryFontSize(html:string,fallback:number){const root=new DOMParser().parseFromString(html,'text/html'),counts=new Map<number,number>();for(const el of root.body.querySelectorAll<HTMLElement>('[style]')){const size=el.style.fontSize;if(size.endsWith('px')){const n=parseFloat(size);counts.set(n,(counts.get(n)??0)+(el.textContent?.length??1));}}return [...counts].sort((a,b)=>b[1]-a[1])[0]?.[0]??fallback;}
/** Imported Office runs carry explicit styles; whole-box controls replace them. */
export function clearTextOverrides(html:string,properties:{bold?:boolean;italic?:boolean;underline?:boolean;color?:string}){
 const root=new DOMParser().parseFromString(html,'text/html');
 for(const el of [...root.body.querySelectorAll<HTMLElement>('*')].reverse()){
  if(properties.bold!==undefined)el.style.removeProperty('font-weight');
  if(properties.italic!==undefined)el.style.removeProperty('font-style');
  if(properties.underline!==undefined)el.style.removeProperty('text-decoration');
  if(properties.color!==undefined){el.style.removeProperty('color');el.removeAttribute('color');}
  const neutralize=properties.bold!==undefined&&['B','STRONG'].includes(el.tagName)||properties.italic!==undefined&&['I','EM'].includes(el.tagName)||properties.underline!==undefined&&el.tagName==='U';
  if(neutralize){const span=root.createElement('span');for(const a of [...el.attributes])span.setAttribute(a.name,a.value);span.append(...el.childNodes);el.replaceWith(span);}
 }return root.body.innerHTML;
}
