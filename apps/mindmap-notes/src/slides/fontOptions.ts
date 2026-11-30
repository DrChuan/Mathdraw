export interface FontOption{name:string;family:string;common:boolean}
const aliases:[string,string[]][]=[
 ['宋体',['SimSun','宋体','Songti SC']],['黑体',['SimHei','黑体','Heiti SC']],
 ['楷体',['KaiTi','楷体','Kaiti SC']],['微软雅黑',['Microsoft YaHei','微软雅黑','PingFang SC']],
 ['Times New Roman',['Times New Roman']],['Arial',['Arial']],['Calibri',['Calibri']],
];
export function fontOptions(installed:string[]):FontOption[]{
 const names=[...new Map(installed.filter(n=>n.trim()&&!n.startsWith('.')&&!n.startsWith('KaTeX_')).map(n=>[n.toLocaleLowerCase(),n])).values()];
 const byName=new Map(names.map(n=>[n.toLocaleLowerCase(),n]));
 const common=aliases.flatMap(([name,candidates])=>{const family=candidates.map(c=>byName.get(c.toLocaleLowerCase())).find(Boolean);return family?[{name,family,common:true}]:[];});
 const used=new Set(common.flatMap(f=>[f.family.toLocaleLowerCase(),f.name.toLocaleLowerCase()]));
 return [...common,...names.filter(n=>!used.has(n.toLocaleLowerCase())).sort((a,b)=>a.localeCompare(b,'zh-CN')).map(name=>({name,family:name,common:false}))];
}
export function filterFonts(fonts:FontOption[],query:string){const q=query.trim().toLocaleLowerCase();return q?fonts.filter(f=>`${f.name} ${f.family}`.toLocaleLowerCase().includes(q)):fonts;}
