import {existingGeometryName,geometryNameSource} from "./geometryNames";
import { isVariableSymbol } from "./symbols";
import { conditionExamples, conditionLabels, entity, parseConditions } from './constraints/input';
import { polyhedralConditionSources } from './constraints/templates';
import { frameAxes, hybridFramePoints } from './hybridGeometry';
import { fromPlane, pointObject, resolveGeometry } from './geometry';
import { pointOnPath } from './interaction';
import { applyDefinition, resolveReference, splitArguments, validSymbol } from './model';
import {validateScalarHybrid} from './hybridScalar';
import { numericReferences,substituteNames } from './parameters';
import { defaultStyle, type DrawingDocument, type DrawingPoint, type GeometryObject, type HybridCondition, type Vec3 } from './types';

const identifier = '[A-Za-z][A-Za-z0-9_]*';
const defaults = new Map([
  ['正方体','正方体 ABCD-A_1B_1C_1D_1'],
  ['长方体','长方体 ABCD-A_1B_1C_1D_1'],['正四面体','正四面体 P-ABC'],
  ['三角形','三角形 ABC'],['直角三角形','直角三角形 ABC'],['等腰三角形','等腰三角形 ABC'],['等腰直角三角形','等腰直角三角形 ABC'],
  ['四边形','四边形 ABCD'],['一般四边形','一般四边形 ABCD'],['梯形','梯形 ABCD'],
  ['平行四边形','平行四边形 ABCD'],
  ['矩形','矩形 ABCD'],['长方形','长方形 ABCD'],['正方形','正方形 ABCD'],['菱形','菱形 ABCD'],
  ['等腰梯形','等腰梯形 ABCD'],['直角梯形','直角梯形 ABCD'],
  ['圆柱','圆柱 O O_1 A'],['圆锥','圆锥 O P A'],['圆台','圆台 O O_1 A B'],['球','球 O A'],
  ['等边三角形','等边三角形 ABC'],
  ['正三角形','正三角形 ABC'],
]);

const sideNames=['三','四','五','六','七','八','九','十'];
const solidPrefix=/^(正|直|凸)?\s*([三四五六七八九十]|10|[3-9])\s*(棱\s*[柱锥台]|边\s*形|角\s*形)/;
for(const [i,number] of sideNames.entries()){
  const base='ABCDEFGHIJ'.slice(0,i+3),top=[...base].map(n=>n+'_1').join('');
  defaults.set(`正${number}边形`,`正${number}边形 ${base}`);
  defaults.set(`凸${number}边形`,`凸${number}边形 ${base}`);
  for(const suffix of ['柱','锥','台']){
    for(const prefix of suffix==='柱'?['','正','直']:['','正']){
      const label=`${prefix}${number}棱${suffix}`;
      defaults.set(label,`${label} ${suffix==='锥'?`P-${base}`:`${base}-${top}`}`);
    }
  }
}
const shapePattern=new RegExp(`^(${[...defaults.keys()].join('|')})\\s*([A-Za-z][A-Za-z0-9_\\s,、–—-]*)$`);

function normalizedSolidCount(source:string) {
  return source.replace(/[０-９]/g,c=>String(c.charCodeAt(0)-0xff10))
    .replace(solidPrefix,(_,prefix,count,suffix)=>`${prefix??''}${/^\d+$/.test(count)?sideNames[Number(count)-3]:count}${suffix.replace(/\s+/g,'')}`);
}

export function hybridShapeDefault(source: string, doc?: DrawingDocument) {
  const template=defaults.get(normalizedSolidCount(source.trim()));
  if (!template||!doc) return template;
  const used=new Set(doc.objects.flatMap(o=>o.symbol?[o.symbol]:[]));
  return template.replace(/[A-Z](?:_[0-9]+)?/g,name=>{
    let candidate=name,index=1;
    while(used.has(candidate)) candidate=`${name}_${index++}`;
    used.add(candidate);
    return candidate;
  }).replace(/(?<=[A-Z0-9])(?=[A-Z])/g,' ');
}

function normalized(source: string) {
  return source.replace(/[（）？，＝－]/g, c => ({'（':'(','）':')','？':'?','，':',','＝':'=','－':'-'}[c]!))
    .replace(/_\{([a-z0-9]+)\}/gi,'_$1').trim();
}

function addFrame(doc: DrawingDocument, kind: 'line' | 'polygon', symbol: string) {
  if (doc.objects.some(o => (o.symbol === symbol || o.name === symbol))) throw Error('该符号已被使用');
  const id = crypto.randomUUID();
  const axes = doc.dimension==='2d'&&kind==='line'?[[1,0,0],[0,1,0],[0,0,1]] as Vec3[]:frameAxes(kind === 'line' ? [1,0,0] : [0,0,1]);
  const hybridFrame = {axes, values: kind === 'line' ? [0,0,0,0] : [0,0,0]};
  const points = hybridFramePoints(hybridFrame).map((p,i) => ({
    ...pointObject(`${symbol} 控制点 ${i+1}`,p), symbol:`Helper_${id.replace(/-/g,'')}_${i}`, hidden: true, auxiliary: true, hybridHelper:id,
  }));
  const base = {id, name:symbol, symbol:/^[A-Za-z]/.test(symbol)?symbol:undefined, hybridFrame, style:defaultStyle()};
  const obj: GeometryObject = kind === 'line' ? {...base,kind,points:[points[0].id,points[1].id]} :
    {...base,kind,points:points.map(p=>p.id)};
  return {...doc,objects:[...doc.objects,...points,obj]};
}

function vertices(source: string, existing: string[]): string[] {
  const textbookPoint = /[A-Z](?:_\d+)?(?:_prime)*/g;
  const names = source.trim().split(/[\s,、]+/).filter(Boolean).flatMap(part => {
    const known=existingGeometryName(part,existing);
    if (known) return [known];
    try { return entity(part,existing); } catch { /* A declaration may introduce new points. */ }
    const canonical=geometryNameSource(part);
    const pieces=canonical.match(textbookPoint);
    return pieces?.join("")===canonical
      ? pieces.map(name=>existingGeometryName(name,existing)??name) : [canonical];
  });
  if (names.some(name=>!new RegExp(`^${identifier}$`).test(name))) throw Error('请输入有效顶点名');
  return names;
}

function shape(raw: string, existing: string[]): {command: string; names: string[]; seed: Vec3[]; conditions?:string[]} | undefined {
  const source=normalizedSolidCount(raw);
  const match=source.match(shapePattern);
  if (!match) return;
  const [, label, body] = match;
  const parts = body.split(/\s*[-–—]\s*/).map(part=>vertices(part,existing));
  if(label==='长方体'){
    if(parts.length!==2||parts.some(p=>p.length!==4))throw Error('长方体需要两组各四个顶点');
    const [base,top]=parts;
    return {command:'prism',names:parts.flat(),seed:[[0,0,0],[3,0,0],[3,2,0],[0,2,0],[0,0,4],[3,0,4],[3,2,4],[0,2,4]],
      conditions:[...polyhedralConditionSources('prism','right',base,top,''),`rectangle(${base.join(',')})`]};
  }
  if(label==='正四面体'){
    const [top,base]=parts.length===1?[parts[0].slice(0,1),parts[0].slice(1)]:parts;
    if(parts.length>2||top.length!==1||base.length!==3)throw Error('正四面体需要四个顶点，例如 ABCD 或 P-ABC');
    const [a,b]=base,apex=top[0];
    return {command:'pyramid',names:[apex,...base],seed:[[1,Math.sqrt(3)/3,Math.sqrt(8/3)],[0,0,0],[2,0,0],[1,Math.sqrt(3),0]],
      conditions:[...polyhedralConditionSources('pyramid','regular',base,[],apex),`equal(${apex} ${a},${a} ${b})`]};
  }
  if (label === '正方体') {
    if (parts.length!==2||parts.some(p=>p.length!==4)) throw Error('正方体需要两组各四个顶点');
    return {command:'cube',names:parts.flat(),seed:[[0,0,0],[2,0,0],[2,2,0],[0,2,0],[0,0,2],[2,0,2],[2,2,2],[0,2,2]]};
  }
  const regularSeed=(n:number)=>Array.from({length:n},(_,i):Vec3=>[2*Math.cos(i*2*Math.PI/n),2*Math.sin(i*2*Math.PI/n),0]);
  if (label.includes('棱')) {
    const qualifier=label.match(/^[正直]/)?.[0];
    const n = sideNames.indexOf(label[qualifier?1:0])+3;
    const base=regularSeed(n);
    const variant=qualifier==='正'?'regular':qualifier==='直'?'right':'general';
    if(variant==='right'&&!label.endsWith('柱'))throw Error('「直」用于棱柱；棱锥、棱台可用「正」');
    if (label.endsWith('锥')) {
      if (parts.length!==2||parts[0].length!==1||parts[1].length!==n) throw Error(`请输入一个顶点和 ${n} 个底面顶点`);
      return {command:'pyramid',names:parts.flat(),seed:[[0,0,2],...base],conditions:polyhedralConditionSources('pyramid',variant,parts[1],[],parts[0][0])};
    }
    if (parts.length!==2||parts.some(p=>p.length!==n)) throw Error(`请输入两组各 ${n} 个顶点`);
    const ratio=label.endsWith('台') ? .6 : 1;
    const command=label.endsWith('台')?'frustum':'prism';
    return {command,names:parts.flat(),seed:[...base,...base.map(([x,y]):Vec3=>[x*ratio,y*ratio,2])],conditions:polyhedralConditionSources(command,variant,parts[0],parts[1],'')};
  }
  if(/^[正凸][三四五六七八九十]边形$/.test(label)){
    const n=sideNames.indexOf(label[1])+3;
    if(parts.length!==1||parts[0].length!==n)throw Error(`${label}需要 ${n} 个顶点`);
    return {command:label.startsWith('正')?'regularPolygon':'convexPolygon',names:parts[0],seed:regularSeed(n)};
  }
  const round={圆柱:'cylinder',圆锥:'cone',圆台:'coneFrustum',球:'sphere'} as Record<string,string>;
  if (round[label]) {
    const seed:Vec3[]=label==='球'?[[0,0,0],[2,0,0]]:[[0,0,0],[0,0,3],[2,0,0],...(label==='圆台'?[[1,0,3] as Vec3]:[])];
    if (parts.flat().length!==seed.length) throw Error(`请输入 ${seed.length} 个特征点`);
    return {command:round[label],names:parts.flat(),seed};
  }
  const quadrilateral={四边形:'quadrilateral',一般四边形:'quadrilateral',梯形:'trapezoid',等腰梯形:'trapezoid',直角梯形:'trapezoid',平行四边形:'parallelogram',矩形:'rectangle',长方形:'rectangle',正方形:'square',菱形:'rhombus'} as Record<string,string>;
  if (quadrilateral[label]) {
    if(parts.length!==1||parts[0].length!==4)throw Error('请输入四个顶点');
    const [a,b,c,d]=parts[0];
    const seed:Vec3[]=label.endsWith('梯形')?[[0,0,0],[4,0,0],[3,2,0],[label==='等腰梯形'?1:0,2,0]]:[[0,0,0],[2,0,0],[2,2,0],[0,2,0]];
    const base=`trapezoid(${parts[0].join(',')})`;
    const conditions=label==='等腰梯形'?[base,`equal(${a} ${d},${b} ${c})`]:label==='直角梯形'?[base,`perpendicular(${a} ${b},${a} ${d})`]:undefined;
    return {command:quadrilateral[label],names:parts[0],seed,conditions};
  }
  if (parts.length!==1||parts[0].length!==3) throw Error(`${label}需要三个顶点`);
  if(label==='等边三角形'||label==='正三角形')return {command:'regularPolygon',names:parts[0],seed:[[0,0,0],[2,0,0],[1,Math.sqrt(3),0]]};
  const [a,b,c]=parts[0];
  const right=label.includes('直角'),isosceles=label.includes('等腰');
  const conditions=[`convexPolygon(${a},${b},${c})`];
  if(right)conditions.push(`perpendicular(${a} ${b},${a} ${c})`);
  if(isosceles)conditions.push(`equal(${a} ${b},${a} ${c})`);
  return {command:'convexPolygon',names:parts[0],seed:[[0,0,0],[2,0,0],right?[0,isosceles?2:3,0]:isosceles?[1,Math.sqrt(3),0]:[1,2,0]],conditions};
}

const namesForPoints = (doc: DrawingDocument) => Object.fromEntries(doc.objects.flatMap(o=>o.kind==='point'&&o.symbol&&!o.hybridHelper ? [[o.symbol,{id:o.id}]] : [])) as HybridCondition['points'];

const positionSentence=new RegExp(`^(?:点\\s*)?(${identifier})\\s*(?:在|属于)\\s*(?:(直线|线段|射线|平面|曲线|圆)\\s*)?(.+?)\\s*上?$`);

export const pathKinds=['线段','直线','射线'] as const;
export function ambiguousPointPath(doc:DrawingDocument,raw:string) {
  const match=normalized(raw).match(positionSentence);
  if(!match||match[2]||doc.objects.some(o=>o.symbol===match[3].trim()))return;
  try{
    const ends=pointsIn(doc,match[3],2);
    return {point:match[1],ends};
  }catch{return;}
}

function angleSentence(source:string):string|undefined {
  const value=source.match(/^(.+?)\s*(?:的?\s*(大小|度数|余弦(?:值)?|正弦(?:值)?|正切(?:值)?))?\s*(?:等于|为|是|=)\s*(.+)$/);
  if(!value)return;
  const [,description,mode,rhs]=value;
  const dihedral=description.match(/^二面角\s*(.+?)\s*[-–—]\s*(.+?)\s*[-–—]\s*(.+?)$/);
  const angle=description.match(/^(.+?)\s*(?:与|和|同|跟|[,、/｜|]+)\s*(.+?)\s*(?:(?:所成|形成)\s*(?:的\s*)?(?:夹)?角|的?\s*夹角)$/);
  const vertex=description.match(/^(?:角|∠|\\angle)\s*(.+)$/);
  if(!dihedral&&!angle&&!vertex)return;
  const ref=(term:string)=>term.trim().replace(/^(?:[（(]\s*)?(?:直线|线段|平面)(?:\s*[）)])?\s*/,'');
  const call=dihedral?`dihedral(${dihedral[2]},${dihedral[1]},${dihedral[3]})`:
    angle?`angle(${ref(angle[1])},${ref(angle[2])})`:`∠${vertex![1]}`;
  const trig=mode?.startsWith('余弦')?'cos':mode?.startsWith('正弦')?'sin':mode?.startsWith('正切')?'tan':undefined;
  const numeric=trig?rhs:/弧度$/.test(rhs)?`rad(${rhs.slice(0,-2)})`:rhs.replace(/度$/,'');
  return `${trig?`${trig}(${call})`:call}=${numeric}`;
}

function chineseRelation(doc:DrawingDocument,source:string):string|undefined {
  if(/^(?:[A-Za-z][A-Za-z0-9_]*\s*[=:]\s*)?(?:[A-Za-z]+|文字)\s*\(/.test(source))return;
  const comparator='(?:等于|为|是|=)';
  const distance=source.match(new RegExp(`^(?:点\\s*)?(${identifier})\\s*(?:到|距)\\s*(直线|线段|平面|点)?\\s*(.+?)\\s*(?:的\\s*)?距离\\s*${comparator}\\s*(.+)$`));
  if(distance){
    const [,point,kind,target,value]=distance;
    if(kind==='线段')throw Error('点到有限线段的距离尚不支持，请明确使用「直线」或「平面」');
    const object=kind?undefined:doc.objects.find(o=>o.symbol===target.trim()||o.hybridFrame&&o.name===target.trim());
    const command=kind==='平面'||object?.kind==='polygon'||object?.kind==='triangle'?'pointPlaneDistance':
      kind==='点'||object?.kind==='point'?'distance':'pointLineDistance';
    return `${command}(${point},${target})=${value}`;
  }
  const area=source.match(new RegExp(`^(?:(?:三角形|多边形|四边形|梯形|平行四边形|矩形|长方形|正方形|菱形)\\s*)?([A-Za-z0-9_,\\s]+?)\\s*(?:的\\s*)?(面积|外接圆半径)\\s*${comparator}\\s*(.+)$`));
  if(area)return `${area[2]==='面积'?'area':'circumradius'}(${area[1]})=${area[3]}`;
  const volume=source.match(/^(.+?)\s*(?:的\s*)?体积\s*(?:等于|为|是|=)\s*(.+)$/);
  if(volume){
    const solid=shape(volume[1],Object.keys(namesForPoints(doc)));
    if(!solid||!['prism','pyramid','frustum','cylinder','cone','coneFrustum','cube'].includes(solid.command))
      throw Error('请用形体类型和顶点描述体积，例如「三棱锥P-ABC的体积为3」');
    const command=solid.command==='cube'?'prism':solid.command;
    return `volume(${command}(${solid.names.join(',')}))=${volume[2]}`;
  }
  const onSphere=source.match(/^(.+?)\s*共(圆|球)(?:\s*[,、]?\s*(?:且\s*)?半径\s*(?:为|是|等于|=)\s*(.+))?$/);
  if(onSphere)return `${onSphere[2]==='圆'?'concyclic':'cospherical'}(${onSphere[1]})${onSphere[3]?`=${onSphere[3]}`:''}`;
  const diameter=source.match(/^(?:线段\s*)?(.+?)\s*(?:是|为)\s*圆\s*(.+?)\s*(?:的\s*)?直径$/);
  if(diameter)return `diameter(${diameter[1].replace(/,/g,' ')},${diameter[2]})`;
  const shapeRelation=source.match(/^(?:三角形|多边形)?\s*(.+?)\s*(全等|相似)(?:于)?\s*(?:三角形|多边形)?\s*(.+)$/);
  if(shapeRelation)return `${shapeRelation[2]==='全等'?'congruent':'similar'}(${shapeRelation[1]},${shapeRelation[3]})`;
  const suffix=source.match(/^(?:三角形|多边形)?\s*(.+?)\s*(?:与|和)\s*(?:三角形|多边形)?\s*(.+?)\s*(全等|相似|等长)$/);
  if(suffix){
    const command=suffix[3]==='全等'?'congruent':suffix[3]==='相似'?'similar':'equal';
    return `${command}(${suffix[1]},${suffix[2]})`;
  }
  const ratio=source.match(/^(.+?)\s*[:：]\s*(.+?)\s*=\s*(.+?)\s*[:：]\s*(.+)$/);
  if(ratio)return `ratio(${ratio[1]},${ratio[2]},(${ratio[3]})/(${ratio[4]}))`;
  return undefined;
}

export const hybridShapeQualifier=(source:string)=>normalizedSolidCount(source.trim()).match(/^([正直])[三四五六七八九十]棱[柱锥台]/)?.[1];
export const hybridShapeLabel=(source:string)=>normalizedSolidCount(geometryNameSource(normalized(source))).match(shapePattern)?.[1];

export function parseHybridConditionSources(source:string,names:string[],id:string,planeBasis?:(group:string[])=>string[]) {
  const commands=source.includes('\n;\n')?source.split('\n;\n'):source.split('\n');
  return commands.flatMap((command,i)=>parseConditions(command,names,i?`${id}:part:${i}`:id,[],planeBasis));
}

export function hybridCondition(doc: DrawingDocument, raw: string, id:string=crypto.randomUUID()): HybridCondition {
  const text = geometryNameSource(normalized(raw),doc.objects.map(o=>o.symbol??o.name)), declared=shape(text,Object.keys(namesForPoints(doc)));
  const scalarNumbers=Object.fromEntries(Object.entries(numericReferences(doc,text)).filter(([,id])=>doc.objects.find(o=>o.id===id)?.kind==='number'));
  const coordinatePoints=Object.fromEntries([...text.matchAll(/\b[xyz]\(\s*([A-Za-z][A-Za-z0-9_]*)\s*\)/g)].map(m=>[m[1],namesForPoints(doc)[m[1]]]));
  if(!declared&&(Object.keys(scalarNumbers).length||Object.keys(coordinatePoints).length)&&/[=<>≤≥]/.test(text)){
    try{
      const row:HybridCondition={id,source:raw,enabled:true,canonical:text,points:coordinatePoints,numbers:scalarNumbers,scalar:true};
      if(Object.values(coordinatePoints).some(p=>!p))throw Error('未定义的坐标点');
      validateScalarHybrid(row);return row;
    }catch{/* Keep geometric expressions on the geometry parser. */}
  }
  const source=declared?declared.conditions?.join('\n;\n')??`${declared.command}(${declared.names.join(',')})`:chineseRelation(doc,text)??text;
  if (!source || source.length > 2048) throw Error('请输入不超过 2048 字的条件');
  const points = namesForPoints(doc);
  const numbers: HybridCondition['numbers'] = {};
  if(declared){
    if(new Set(declared.names).size!==declared.names.length)throw Error('顶点名不能重复');
    for(const name of declared.names)if(!points[name])throw Error(`未定义点 ${name}`);
    parseHybridConditionSources(source,declared.names,id);
    return {id,source:raw,enabled:true,canonical:source,points:Object.fromEntries(declared.names.map(name=>[name,points[name]])),numbers};
  }
  const named = (name: string) => doc.objects.find(o=>o.symbol===name||o.hybridFrame&&o.name===name);
  const sentence=source.match(positionSentence);
  const incidence = sentence??source.match(/^(?:on(?:Line|Ray|Curve|Plane|Segment)|diameter)\s*\(\s*([^,]+),\s*([^,]+)\s*\)$/i);
  if (incidence) {
    const name=incidence[1].trim(), target=incidence[sentence?3:2].trim(),object=named(target);
    const diameter=/^diameter/i.test(source), group=/^onCurve/i.test(source)||diameter;
    const names=group?entity(name,Object.keys(points)):[name];
    if (names.some(n=>!points[n])) throw Error(`未定义点 ${name}`);
    const required=/平面|^onPlane/i.test(source)?['polygon','triangle']:/线段|^onSegment/i.test(source)?['segment']:
      group||/曲线|圆/.test(source)?['curve']:/射线|^onRay|直线|^onLine/i.test(source)?['line']:['curve','segment','line','vector','polygon','triangle'];
    const ray=/射线|^onRay/i.test(source), straight=/直线|^onLine/i.test(source);
    if (object && (!required.includes(object.kind)||object.kind==='line'&&(ray&&!object.ray||straight&&object.ray))) throw Error(`对象 ${target} 的类型与条件不符`);
    if (object) {
      if(diameter&&names.length!==2)throw Error('直径需要两个端点');
      return {id,source:raw,enabled:true,canonical:'',points:{},numbers,incidence:{
        points:names.map(n=>points[n].id),object:object.id,...(diameter?{diameter:true as const}:{}),
      }};
    }
    if (group) throw Error(`未定义曲线 ${target}`);
    const refs = entity(target,Object.keys(points));
    const onSegment=/线段|^onSegment/i.test(source),onPlane=/平面|^onPlane/i.test(source)||refs.length>=3&&!onSegment&&!ray&&!straight;
    if (onPlane&&refs.length<3||!onPlane&&refs.length!==2) throw Error('直线或线段需要两点，平面需要至少三点');
    const compiled=onSegment||ray?`${ray?"onRay":"onSegment"}(${name},${refs.join(',')})`:
      refs.length===2?`onLine(${name},${refs.join(',')})`:
      `pointPlaneDistance(${name},${refs.join(' ')})=0`;
    return {...hybridCondition(doc,compiled,id),source:raw};
  }
  let canonical = (angleSentence(source)??source).replace(/垂直(?:于)?|⊥|\\perp\b/g,'⟂').replace(/平行(?:于)?|∥|\\parallel\b/g,'//');
  canonical = canonical.replace(/^角\s*([A-Za-z0-9_ ]+)\s*=/,'∠$1=')
    .replace(/^(?:线段\s*)?([A-Za-z][A-Za-z0-9_ ]*?)\s*(?:的\s*)?长度\s*(?:等于|为|是|=)\s*/, '$1=')
    .replace(/([A-Za-z0-9_]+)\s*(?:的)?长度/g,'$1')
    .replace(/向量\s*([A-Za-z][A-Za-z0-9_]*)\s*(?:与|和)\s*向量\s*([A-Za-z][A-Za-z0-9_]*)\s*的?数量积/g,'dot($1,$2)');
  canonical = /⟂|\/\//.test(canonical)
    ? canonical.replace(/(?:直线|线段|平面|向量)\s*/g,'')
    : canonical.replace(/向量\s*([A-Za-z][A-Za-z0-9_]*)/g,'vec($1)');
  canonical = canonical.replace(/^(.+?)\s*是\s*(?:线段\s*)?(.+?)\s*的中点$/, 'midpoint($1,$2)')
    .replace(/^(.+?)\s*(?:三点)?共线$/, 'collinear($1)')
    .replace(/^(.+?)\s*(?:四点)?共面$/, 'coplanar($1)');
  const linePlaneRelation = /⟂|\/\/|\b(?:parallel|perpendicular|lineAngle|linePlaneAngle|planePlaneAngle|pointLineDistance|pointPlaneDistance|angle)\s*\(/i.test(canonical);
  if (linePlaneRelation) {
    const refs: Record<string,string> = {};
    for (const obj of doc.objects) {
      if (!obj.symbol || !['line','segment','vector','triangle','polygon'].includes(obj.kind)) continue;
      const count = obj.kind==='polygon'||obj.kind==='triangle'?Math.max(3,Math.min(obj.points.length,4)):2;
      refs[obj.symbol] = Array.from({length:count},(_,index)=>{
        let alias = `Ref_${Object.keys(points).length}`;
        while (points[alias] || named(alias)) alias += '_';
        points[alias] = {id:obj.id,index};
        return alias;
      }).join(' ');
    }
    for (const obj of doc.objects) if (obj.hybridFrame&&obj.symbol&&obj.name!==obj.symbol) refs[obj.name]=refs[obj.symbol];
    canonical = canonical.replace(/(?<![A-Za-z0-9_α-ωΑ-Ω])[A-Za-zα-ωΑ-Ω][A-Za-z0-9_]*(?![A-Za-z0-9_α-ωΑ-Ω])/g, name=>refs[name]??name);
  }
  const relation=canonical.match(/^(.+?)\s*(⟂|\/\/)\s*(.+)$/);
  if(relation)canonical=`${relation[2]==='⟂'?'perpendicular':'parallel'}(${relation[1]},${relation[3]})`;
  for (const o of doc.objects) if(o.kind==='number'&&o.symbol&&new RegExp(`(?<![A-Za-z0-9_])${o.symbol}(?![A-Za-z0-9_])`).test(canonical)) numbers[o.symbol]=o.id;
  const g = Object.keys(numbers).length ? resolveGeometry(doc) : undefined;
  const parse=(sample:boolean)=>parseConditions(substituteNames(canonical,Object.fromEntries(Object.entries(numbers).map(([name,numberId],i)=>
    [name,`(${sample?i+1:g?.numbers.get(numberId)??i+1})`]))),Object.keys(points),id);
  let condition;
  try {condition=parse(false);}
  catch (error) {
    if (!Object.keys(numbers).length) throw error;
    condition=parse(true);
  }
  const used = new Set(condition.flatMap(c=>c.refs.flat()));
  return {id,source:raw,enabled:true,canonical,points:Object.fromEntries(Object.entries(points).filter(([name])=>used.has(name))),numbers};
}

export function applyHybridPoint(doc:DrawingDocument, raw:string, replaceId?:string):DrawingDocument|undefined {
  const source=geometryNameSource(normalized(raw),doc.objects.map(o=>o.symbol??o.name)).replace(new RegExp(`^点\\s*(${identifier})$`),'$1=(?,?,?)');
  const point=source.match(new RegExp(`^(${identifier})\\s*=\\s*\\((.*)\\)$`));
  if (!point) return;
  const fields=splitArguments(point[2]);
  if(doc.dimension==='2d'&&fields.length===2)fields.push('0');
  if (fields.length!==3&&!fields.includes('?')) return;
  if (fields.length!==3) throw Error('空间点需要三个坐标');
  const axes=fields.flatMap((value,i)=>value.trim()==='?'?[i]:[]);
  const seed=replaceId?resolveGeometry(doc).points.get(replaceId)?.p??[0,0,0]:[0,0,0];
  const next=applyDefinition(doc,`${point[1]}=(${fields.map((s,i)=>axes.includes(i)?seed[i]:s).join(',')})`,replaceId);
  return {...next,objects:next.objects.map(o=>o.kind==='point'&&o.symbol===point[1]?{...o,hybridAxes:axes}:o)};
}

const centerCommands:Record<string,string> = {
  重心:'Centroid',外心:'Circumcenter',垂心:'Orthocenter',内心:'Incenter',
};

function pointsIn(doc:DrawingDocument,source:string,count:number):string[] {
  const points=entity(source.trim(),Object.keys(namesForPoints(doc)));
  if(points.length!==count||new Set(points).size!==count)throw Error(`需要 ${count} 个不同的已定义点`);
  return points;
}

function segment(doc:DrawingDocument,points:string[]):DrawingDocument {
  const [a,b]=points.map(name=>namesForPoints(doc)[name].id);
  const same=(x:string,y:string)=>x===a&&y===b||x===b&&y===a;
  const objects=new Map(doc.objects.map(o=>[o.id,o]));
  const exists=doc.objects.some(o=>{
    if(o.kind==='segment')return same(...o.points);
    if((o.kind!=='polygon'&&o.kind!=='triangle')||o.hidden||o.body&&objects.get(o.body)?.hidden)return false;
    return o.points.some((x,i)=>same(x,o.points[(i+1)%o.points.length])&&doc.edgeStyles[`${o.id}:e:${i}`]!=='hidden');
  });
  return exists?doc:applyDefinition(doc,`Segment(${points.join(',')})`);
}

function derivedInput(doc:DrawingDocument,source:string):DrawingDocument|undefined {
  const sentence=source.match(new RegExp(`^(?:点\\s*)?(${identifier})\\s*(?:是|为)\\s*(.+)$`));
  const call=source.match(/^(midpoint|division)\s*\((.*)\)$/i);
  if(!sentence&&!call)return;
  const args=call?splitArguments(call[2]):[];
  const output=sentence?.[1]??args[0]?.trim();
  const old=doc.objects.find(o=>o.symbol===output);
  if(call&&old)return; // Keep the explicit condition syntax for an existing point.
  if(!output||!new RegExp(`^${identifier}$`).test(output))return;
  const body=sentence?.[2].trim()??'';
  const midpoint=body.match(/^(?:线段\s*)?(.+?)\s*(?:的\s*)?中点$/);
  const center=body.match(/^(?:三角形\s*)?(.+?)\s*(?:的\s*)?(重心|外心|垂心|内心|圆心)$/);
  const intersection=body.match(/^(.+?)\s*(?:与|和)\s*(.+?)\s*(?:的\s*)?交点(?:\s*[（(]\s*(\d+)\s*[）)])?$/);
  const foot=body.match(/^(.+?)\s*(?:到|向|在)\s*(?:(直线|线段|平面)\s*)?(.+?)\s*(?:上\s*)?(?:的\s*)?垂足$/);
  const reflection=body.match(/^(.+?)\s*关于\s*(?:直线\s*)?(.+?)\s*(?:的\s*)?对称点$/);
  const midpointArgs=(ref:string)=>{
    const target=doc.objects.find(o=>o.symbol===ref.trim()&&o.kind==='segment');
    return target?[target.symbol!]:pointsIn(doc,ref,2);
  };
  let command:string;
  if(midpoint)command=`Midpoint(${midpointArgs(midpoint[1]).join(',')})`;
  else if(call){
    if(call[1].toLowerCase()==='midpoint'&&args.length===2)command=`Midpoint(${midpointArgs(args[1]).join(',')})`;
    else if(call[1].toLowerCase()==='midpoint'&&args.length===3)command=`Midpoint(${args.slice(1).join(',')})`;
    else if(call[1].toLowerCase()==='division'&&(args.length===2||args.length===3)){
      const [a,b]=pointsIn(doc,args[1],2),ratio=args[2]??'1';
      command=`Divide(${a},${b},(${ratio})/(1+(${ratio})))`;
    }else return;
  }
  else if(center){
    const [,ref,kind]=center;
    if(kind==='圆心')command=`CircleCenter(${ref.trim().replace(/^圆\s*/,'')})`;
    else{
      const target=doc.objects.find(o=>o.symbol===ref.trim()&&o.kind==='triangle');
      const inputs=target?[target.symbol!]:pointsIn(doc,ref,3);
      command=`${centerCommands[kind]}(${inputs.join(',')})`;
    }
  }else if(intersection){
    const [,first,second,index]=intersection;
    const references=[first,second].map(s=>s.trim().replace(/^(?:直线|线段|射线|曲线|圆)\s*/,''));
    const ids=references.map(s=>resolveReference(doc,s));
    if(!index&&resolveGeometry(doc).intersections(ids[0],ids[1]).length>1)throw Error('存在多个交点，请指定序号，例如 E是l与c的交点(1)');
    command=`Intersect(${references.join(',')}${index?','+index:''})`;
  }else if(foot){
    const [,from,kind,target]=foot;
    const named=doc.objects.find(o=>o.symbol===target.trim()||o.hybridFrame&&o.name===target.trim());
    const plane=kind==='平面'||named?.kind==='polygon'||named?.kind==='triangle';
    const refs=named?[named.symbol??named.id]:pointsIn(doc,target,plane?3:2);
    command=`${plane?'ProjectToPlane':'ProjectToLine'}(${from.trim()},${refs.join(',')})`;
  }else if(reflection)command=`Reflect(${reflection[1].trim()},${reflection[2].trim()})`;
  else return;
  if(old&&(old.kind!=='point'||old.locked||old.constraintSet))throw Error(`${output} 已被占用或锁定`);
  const next=applyDefinition(doc,`${output}=${command}`,old?.id);
  const result=next.objects.find(o=>o.symbol===output);
  if(result?.kind!=='point')throw Error('该定义需要得到一个点');
  const geometry=resolveGeometry(next);
  if(!geometry.points.has(result.id))throw Error(geometry.errors.get(result.id)??'当前构型无法确定该点');
  return next;
}

export function withHybridCondition(doc:DrawingDocument,raw:string,replaceId?:string):DrawingDocument {
  const sentence=geometryNameSource(normalized(raw),doc.objects.map(o=>o.symbol??o.name)).match(positionSentence);
  if(sentence&&!doc.objects.some(o=>o.symbol===sentence[1])){
    const target=sentence[3].trim();
    const geometry=resolveGeometry(doc);
    const named=doc.objects.find(o=>o.symbol===target||o.hybridFrame&&o.name===target);
    const symbol=sentence[1];
    if(!validSymbol(symbol))throw Error('该点名是保留符号');
    let seed:Vec3;
    if(named?.kind==='polygon'||named?.kind==='triangle'){
      seed=fromPlane(geometry.plane({type:'polygon',polygon:named.id}),.5,.5);
    }else if(named?.kind==='curve'){
      const curve=geometry.curves.get(named.id);
      const frame=curve?.frame??doc.planes.find(p=>p.id===curve?.planeId);
      if(!frame)throw Error('来源曲线暂时无效');
      let found:Vec3|undefined;
      for(const [x,y] of [[1,0],[0,1],[2,1],[1,2],[4,0],[0,4],[-1,0],[0,-1],[8,1],[1,8]]) {
        try {
          const position=fromPlane(frame,x,y),sample=pointObject(symbol,position);
          sample.construction=pointOnPath(doc,named.id,position,undefined,geometry);
          found=resolveGeometry({...doc,objects:[...doc.objects,sample]}).points.get(sample.id)?.p;
          if(found)break;
        }catch{/* Try a different initial point on this curve. */}
      }
      if(!found)throw Error('无法在曲线上选取初始位置，请先创建点再添加条件');
      seed=found;
    }else{
      const ends=named?geometry.edges.find(edge=>edge.id===named.id):undefined;
      const points=namesForPoints(doc);
      const ids=ends?[ends.a,ends.b]:entity(target,Object.keys(points)).map(name=>points[name].id);
      const positions=ids.flatMap(id=>{const point=geometry.points.get(id);return point?[point.p]:[];});
      if(positions.length!==ids.length||positions.length<2)throw Error('来源线或面暂时无效');
      seed=[0,1,2].map(axis=>positions.reduce((sum,p)=>sum+p[axis],0)/positions.length) as Vec3;
    }
    const point={...pointObject(symbol,seed),symbol,hybridAxes:doc.dimension==='2d'?[0,1]:[0,1,2]};
    if(doc.dimension==='2d'&&named&&['curve','line','segment','vector'].includes(named.kind)){
      point.construction=pointOnPath(doc,named.id,seed,undefined,geometry);
      delete (point as DrawingPoint).hybridAxes;
    }
    doc={...doc,objects:[...doc.objects,point]};
  }
  const condition=hybridCondition(doc,raw,replaceId);
  const conditions=doc.hybrid?.conditions??[];
  return {...doc,hybrid:{active:true,...doc.hybrid,conditions:replaceId?
    conditions.map(row=>row.id===replaceId?{...condition,enabled:row.enabled}:row):[...conditions,condition]}};
}

function appendHybridSingle(doc: DrawingDocument, raw: string): DrawingDocument {
  const rotating=raw.match(/^过(?:点)?\s*([A-Za-z][A-Za-z0-9_]*)\s*的?直线\s*([A-Za-z][A-Za-z0-9_]*)$/);
  if(doc.dimension==='2d'&&rotating){
    const suffix=crypto.randomUUID().replace(/-/g,''),circle=`Path_${suffix}`,handle=`Handle_${suffix}`;
    let next=applyDefinition(doc,`${circle}=Circle(${rotating[1]},1)`);
    next=applyDefinition(next,`${handle}=On(${circle},0)`);
    next=applyDefinition(next,`${rotating[2]}=Line(${rotating[1]},${handle})`);
    return {...next,objects:next.objects.map(o=>o.symbol===circle||o.symbol===handle?{...o,hidden:true,auxiliary:true,showName:false}:o)};
  }
  let source = normalized(raw);
  // Normalize before shape/line dispatch. Known scalar names remain literal.
  if (!new RegExp(`^${identifier}\\s*=`).test(source) && !isVariableSymbol(source))
    source=geometryNameSource(source,doc.objects.map(o=>o.symbol??o.name));
  const point=applyHybridPoint(doc,source);
  if(point)return point;
  const polyhedron=source.match(/^多面体\s*(.+)$/);
  if(polyhedron){
    const names=entity(polyhedron[1],Object.keys(namesForPoints(doc)));
    return applyDefinition(doc,`Polyhedron(${names.join(',')})`);
  }
  const derived=derivedInput(doc,source);
  if(derived)return derived;
  if(/^[A-Za-z][A-Za-z0-9_,\s]*$/.test(source)&&!doc.objects.some(o=>o.symbol===source)){
    let pair:string[]=[];
    try {pair=entity(source,Object.keys(namesForPoints(doc)));}catch{/* Keep normal expression parsing for other inputs. */}
    if(pair.length===2)return segment(doc,pointsIn(doc,source,2));
  }
  const linear=source.match(/^(直线|线段|射线|向量|平面)\s*([A-Za-zα-ωΑ-Ω][A-Za-zα-ωΑ-Ω0-9_,\s]*)$/);
  if (linear) {
    const [,label,ref]=linear;
    const count=label==='平面'?3:2;
    let points:string[]=[];
    try {points=entity(ref,Object.keys(namesForPoints(doc)));}catch{/* A free line or plane can have a new symbol. */}
    if(label==='平面'&&points.length===4){
      const id=crypto.randomUUID();
      const defined=withHybridCondition(doc,`${points.join(' ')} 共面`);
      return {...defined,objects:[...defined.objects,{id,kind:'polygon',name:'平面',
        points:points.map(name=>namesForPoints(doc)[name].id),style:defaultStyle()}]};
    }
    if(points.length===count) {
      if(label==='线段')return segment(doc,points);
      const command=label==='平面'?'Polygon':label==='向量'?'Vector':label==='射线'?'Ray':'Line';
      return applyDefinition(doc,`${command}(${points.join(',')})`);
    }
    if ((label==='直线'||label==='平面')&&/^[A-Za-zα-ωΑ-Ω][A-Za-z0-9_]*$/.test(ref))
      return addFrame(doc,label==='直线'?'line':'polygon',ref);
    throw Error(`${label}需要 ${count} 个已定义点`);
  }
  if(validSymbol(source)&&isVariableSymbol(source)&&!doc.objects.some(o=>o.symbol===source))source+= '=?';
  const variable=source.match(new RegExp(`^(${identifier})\\s*=\\s*\\?$`));
  if (variable) {
    const next = applyDefinition(doc,`${variable[1]}=1`);
    return {...next,objects:next.objects.map(o=>o.kind==='number'&&o.symbol===variable[1]?{...o,hybridVariable:true}:o)};
  }
  const declaration = shape(source,Object.keys(namesForPoints(doc)));
  if (declaration) {
    if (new Set(declaration.names).size!==declaration.names.length) throw Error('顶点名不能重复');
    const objects = [...doc.objects];
    declaration.names.forEach((symbol,i)=>{
      const old = objects.find(o=>o.symbol===symbol);
      if (old && old.kind!=='point') throw Error(`${symbol} 已用于其他对象`);
      if (!old) objects.push({...pointObject(symbol,declaration.seed[i]),symbol,hybridAxes:doc.dimension==='2d'?[0,1]:[0,1,2]});
    });
    doc = {...doc,objects};
  }
  try {
    const next=withHybridCondition(doc,source);
    const conditions=next.hybrid!.conditions.map((row,i,all)=>i===all.length-1?{...row,source:raw}:row);
    return {...next,hybrid:{...next.hybrid!,conditions}};
  } catch (error) {
    if (declaration || angleSentence(source) || /在|属于|垂直|平行|共线|共面|中点|⟂|\\perp|\/\//.test(source) ||
        /^\s*(?:cube|pyramid|prism|regularPolygon|on(?:Line|Segment|Plane|Curve)|distance|collinear|coplanar|parallel|perpendicular|vec|dot)\s*\(/i.test(source)) throw error;
    try {
      const next=applyDefinition(doc,source);
      return doc.dimension==='2d'?{...next,objects:next.objects.map(o=>o.kind==='number'&&!doc.objects.some(old=>old.id===o.id)?{...o,hybridVariable:true}:o)}:next;
    }
    catch { throw error; }
  }
}

export function hybridSuggestions(doc: DrawingDocument, source: string): [string,string,string][] {
  const term = normalizedSolidCount(source.trim().replace(/\s+/g,'')).toLowerCase();
  if (!term) return [];
  const base: [string,string,string][] = [
    ['点P','空间自由点','P=(?,?,?)'],['直线l','自由直线','直线l'],['平面α','自由平面','平面α'],
    ['a=?','自由数值','a=?'],['AB','两点间的线段','A B'],
    ['E是BC中点','中点','E是线段BC的中点'],['G是ABC的重心','三角形重心','G是三角形ABC的重心'],
    ['I是ABC的内心','三角形内心','I是ABC的内心'],['H是ABC的垂心','三角形垂心','H是ABC的垂心'],
    ['M是ABC的外心','三角形外心','M是ABC的外心'],['M是圆c的圆心','圆心','M是c的圆心'],
    ['H是P到平面ABC的垂足','垂足','H是P到直线AB的垂足'],
    ['E是l与m的交点','交点','E是l与m的交点(1)'],['E是A关于l的对称点','轴对称点','E是A关于直线l的对称点'],
    ['P到平面ABC的距离为2','点到平面的距离','P到平面ABC的距离为2'],
    ['三角形ABC的面积为6','面积','三角形ABC的面积为6'],
    ['三棱锥P-ABC的体积为3','体积','三棱锥P-ABC的体积为3'],
    ['AB:CD=2:3','长度比','AB:CD=2:3'],['AB与CD等长','等长','AB与CD等长'],
    ['ABCD共圆','共圆','ABCD共圆，半径为2'],['ABCDE共球','共球','ABCDE共球'],
    ['三角形ABC与DEF相似','相似','三角形ABC与DEF相似'],['AB是圆c的直径','直径','AB是圆c的直径'],
    ...Array.from(defaults,([name,example]):[string,string,string]=>[name,name,example]),
    ...Object.entries(conditionLabels).map(([kind,label]):[string,string,string]=>[conditionExamples[kind as keyof typeof conditionExamples],label,conditionExamples[kind as keyof typeof conditionExamples]]),
  ];
  const simple = base.filter(row=>row.some(s=>s.toLowerCase().replace(/\s+/g,'').includes(term)));
  const incidence = source.match(/^(.*(?:在|属于)\s*)([A-Za-zα-ωΑ-Ω0-9_]*)$/);
  if (incidence) return doc.objects.filter(o=>(o.symbol?.startsWith(incidence[2])||o.hybridFrame&&o.name.startsWith(incidence[2]))&&['line','segment','curve','polygon','triangle'].includes(o.kind))
    .slice(0,8).map(o=>[`${incidence[1]}${o.hybridFrame?o.name:o.symbol}上`,o.name,'引用画布对象']);
  const point = source.match(/^([A-Za-z][A-Za-z0-9_]*)$/);
  if (point && doc.objects.some(o=>o.kind==='point'&&o.symbol===point[1])) simple.unshift([`${point[1]}在`, '点在对象上','P在l上']);
  return simple.slice(0,8);
}

/** Objects and conditions share one input, with or without visible axes. */
export function appendHybridInput(doc:DrawingDocument,raw:string):DrawingDocument {
  const prepared=raw.replace(/在\s*(?:△|三角形)\s*([A-Z][A-Za-z0-9_]*)\s*中[，,]?/g,'三角形 $1；');
  const lines:string[]=[];let depth=0,quote='',start=0;
  for(let i=0;i<prepared.length;i++){
    const c=prepared[i];
    if(quote){if(c===quote&&prepared[i-1]!=='\\')quote='';continue;}
    if(c==='"'||c==="'"){quote=c;continue;}
    if('([{（'.includes(c))depth++;
    if(')]}）'.includes(c))depth--;
    if(depth===0&&(/[；;。\n]/.test(c)||c==='，'&&/^[A-Za-z∠点过取作]/.test(prepared.slice(i+1).trim())&&!/交于\s*[A-Z]$/.test(prepared.slice(start,i)))){
      if(prepared.slice(start,i).trim())lines.push(prepared.slice(start,i).trim());start=i+1;
    }
  }
  if(prepared.slice(start).trim())lines.push(prepared.slice(start).trim());
  if(!lines.length)throw Error('请输入对象或条件');
  return lines.reduce((next,line)=>{const source=naturalHybridSource(next,line);return source!==line&&source.includes("；")?appendHybridInput(next,source):appendHybridSingle(next,source);},doc);
}

function naturalHybridSource(doc:DrawingDocument,raw:string):string {
  let s=raw.trim().replace(/^(?:已知|设|取|作|连接)\s*/,'').replace(/[：]/g,':');
  const restricted=s.match(/^(.*=.*)\(([^()]*(?:>|<|≥|≤)[^()]*)\)$/);
  if(restricted)return `${restricted[1]}；${restricted[2]}`;
  const through=s.match(/^过(?:点)?\s*([A-Za-z][A-Za-z0-9_]*)\s*的?直线\s*([A-Za-z][A-Za-z0-9_]*)$/);
  if(through&&doc.dimension!=='2d')return `直线 ${through[2]}；${through[1]}在直线${through[2]}上`;
  const intersections=s.match(/^(?:直线)?\s*([A-Za-z][A-Za-z0-9_]*)\s*(?:与|和)(?:曲线|椭圆|双曲线|抛物线|圆)?\s*([A-Za-z][A-Za-z0-9_]*)\s*交于\s*([A-Z])[,，、]\s*([A-Z])(?:两点)?$/);
  if(intersections)return `${intersections[3]}是${intersections[1]}与${intersections[2]}的交点(1)；${intersections[4]}是${intersections[1]}与${intersections[2]}的交点(2)`;
  s=s.replace(/^在\s*(?:△|三角形)\s*([A-Z][A-Za-z0-9_]*)\s*中[，,]?/,'三角形 $1');
  s=s.replace(/^(?:椭圆|双曲线|抛物线|圆|曲线)\s*([A-Za-z][A-Za-z0-9_]*)\s*(?:的方程(?:为|是)?|为|:)\s*/, '$1:');
  s=s.replace(/^点\s*([A-Za-z][A-Za-z0-9_]*)\s*(\([^()]*\))$/, '$1=$2');
  const slope=s.match(/^(?:直线|线段)?\s*([A-Z][A-Za-z0-9_ ]*)\s*的?斜率\s*(?:为|是|等于|=)\s*(.+)$/);
  if(slope){const [a,b]=entity(slope[1],Object.keys(namesForPoints(doc)));if(!a||!b)throw Error('斜率需要两个点');return `y(${b})-y(${a})=(${slope[2]})*(x(${b})-x(${a}))；x(${b})!=x(${a})`;}
  const focus=s.match(/^([A-Za-z][A-Za-z0-9_]*)\s*(?:为|是)\s*([A-Za-z][A-Za-z0-9_]*)\s*的(左|右|上|下)?焦点$/);
  if(focus)return `${focus[1]}=Focus(${focus[2]},${/右|上/.test(focus[3]??'')?2:1})`;
  if(doc.dimension==='2d') {
    const declaredTriangle=[...(doc.hybrid?.conditions??[])].reverse().find(row=>/三角形/.test(row.source)&&Object.keys(row.points).length===3);
    const triangle=[...doc.objects].reverse().find(o=>(o.kind==='triangle'||o.kind==='polygon')&&o.points.length===3)??(declaredTriangle?{points:Object.values(declaredTriangle.points).map(p=>p.id)}:undefined);
    if(triangle&&'points' in triangle){
      const names=triangle.points.map(id=>doc.objects.find(o=>o.id===id)?.symbol);
      if(names.every(Boolean)){
        const [a,b,c]=names as string[];
        const sides:Record<string,string>={a:`${b}${c}`,b:`${c}${a}`,c:`${a}${b}`};
        const angles:Record<string,string>={[a]:`${c},${a},${b}`,[b]:`${a},${b},${c}`,[c]:`${b},${c},${a}`};
        s=s.replace(/\b(sin|cos|tan)\s+([A-Z])\b/g,(_,fn:string,n:string)=>angles[n]?`${fn}(angle(${angles[n]}))`:`${fn} ${n}`);
        const angle=s.match(/^([A-Z])\s*=\s*(.+)$/);
        if(angle&&!angle[2].includes(',')&&angles[angle[1]])s=`angle(${angles[angle[1]]})=${angle[2]}`;
        if(s.includes('=')&&!s.includes(':')&&!s.includes('=('))s=s.replace(/\b[abc]\b/g,n=>doc.objects.some(o=>o.symbol===n)?n:`(${sides[n]})`);
      }
    }
  }
  return s;
}
