import {scalarHybridRelations,scalarHybridResidual} from './hybridScalar';
import {exactTriangleSystem} from './hybridTriangleExact';
import { conditionStatement, type StatementPart } from './constraints/statement';
import { symbolLatex } from './mathPreview';
import { circleCenter } from './conics';
import { solidObject } from './model';
import { curveFunction } from './constructions';
import { contradictions, evaluator } from './constraints/compile';
import { solveExactSystem } from './constraints/exactSystem';
import { templateFaces } from './constraints/faces';
import { parseConditions } from './constraints/input';
import { hybridShapeLabel, hybridShapeQualifier, parseHybridConditionSources } from './hybridInput';
import { add, cross, dot, mul, norm, sub, unit } from './constraints/math';
import { minimize } from './constraints/solver';
import { symbolicGeometry } from './constraints/symbolicGeometry';
import type { ConstraintProblem } from './constraints/types';
import { assertCoordinateReferences, dependencies, toPlane, fromPlane, isCoordinateReference, project, resolveLocusGeometry } from './geometry';
import { hybridFramePoints, hybridPointDof, pathBounds } from './hybridGeometry';
import { pointOnPath } from './interaction';
import { substituteNames } from './parameters';
import { defaultStyle, type DrawingDocument, type GeometryObject, type HybridCondition, type Vec2, type Vec3 } from './types';

export type HybridTarget = {id:string; screen:Vec2} | {id:string; value:number} | {id:string; handle:number; screen:Vec2};
type Geometry = ReturnType<typeof resolveLocusGeometry>;

function hybridReferences(row: HybridCondition): string[] {
  return [...Object.values(row.points).map(ref=>ref.id),...Object.values(row.numbers),
    ...(row.incidence ? [...row.incidence.points,row.incidence.object] : [])];
}

function conditionProblem(row: HybridCondition, geometry: Geometry, sample=false): ConstraintProblem {
  const substitutions = Object.fromEntries(Object.entries(row.numbers).map(([name,id],i)=>{
    const value = sample?i+1:geometry.numbers.get(id);
    if (value === undefined) throw Error(`数值 ${name} 暂时无效`);
    return [name,`(${value})`];
  }));
  const points = Object.keys(row.points);
  const planeBasis=(group:string[])=>{
    try{
      const positions=group.map(name=>coordinates(geometry,row.points[name]));
      for(let b=1;b<positions.length-1;b++)for(let c=b+1;c<positions.length;c++){
        const u=sub(positions[b],positions[0]),v=sub(positions[c],positions[0]);
        if(norm(cross(u,v))>1e-9*Math.max(1,norm(u)*norm(v)))
          return [group[0],group[b],group[c],...group.filter((_,i)=>i!==0&&i!==b&&i!==c)];
      }
    }catch{/* A temporarily invalid source is reported by the constraint verifier. */}
    return group;
  };
  const source=substituteNames(row.canonical,substitutions);
  const compound=source.includes('\n;\n')||hybridShapeQualifier(row.source);
  const conditions=compound?parseHybridConditionSources(source,points,row.id,planeBasis):parseConditions(source,points,row.id,[],planeBasis);
  return {mode:'spatial',points,segments:[],conditions};
}

export function hybridStatements(row:HybridCondition,geometry:Geometry):StatementPart[][] {
  if(row.scalar)return [[{math:row.source}]];
  const label=(id:string)=>geometry.objects.get(id)?.symbol??geometry.objects.get(id)?.name??id;
  if(row.incidence){
    const {object,points,diameter}=row.incidence;
    const source=geometry.objects.get(object);
    const kind=source?.kind==='line'?(source.ray?'射线':'直线'):
      source?.kind==='segment'?'线段':source?.kind==='triangle'||source?.kind==='polygon'?'平面':'曲线';
    const refs=points.map(id=>symbolLatex(label(id)));
    const target={math:symbolLatex(label(object))};
    return [diameter?[{math:refs.join('')},{text:' 是圆 '},target,{text:' 的直径'}]:
      [{math:refs.join('、')},{text:` 在${kind} `},target,{text:' 上'}]];
  }
  const name=(symbol:string)=>{
    const ref=row.points[symbol];
    if(!ref)return symbol;
    const object=geometry.objects.get(ref.id);
    return object?.hybridFrame?object.name:label(ref.id);
  };
  try{
    const statements=conditionProblem(row,geometry).conditions.map(condition=>conditionStatement(condition,[],name));
    const qualifier=hybridShapeQualifier(row.source);
    if(qualifier)return [[{text:qualifier},...statements[0]]];
    const shape=hybridShapeLabel(row.source);
    return shape?[[{text:`${shape} `},...statements[0].filter(part=>'math' in part)]]:statements;
  }
  catch{return [[{text:'条件的引用或数值暂时不可用'}]];}
}

function coordinates(g: Geometry, ref: HybridCondition['points'][string]): Vec3 {
  const object = g.objects.get(ref.id);
  if (ref.index === undefined) {
    const p = g.points.get(ref.id);
    if (p) return p.p;
  } else if (object?.kind === 'line' || object?.kind === 'segment' || object?.kind === 'vector') {
    const line = g.straightReference(object.id);
    const p = ref.index === 0 ? line.a : line.b;
    if (p) return p;
  } else if (object?.kind === 'polygon' || object?.kind === 'triangle') {
    const p = g.points.get(object.points[ref.index]);
    if (p) return p.p;
  }
  throw Error('条件引用的对象暂时无效');
}

function incidenceResidual(doc:DrawingDocument,g:Geometry,row:NonNullable<HybridCondition['incidence']>) {
  const points=row.points.map(id=>coordinates(g,{id}));
  const object=g.objects.get(row.object);
  if (!object) throw Error('条件引用的对象不存在');
  if (object.kind==='polygon'||object.kind==='triangle') {
    const plane=g.plane({type:'polygon',polygon:object.id}),normal=unit(cross(plane.u,plane.v));
    return points.flatMap(p=>[dot(sub(p,plane.origin),normal),0,0]);
  }
  const residual=points.flatMap((p,i)=>{
    const curve=object.kind==='curve'?g.curves.get(object.id):undefined;
    if(curve&&!curve.parametric){
      const frame=curve.frame??doc.planes.find(plane=>plane.id===curve.planeId)!;
      const [x,y]=toPlane(frame,p),f=curveFunction(curve),h=1e-5;
      const value=f(x,y),dx=(f(x+h,y)-f(x-h,y))/(2*h),dy=(f(x,y+h)-f(x,y-h))/(2*h);
      return [value/Math.max(1,Math.hypot(dx,dy)),dot(sub(p,frame.origin),unit(cross(frame.u,frame.v))),0];
    }
    const construction=pointOnPath(doc,object.id,p,undefined,g);
    if (construction.type!=='onPath') throw Error('不支持此路径');
    if (object.kind!=='curve') {
      const {a,b}=g.straightReference(object.id);
      return sub(p,add(a,mul(sub(b,a),construction.parameter)));
    }
    const id=`__hybrid_projection_${i}__`;
    const projection=resolveLocusGeometry({...doc,objects:[...doc.objects,{
      id,name:id,kind:'point',construction,coordinates:'none',showName:false,labelOffset:[0,0],style:defaultStyle(),
    }]}).points.get(id);
    if (!projection) throw Error('点在曲线上的投影暂时无效');
    return sub(p,projection.p);
  });
  if (row.diameter) {
    const curve=g.curves.get(row.object),center=curve&&!curve.parametric&&circleCenter(curve.equation);
    if (!center||!curve) throw Error('直径需要引用圆');
    const plane=curve.frame??doc.planes.find(p=>p.id===curve.planeId)!;
    residual.push(...sub(mul(add(points[0],points[1]),.5),fromPlane(plane,...center)));
  }
  return residual;
}

export function assertHybridConditions(doc:DrawingDocument):void {
  const rows=doc.hybrid?.conditions.filter(row=>row.enabled)??[];
  if (!rows.length) return;
  const geometry=resolveLocusGeometry(doc);
  for (const row of rows) {
    const valid=row.scalar?scalarHybridResidual(row,geometry.numbers,true,geometry.points,doc.coordinateFrame).every(n=>Math.abs(n)<3e-6):row.incidence
      ? incidenceResidual(doc,geometry,row.incidence).every(n=>Number.isFinite(n)&&Math.abs(n)<3e-6)
      : evaluator(conditionProblem(row,geometry)).verify(Object.values(row.points).flatMap(ref=>coordinates(geometry,ref))).valid;
    if (!valid) throw Error(`修改后不满足混合条件「${row.source}」`);
  }
}

function involvement(doc:DrawingDocument) {
  const rows=doc.hybrid?.conditions.filter(row=>row.enabled)??[];
  const objects=new Map(doc.objects.map(o=>[o.id,o]));
  const upstream=(roots:string[])=>{
    const ids=new Set<string>();
    function visit(id:string) {
      const root=id.split(':')[0];
      if (ids.has(root)) return;
      ids.add(root);
      const o=objects.get(root);
      if (o) [...dependencies(o),...(o.hybridHelper?[o.hybridHelper]:[])].forEach(visit);
    }
    roots.forEach(visit);
    return ids;
  };
  const refs=rows.map(row=>upstream(hybridReferences(row)));
  const adjustable=(id:string,target?:HybridTarget)=>{
    const o=objects.get(id);
    return !!o&&!o.locked&&!isCoordinateReference(doc,id)&&(o.kind==='point'?hybridPointDof(o)>0:
      !!o.hybridFrame||o.kind==='number'&&(!!o.hybridVariable||id===target?.id));
  };
  const connected=(ids:Set<string>,target?:HybridTarget,startingRow?:number)=>{
    const selected=new Set<number>(startingRow===undefined?[]:[startingRow]);
    let added=true;
    while (added) {
      added=false;
      refs.forEach((group,i)=>{
        if (selected.has(i)||![...group].some(id=>ids.has(id)&&adjustable(id,target))) return;
        selected.add(i);
        group.forEach(id=>ids.add(id));
        added=true;
      });
    }
    return {indices:selected,rows:[...selected].map(i=>rows[i]),ids};
  };
  return {rows,refs,connected,upstream};
}

export function hybridDrivers(doc:DrawingDocument):Set<string> {
  return new Set(involvement(doc).refs.flatMap(ids=>[...ids]));
}

type Variable = {id:string; initial:number; min?:number; max?:number; axis:number; tangent?:Vec2};

function variables(doc: DrawingDocument,ids:Set<string>,target?:HybridTarget): Variable[] {
  return doc.objects.flatMap((o):Variable[]=>{
    if (!ids.has(o.id)||o.locked||isCoordinateReference(doc,o.id)) return [];
    const make=(initial:number,axis:number,min?:number,max?:number)=>({id:o.id,axis,initial,min,max});
    if (o.hybridFrame) return o.hybridFrame.values.flatMap((v,i)=>doc.dimension==='2d'&&(i===1||i===3)?[]:[make(v,i)]);
    if (o.kind==='number'&&(o.hybridVariable||target?.id===o.id)&&!Object.keys(o.references).length)
      return [make(o.value,0)];
    if (o.kind!=='point'||!hybridPointDof(o)) return [];
    const c = o.construction;
    if (c.type==='free') return (o.hybridAxes??[0,1,2]).filter(axis=>doc.dimension!=='2d'||axis!==2).map(axis=>make(c.position[axis],axis));
    if (c.type==='planeOffset') return c.offset.slice(0,2).map((value,i)=>make(value,i));
    if (c.type==='onPath'&&c.seed) {
      const curve=resolveLocusGeometry(doc).curves.get(c.path);
      if (curve) {
        const f=curveFunction(curve),[x,y]=c.seed,h=1e-4;
        const a=f(x+h,y)-f(x-h,y),b=f(x,y+h)-f(x,y-h),length=Math.hypot(a,b);
        if (length>1e-12) return [{...make(0,0),tangent:[-b/length,a/length]}];
      }
    }
    if (c.type==='onPath'||c.type==='onAxis') return [make(c.parameter,0,...pathBounds(doc,o))];
    return [];
  });
}

/** Compile constraints to algebraic equations without freezing unknown geometry. */
export function exactHybridSystem(doc:DrawingDocument,budget=1000) {
  const triangle=exactTriangleSystem(doc,budget);if(triangle)return triangle;
  const graph=involvement(doc),ids=graph.upstream(graph.rows.flatMap(hybridReferences));
  const vars=variables(doc,ids),tokens=vars.map((_,i)=>`hybrid_${i}`),g=resolveLocusGeometry(doc);
  const unsupported:string[]=[],sources:string[]=[];
  const field=(id:string,axis:number,value:number)=>{
    const index=vars.findIndex(v=>v.id===id&&v.axis===axis);
    return index<0?`(${value})`:tokens[index];
  };
  const point=(id:string):string[]=>{
    const o=doc.objects.find(o=>o.id===id),p=g.points.get(id)?.p;
    if(!p||o?.kind!=='point'||!['free','origin'].includes(o.construction.type))throw Error('派生点需要符号坐标');
    return p.map((v,i)=>field(id,i,v));
  };
  for(const row of graph.rows){
    try{
      if(row.scalar){
        const values=Object.fromEntries(Object.entries(row.numbers).map(([name,id])=>[name,field(id,0,g.numbers.get(id)!)]));
        const source=row.canonical.replace(/\b([xyz])\(\s*([A-Za-z][A-Za-z0-9_]*)\s*\)/g,(_,axis:string,name:string)=>{
          const p=point(row.points[name].id),f=doc.coordinateFrame,index=['x','y','z'].indexOf(axis);
          return f?`(${[f.x,f.y,mul(cross(f.x,f.y),f.zSign)][index].map((v,i)=>`(${v})*((${p[i]})-(${f.origin[i]}))`).join('+')})`:`(${p[index]})`;
        });
        sources.push(...scalarHybridRelations(source).map(r=>substituteNames(`${r.left}${r.op}${r.right}`,values)));
      }else if(row.incidence){
        const curve=doc.objects.find(o=>o.id===row.incidence!.object);
        if(curve?.kind!=='curve'||curve.parametric||row.incidence.diameter)throw Error('该路径尚未编译为代数式');
        const plane=curve.frame??doc.planes.find(p=>p.id===curve.planeId)!;
        const values=Object.fromEntries(Object.entries(curve.parameters?.references??{}).map(([name,id])=>{
          const number=g.numbers.get(id);if(number===undefined)throw Error('曲线引用非标量对象');
          return [name,field(id,0,number)];
        }));
        const equation=substituteNames(curve.equation,values);
        for(const id of row.incidence.points){
          const p=point(id),uv=[plane.u,plane.v].map(v=>v.map((n,i)=>`(${n})*((${p[i]})-(${plane.origin[i]}))`).join('+'));
          sources.push(substituteNames(equation,{x:`(${uv[0]})`,y:`(${uv[1]})`}));
        }
      }else{
        const problem=conditionProblem(row,g),numbers=Object.fromEntries(Object.entries(row.numbers).map(([name,id])=>[name,field(id,0,g.numbers.get(id)!)]));
        const compiled=symbolicGeometry({...problem,conditions:problem.conditions.map(c=>({...c,source:substituteNames(c.source,numbers)}))},name=>point(row.points[name].id));
        if(!compiled.complete)throw Error('包含尚未支持的符号条件');
        sources.push(...compiled.sources);
      }
    }catch(error){unsupported.push(`${row.source}: ${(error as Error).message}`);}
  }
  // Fix rigid motion only when every involved object is a free planar point.
  const involved=[...ids].map(id=>doc.objects.find(o=>o.id===id)).filter(Boolean);
  if(doc.dimension==='2d'&&involved.length>=2&&involved.every(o=>o?.kind==='point'&&o.construction.type==='free'&&!o.parameters&&o.hybridAxes?.length===2)){
    const [a,b]=involved.map(o=>point(o!.id));
    sources.push(`${a[0]}=0`,`${a[1]}=0`,`${b[1]}=0`,`${b[0]}>0`);
  }
  const result=unsupported.length?undefined:solveExactSystem(sources,tokens,{initial:vars.map(v=>v.initial),deadline:Date.now()+budget});
  return {sources,tokens,variables:vars,unsupported,result};
}

function materialize(doc:DrawingDocument,vars:Variable[], values:number[]):DrawingDocument {
  const byId = new Map<string, [Variable,number][]>();
  vars.forEach((v,i)=>{
    const value = Math.max(v.min??-1e9,Math.min(v.max??1e9,values[i]));
    const list = byId.get(v.id)??[];
    list.push([v,value]);
    byId.set(v.id,list);
  });
  const helperPositions = new Map<string,Vec3>();
  const frames = new Map<string,NonNullable<GeometryObject['hybridFrame']>>();
  for (const o of doc.objects) {
    const edits=byId.get(o.id);
    if (!edits||!o.hybridFrame||!('points' in o)) continue;
    const frame={...o.hybridFrame,values:[...o.hybridFrame.values]};
    edits.forEach(([v,n])=>frame.values[v.axis]=n);
    frames.set(o.id,frame);
    hybridFramePoints(frame).forEach((p,i)=>helperPositions.set(o.points[i],p));
  }
  return {...doc,objects:doc.objects.map(o=>{
    if (frames.has(o.id)) return {...o,hybridFrame:frames.get(o.id)};
    const edits=byId.get(o.id), helper=helperPositions.get(o.id);
    if (helper && o.kind==='point') return {...o,construction:{type:'free',position:helper}};
    if (!edits?.length) return o;
    if (o.kind==='number') {
      const value=edits[0][1];
      return {...o,value,expression:String(value),slider:{...o.slider,min:Math.min(o.slider.min,Math.floor(value)),max:Math.max(o.slider.max,Math.ceil(value))}};
    }
    if (o.kind!=='point') return o;
    const c=o.construction;
    if (c.type==='free') {
      const position=[...c.position] as Vec3;
      edits.forEach(([v,n])=>position[v.axis]=n);
      const field=o.parameters?.fields['construction.position'];
      if (typeof field==='object') {
        const coordinates=[...field.coordinates];
        edits.forEach(([v,n])=>coordinates[v.axis]=String(n));
        const parameters={...o.parameters!,fields:{...o.parameters!.fields,'construction.position':{...field,coordinates}}};
        return {...o,construction:{...c,position},parameters};
      }
      return {...o,literalSource:undefined,construction:{...c,position}};
    }
    if (c.type==='planeOffset') return {...o,construction:{...c,offset:[edits[0][1],edits[1][1],0]}};
    if (c.type==='onPath'&&c.seed&&edits[0][0].tangent) {
      const [[v,amount]]=edits,[x,y]=c.seed;
      const seed:Vec2=[x+amount*v.tangent![0],y+amount*v.tangent![1]];
      return {...o,construction:{...c,seed,parameter:seed[0]}};
    }
    if (c.type==='onPath'||c.type==='onAxis') return {...o,literalSource:undefined,construction:{...c,parameter:edits[0][1]}};
    return o;
  })};
}

function installShapeObjects(doc:DrawingDocument):DrawingDocument {
  const geometry=resolveLocusGeometry(doc);
  const existing=doc.objects.filter(o=>o.hybridShape);
  const wanted=new Map<string,GeometryObject>();
  const roundShapes=new Set(['cylinder','cone','coneFrustum','sphere']);
  for (const row of doc.hybrid?.conditions??[]) {
    if (!row.enabled||row.incidence||row.scalar||Object.values(row.points).some(p=>p.index!==undefined)) continue;
    const problem=conditionProblem(row,geometry);
    const faceKeys=new Set<string>();
    for (const [i,face] of templateFaces(problem).entries()) {
      const boundary=JSON.stringify(face.map((a,j)=>[a,face[(j+1)%face.length]].sort()).sort());
      if(faceKeys.has(boundary))continue;
      faceKeys.add(boundary);
      const key=`${row.id}:face:${i}`,old=existing.find(o=>o.hybridShape===key&&o.kind==='polygon');
      wanted.set(key,{id:crypto.randomUUID(),name:'条件面',style:defaultStyle(),...old,kind:'polygon',points:face.map(n=>row.points[n].id),hybridShape:key});
    }
    for (const [i,c] of problem.conditions.entries()) {
      if (!roundShapes.has(c.kind)) continue;
      const key=`${row.id}:solid:${i}`,old=existing.find(o=>o.hybridShape===key&&o.kind==='solid');
      const shape=c.kind as 'cylinder'|'cone'|'coneFrustum'|'sphere';
      wanted.set(key,{...solidObject(shape),name:({cylinder:'圆柱',cone:'圆锥',coneFrustum:'圆台',sphere:'球'})[shape],
        ...old,kind:'solid',shape,hybridShape:key,construction:{type:'roundPoints',points:c.refs[0].map(n=>row.points[n].id)}});
    }
  }
  const removed=new Set(existing.filter(o=>!wanted.has(o.hybridShape!)).map(o=>o.id));
  for (const o of doc.objects) if (o.kind==='solid'&&o.construction?.type==='faces'&&o.construction.faces.some(id=>removed.has(id))) removed.add(o.id);
  if (doc.objects.some(o=>!removed.has(o.id)&&dependencies(o).some(id=>removed.has(id.split(':')[0]))))
    throw Error('形体仍被其他对象引用，请先处理这些引用');
  const known=new Set(existing.map(o=>o.hybridShape));
  const objects=doc.objects.filter(o=>!removed.has(o.id)).map(o=>o.hybridShape?wanted.get(o.hybridShape)??o:o);
  objects.push(...[...wanted].filter(([key])=>!known.has(key)).map(([,o])=>o));
  return {...doc,objects};
}

export function solveHybrid(doc:DrawingDocument,target?:HybridTarget,budget=750):DrawingDocument {
  const graph=involvement(doc);
  if ((doc.hybrid?.conditions.length??0)>200) throw Error('最多支持 200 条混合条件');
  const deadline=Date.now()+budget;
  if (target) {
    const {rows,ids}=graph.connected(graph.upstream([target.id]),target);
    return solveComponent(doc,rows,ids,deadline,target);
  }
  const done=new Set<number>();
  let next=doc;
  graph.rows.forEach((_,i)=>{
    if (done.has(i)) return;
    const group=graph.connected(new Set(graph.refs[i]),undefined,i);
    group.indices.forEach(j=>done.add(j));
    next=solveComponent(next,group.rows,group.ids,deadline);
  });
  return installShapeObjects(next);
}

function solveComponent(doc:DrawingDocument,rows:HybridCondition[],ids:Set<string>,deadline:number,target?:HybridTarget) {
  const pointDrag=target&&"screen" in target&&!("handle" in target);
  const vars=variables(doc,ids,target).filter(v=>!pointDrag||v.id===target.id).filter(v=>!target||!('handle' in target)||!!rows.length||v.id!==target.id||
    (target.handle===0?v.axis>=2:v.axis<2));
  const initial=vars.map(v=>v.initial);
  if (vars.length>100) throw Error('当前联动的未知量超过 100 个');
  const startGeometry=resolveLocusGeometry(doc);
  const checks=rows.map(row=>{
    const dynamic=Object.keys(row.numbers).length>0;
    let problem:ConstraintProblem|undefined;
    if (!row.incidence&&!row.scalar) {
      try {problem=conditionProblem(row,startGeometry);}
      catch (error) {if(!dynamic)throw error;problem=conditionProblem(row,startGeometry,true);}
    }
    const compiled=problem&&evaluator(problem);
    return {row,problem,compiled,count:row.scalar?scalarHybridRelations(row.canonical).length:compiled?.values(Array(problem!.points.length*3).fill(0)).length??3*((row.incidence?.points.length??1)+(row.incidence?.diameter?1:0)),
      dynamic};
  });
  const planeGroups=checks.flatMap(({problem,row})=>problem?.conditions.filter(c=>c.kind==='coplanar').map(c=>
    c.refs[0].map(name=>{
      const ref=row.points[name],object=ref&&startGeometry.objects.get(ref.id);
      return ref?.index!==undefined&&object&&(object.kind==='polygon'||object.kind==='triangle')?
        startGeometry.objects.get(object.points[ref.index])?.symbol??name:object?.symbol??name;
    }).join(' '))??[]);
  const planeWarning=planeGroups.length?`请检查这些平面的共面要求（${[...new Set(planeGroups)].join('、')}）。`:'';
  const errors=contradictions({points:[...new Set(checks.flatMap(c=>c.problem?.points??[]))],segments:[],
    conditions:checks.filter(c=>!c.dynamic).flatMap(c=>c.problem?.conditions??[])});
  // Aliases are local to each row. Check contradictions jointly only for shared point symbols.
  if (errors.length && rows.every(r=>Object.entries(r.points).every(([name,ref])=>!ref.index&&doc.objects.find(o=>o.id===ref.id)?.symbol===name))) throw Error(planeWarning+errors[0]);
  let latest:number[]|undefined, cached:{doc:DrawingDocument;g:Geometry}|undefined;
  const model=(x:number[])=>{
    if (cached&&latest?.every((n,i)=>n===x[i])) return cached;
    const next=materialize(doc,vars,x);
    latest=x;
    cached={doc:next,g:resolveLocusGeometry(next)};
    return cached;
  };
  const residual=(x:number[],verify=false)=>{
    const m=model(x);
    const rows=checks.flatMap(({row,compiled,count,dynamic})=>{
      try {
        if(row.scalar)return scalarHybridResidual(row,m.g.numbers,verify,m.g.points,m.doc.coordinateFrame);
        if (row.incidence) return incidenceResidual(m.doc,m.g,row.incidence);
        const e=dynamic?evaluator(conditionProblem(row,m.g)):compiled!;
        const positions=Object.keys(row.points).flatMap(n=>coordinates(m.g,row.points[n]));
        const check=verify?e.verify(positions):undefined;
        return check?[check.valid?0:1]:e.values(positions);
      } catch { return Array(verify?1:count).fill(100); }
    });
    for(const ref of doc.coordinateReferences??[]){
      const p=m.g.points.get(ref.id)?.p;
      rows.push(...(p?sub(p,ref.position):[100,100,100]));
    }
    return rows;
  };
  const valid=(x:number[])=>{
    const m=model(x);
    try{assertCoordinateReferences(m.doc,m.g);}catch{return false;}
    return residual(x,true).every(n=>Number.isFinite(n)&&Math.abs(n)<3e-6)&&
      [...m.g.errors.keys()].every(id=>startGeometry.errors.has(id)&&!ids.has(id));
  };
  const distance=(x:number[])=>{
    if (!target) return [];
    const {g}=model(x);
    if ('value' in target) return [(g.numbers.get(target.id)??0)-target.value];
    const obj=g.objects.get(target.id);
    const id='handle' in target&&obj&&'points' in obj?obj.points[target.handle]:target.id;
    const p=g.points.get(id)?.p;
    if (!p) return [100,100];
    const screen=project(p,doc);
    return [screen[0]-target.screen[0],screen[1]-target.screen[1]];
  };
  const result=(x:number[])=>{
    const m=model(x);
    const tangentPoints=new Set(vars.filter(v=>v.tangent).map(v=>v.id));
    const next=tangentPoints.size?{...m.doc,objects:m.doc.objects.map(o=>{
      if(o.kind!=='point'||o.construction.type!=='onPath'||!tangentPoints.has(o.id))return o;
      const p=m.g.points.get(o.id)?.p;
      return p?{...o,construction:pointOnPath(m.doc,o.construction.path,p,o.construction.parameter)}:o;
    })}:m.doc;
    return next;
  };
  if (!target&&valid(initial)) return result(initial);
  if(!target&&doc.dimension==='2d'&&rows.some(row=>row.scalar)){
    const analysis=exactHybridSystem({...doc,hybrid:{active:true,conditions:rows}},Math.max(1,Math.min(500,deadline-Date.now())));
    if(analysis.variables.length)for(const candidate of analysis.result?.candidates??[]){
      const values=vars.map(v=>{
        const index=analysis.variables.findIndex(other=>other.id===v.id&&other.axis===v.axis);
        return index<0?v.initial:candidate.values[index];
      });
      if(valid(values))return result(values);
    }
  }
  if (!target&&checks.length&&checks.every(c=>c.problem)&&vars.length<=18) {
    const pointIds=[...new Set(rows.flatMap(row=>Object.values(row.points).map(ref=>ref.id)))];
    const plainPoints=pointIds.length<=8&&rows.every(row=>Object.values(row.points).every(ref=>{
      const obj=startGeometry.points.get(ref.id)?.object;
      return ref.index===undefined&&obj?.construction.type==='free'&&!obj.parameters;
    }));
    const supported=new Set(['distance','ratio','division','vectorDot','pointLineDistance','pointPlaneDistance','area','volume','scalarEquation','vertexAngle','lineAngle']);
    if (plainPoints&&checks.every(c=>!c.dynamic||c.problem!.conditions.length===1&&supported.has(c.problem!.conditions[0].kind))) {
      const tokens=vars.map((_,i)=>`hybrid_${i}`);
      let exactConstants=true;
      const field=(id:string,axis:number,value:number)=>{
        const index=vars.findIndex(v=>v.id===id&&v.axis===axis);
        if (index>=0) return tokens[index];
        exactConstants&&=Number.isSafeInteger(value);
        return `(${value})`;
      };
      const systems=checks.map(({problem,row,dynamic})=>{
        const numbers=Object.fromEntries(Object.entries(row.numbers).map(([name,id])=>[name,field(id,0,startGeometry.numbers.get(id)!)]));
        const source=substituteNames(row.canonical,numbers);
        const compiled=dynamic?{...problem!,conditions:problem!.conditions.map(c=>({...c,source}))}:problem!;
        return symbolicGeometry(compiled,name=>{
          const ref=row.points[name];
          return coordinates(startGeometry,ref).map((n,i)=>field(ref.id,i,n));
        });
      });
      if (systems.every(s=>s.complete)) {
        const exact=solveExactSystem(systems.flatMap(s=>s.sources),tokens,{initial,deadline:Math.min(deadline,Date.now()+75)});
        if(exactConstants&&exact.complete&&exact.kind==='finite'&&!exact.candidates.length) throw Error(planeWarning+'条件矛盾，精确计算未得到可行实解');
        for (const candidate of exact.candidates) if(valid(candidate.values))return result(candidate.values);
      }
    }
  }
  const weight=target?1e4:1e2;
  const objective=(x:number[])=>residual(x).map(n=>n*weight);
  const extra=(x:number[])=>[...distance(x),...x.map((n,i)=>(n-initial[i])*(vars[i].id===target?.id?1e-5:1e-3))];
  let best:number[]|undefined, cost=Infinity;
  const consider=(x:number[])=>{
    if (!valid(x)) return;
    const score=extra(x).reduce((sum,n)=>sum+n*n,0);
    if (score<cost) {best=x;cost=score;}
  };
  if (target) consider(initial);
  for(let attempt=0;attempt<(target?1:5)&&Date.now()<deadline;attempt++){
    const seed=attempt===0?initial:initial.map((n,i)=>n+Math.sin((i+1)*47.3*(attempt+1))*attempt*.4);
    const fitted=minimize(objective,seed,deadline,new Map(),extra);
    consider(fitted);
    if (Date.now()<deadline) consider(minimize(residual,fitted,deadline));
    if (best&&!target) break;
  }
  if (!best) throw Error(planeWarning+'当前未找到满足全部条件的位置，请检查条件或调整初始位置');
  return result(best);
}

export const hybridProofSignature=(doc:DrawingDocument)=>JSON.stringify([doc.objects,doc.hybrid?.conditions,doc.planes,doc.coordinateFrame,doc.coordinateOriginId,doc.dimension]);
export function analyzeHybridExact(doc:DrawingDocument,budget=15000):DrawingDocument {
  const analysis=exactHybridSystem(doc,budget);
  const labels=Object.fromEntries(analysis.tokens.map((token,i)=>{
    const variable=analysis.variables[i],o=variable&&doc.objects.find(o=>o.id===variable.id);
    return [token,token.startsWith('side_')?token.slice(5):token==='triangle_h'?'4S':o?`${o.symbol??o.name}${o.kind==='point'?'.'+['x','y','z'][variable.axis]:''}`:token];
  }));
  return {...doc,hybrid:{active:true,conditions:[],...doc.hybrid,exact:{signature:hybridProofSignature(doc),labels,result:analysis.result,unsupported:analysis.unsupported}}};
}
