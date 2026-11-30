export const all=(e:Element|Document,name:string)=>Array.from(e.getElementsByTagNameNS('*',name));
export const first=(e:Element|Document,name:string)=>all(e,name)[0];
export const child=(e:Element|undefined,name:string)=>Array.from(e?.children??[]).find(c=>c.localName===name);
export const attr=(e:Element|undefined,key:string,fallback='')=>e?.getAttribute(key)??(e&&Array.from(e.attributes).find(a=>a.localName===key)?.value)??fallback;
export const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export const parseXml=(bytes:Uint8Array|undefined)=>{if(!bytes)throw Error('Office 文件缺少必需的 XML');const d=new DOMParser().parseFromString(new TextDecoder().decode(bytes),'application/xml');if(d.getElementsByTagName('parsererror').length)throw Error('Office XML 损坏');return d;};
export function base64(bytes:Uint8Array){let s='';for(let n=0;n<bytes.length;n+=8192)s+=String.fromCharCode(...bytes.subarray(n,n+8192));return btoa(s);}
