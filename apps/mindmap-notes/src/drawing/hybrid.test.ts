import { describe,expect,it } from 'vitest';
import { assertCoordinateReferences, project, resolveGeometry } from './geometry';
import { norm, sub } from './constraints/math';
import { faceConstruction, hybridPointDof } from './hybridGeometry';
import { ambiguousPointPath, appendHybridInput, hybridCondition, hybridShapeDefault, hybridSuggestions } from './hybridInput';
import { assertHybridConditions, hybridStatements, solveHybrid } from './hybridSolver';
import { applyDefinition, normalizeDrawing } from './model';
import { cameraForBase, pointOnPath, stagedPoint, initialTool } from './interaction';
import { pointAt } from './parametric';
import { applyCoordinateFrame, reflectDrawing } from './constraints/rebase';
import {labelRuns,sceneFor} from './scene';
import { newDrawing, type DrawingDocument, type DrawingPoint, type Vec3 } from './types';

const fresh=()=>normalizeDrawing({...newDrawing(),dimension:'3d',view:{...newDrawing().view,mode:'space',angle:-22,pitch:20},hybrid:{active:true,conditions:[]}});
const input=(...sources:string[])=>sources.reduce((d,s)=>normalizeDrawing(solveHybrid(appendHybridInput(d,s))),fresh());
const object=(d:DrawingDocument,name:string)=>d.objects.find(o=>o.symbol===name||o.name===name)!;
const point=(d:DrawingDocument,name:string)=>object(d,name) as DrawingPoint;
const pos=(d:DrawingDocument,name:string)=>resolveGeometry(d).points.get(point(d,name).id)!.p;
const expectPoint=(p:Vec3,q:Vec3)=>p.forEach((n,i)=>expect(n).toBeCloseTo(q[i],5));

describe('spatial mixed drawing',()=>{
  it('applies the textbook qualifiers in Chinese shape declarations',()=>{
    for(const [source,faces] of [
      ['三角形 ABC',1],['直角三角形 ABC',1],['等腰三角形 ABC',1],['等腰直角三角形 ABC',1],
      ['等腰梯形 ABCD',1],['直角梯形 ABCD',1],['长方形 ABCD',1],['凸5边形 ABCDE',1],
      ['长方体 ABCD–A_1B_1C_1D_1',6],['正四面体 ABCD',4],
    ] as const){
      const doc=input(source);
      expect(doc.objects.filter(o=>o.hybridShape)).toHaveLength(faces);
      expect(doc.hybrid!.conditions).toHaveLength(1);
    }
    const fixed=input('A=(0,0,0)','B=(4,0,0)','C=(0,3,0)');
    expect(()=>solveHybrid(appendHybridInput(fixed,'等腰直角三角形 ABC'))).toThrow();
  });

  it('accepts compact indexed names in mixed declarations, congruence and parallel conditions',()=>{
    const doc=input('三角形 ABC','三角形 A1B1C1','三角形ABC与三角形A1B1C1全等','AC // A1C1');
    expect(doc.hybrid!.conditions).toHaveLength(4);
    expect(doc.objects.filter(o=>o.kind==='point').map(o=>o.symbol)).toEqual(
      expect.arrayContaining(['A_1','B_1','C_1']));
    expect(doc.objects.some(o=>o.symbol==='A1')).toBe(false);
    const geometry=resolveGeometry(doc);
    expect(hybridStatements(doc.hybrid!.conditions[2],geometry).flat().filter(p=>'math'in p))
      .toEqual(expect.arrayContaining([expect.objectContaining({math:expect.stringContaining('A_{1}B_{1}C_{1}')})]));
  });

  it('reuses legacy point IDs and typesets their numeric suffixes after reopening',()=>{
    const older=input('A=(0,0,0)','B=(4,0,0)','C=(0,3,0)','A1=(0,0,2)','B1=(4,0,2)','C1=(0,3,2)');
    for(const o of older.objects)if(o.kind==='point'&&o.symbol?.endsWith('_1'))o.name=o.symbol=o.symbol.replace('_1','1');
    const restored=normalizeDrawing(JSON.parse(JSON.stringify(older)));
    const next=solveHybrid(['三角形 A1B1C1','三角形ABC与三角形A1B1C1全等','AC // A1C1'].reduce(appendHybridInput,restored));
    expect(next.objects.filter(o=>o.kind==='point').map(o=>o.id)).toEqual(restored.objects.filter(o=>o.kind==='point').map(o=>o.id));
    const label=sceneFor(next,[],[1000,700]).texts.find(t=>t.owner===point(next,'A1').id)!;
    expect(labelRuns(label.text)).toContainEqual({text:'1',script:'sub'});
    expect(hybridStatements(next.hybrid!.conditions[0],resolveGeometry(next)).flat())
      .toContainEqual({math:'A_{1}B_{1}C_{1}'});
  });

  it('accepts Chinese measurements and relations and creates points on named planes and circles',()=>{
    const doc=input('A=(0,0,0)','B=(4,0,0)','C=(0,3,0)','D=(4,3,0)','P=(0,0,2)',
      'P到平面ABC的距离为2','P距点A的距离是2','P到直线AB距离等于2','线段 AB 的长度为 4',
      '三角形ABC的面积为6','三角形ABC的外接圆半径是5/2','AB:AC=4:3','AB与CD等长',
      '角BAC的余弦值为0','三角形ABC与三角形DCB全等','三角形ABC相似于三角形DCB',
      'ABCD共圆，半径为5/2','ABCDP共球','三棱锥P-ABC的体积为4');
    expect(doc.hybrid!.conditions).toHaveLength(14);
    const sources=input('A=(0,0,0)','B=(4,0,0)','C=(0,3,0)','D=(2,0,0)','G=(2,2,0)',
      'c=Circle(D,2)','AB是圆c的直径','Q在圆c上','R在平面ABC上','平面α','S在平面α上');
    expect(norm(sub(pos(sources,'Q'),pos(sources,'D')))).toBeCloseTo(2,5);
    expect(pos(sources,'R')[2]).toBeCloseTo(0,5);
    expect(pos(sources,'S')[2]).toBeCloseTo(0,5);
  });

  it('keeps other free vertices still when dragging a constrained point',()=>{
    const d=input('A=(?,?,?)','B=(4,0,0)','M在直线AB上');
    const moved=solveHybrid(d,{id:point(d,'M').id,screen:project([2,4,0],d)});
    expectPoint(pos(moved,'A'),[0,0,0]);
    expectPoint(pos(moved,'B'),[4,0,0]);
    expect(pos(moved,'M')[1]).toBeCloseTo(0,5);
  });

  it('creates only the bare scalar and accepts higher side counts and quadrilaterals',()=>{
    const plain=applyDefinition(fresh(),'m');
    const mixed=appendHybridInput(fresh(),'m');
    for(const d of [plain,mixed]){
      expect(d.objects.flatMap(o=>o.kind==='number'?[[o.symbol,o.value]]:[])).toEqual([['m',1]]);
    }
    expect(hybridShapeDefault('10棱柱')).toContain('ABCDEFGHIJ');
    expect(input('10棱锥 P-ABCDEFGHIJ').objects.filter(o=>o.hybridShape)).toHaveLength(11);
    expect(input('六棱柱 ABCDEF-A_1B_1C_1D_1E_1F_1').objects.filter(o=>o.hybridShape)).toHaveLength(8);
    expect(input('一般四边形 ABCD','梯形 EFGH').objects.filter(o=>o.hybridShape)).toHaveLength(2);
  });

  it('offers and builds qualified shapes as one editable condition without duplicating the base',()=>{
    expect(hybridShapeDefault('正 ６ 边形')).toBe('正六边形 ABCDEF');
    expect(hybridShapeDefault('正6棱锥')).toBe('正六棱锥 P-ABCDEF');
    expect(hybridShapeDefault('直3棱柱')).toBe('直三棱柱 ABC-A_1B_1C_1');
    expect(hybridSuggestions(fresh(),'正6棱锥').some(([s])=>s==='正六棱锥')).toBe(true);
    expect(input('正六边形 ABCDEF').objects.filter(o=>o.hybridShape)).toHaveLength(1);
    const pyramid=input('正6棱锥 P-ABCDEF');
    expect(pyramid.hybrid!.conditions).toHaveLength(1);
    expect(pyramid.objects.filter(o=>o.hybridShape)).toHaveLength(7);
    expect(hybridStatements(pyramid.hybrid!.conditions[0],resolveGeometry(pyramid))).toEqual([
      [{text:'正'},{text:'六棱锥 '},{math:'P-ABCDEF'}],
    ]);
    expect(()=>assertHybridConditions(normalizeDrawing(JSON.parse(JSON.stringify(pyramid))))).not.toThrow();
    for(const declaration of ['正5棱柱 ABCDE-A_1B_1C_1D_1E_1','正五棱台 ABCDE-A_1B_1C_1D_1E_1']){
      expect(input(declaration).objects.filter(o=>o.hybridShape)).toHaveLength(7);
    }
  });

  it('keeps a right prism distinct from a regular prism and enforces the regular pyramid apex',()=>{
    const prism=input('A=(0,0,0)','B=(4,0,0)','C=(0,3,0)','D=(0,0,2)','E=(4,0,2)','F=(0,3,2)');
    expect(()=>solveHybrid(appendHybridInput(prism,'直三棱柱 ABC-DEF'))).not.toThrow();
    expect(()=>solveHybrid(appendHybridInput(prism,'正三棱柱 ABC-DEF'))).toThrow();
    const oblique=input('A=(0,0,0)','B=(4,0,0)','C=(0,3,0)','D=(1,0,2)','E=(5,0,2)','F=(1,3,2)');
    expect(()=>solveHybrid(appendHybridInput(oblique,'三棱柱 ABC-DEF'))).not.toThrow();
    expect(()=>solveHybrid(appendHybridInput(oblique,'直三棱柱 ABC-DEF'))).toThrow();
    const fixed=input('A=(0,0,0)','B=(2,0,0)','C=(2,2,0)','D=(0,2,0)','P=(1,0,2)');
    expect(()=>solveHybrid(appendHybridInput(fixed,'正四棱锥 P-ABCD'))).toThrow();
    const fitted=input('A=(0,0,0)','B=(2,0,0)','C=(2,2,0)','D=(0,2,0)','P=(?,?,2)','正四棱锥 P-ABCD');
    expectPoint(pos(fitted,'P'),[1,1,2]);
    expect(norm(sub(pos(fitted,'P'),pos(fitted,'A')))).toBeCloseTo(norm(sub(pos(fitted,'P'),pos(fitted,'C'))),5);
  });

  it('reflects the geometry and dependent coordinate expressions while preserving the camera',()=>{
    const d=input('A=(1,2,3)','B=(x(A)+1,y(A)+1,z(A)+1)');
    const flipped=reflectDrawing(d,'z');
    expectPoint(pos(flipped,'A'),[1,2,-3]);
    expectPoint(pos(flipped,'B'),[2,3,-4]);
    expect(flipped.view).toEqual(d.view);
    const reversed=reflectDrawing(d,'y');
    expectPoint(pos(reversed,'A'),[1,-2,3]);
    expectPoint(pos(reversed,'B'),[2,-3,4]);
    expect(reversed.view).toEqual(d.view);
  });

  it('fixes the current base on screen with axes hidden and uses visible coordinates when shown',()=>{
    const base=input('A=(0,0,3)','B=(2,0,3)','C=(0,2,5)','P=(0,0,5)',
      'Q=(x(P)+1,y(P)+2,z(P)+3)','平面ABC','m=2');
    const d=applyDefinition(base,'K_1=AxisPoint("y",m)');
    const face=d.objects.find(o=>o.kind==='polygon')!;
    if(face.kind!=='polygon')throw Error('Expected a polygon');
    const camera=cameraForBase(d,{id:face.id,owner:face.id,kind:'face',vertices:face.points,distance:0});
    const hidden={...d,view:{...d.view,camera,axes:false}};
    const flipped=reflectDrawing(hidden,'z');
    for(const name of ['A','B','C']){
      expectPoint(pos(flipped,name),pos(hidden,name));
      project(pos(flipped,name),flipped).forEach((value,i)=>expect(value).toBeCloseTo(project(pos(hidden,name),hidden)[i],7));
    }
    expectPoint(pos(flipped,'P'),[0,2,3]);
    expectPoint(pos(flipped,'Q'),[1,5,5]);
    expectPoint(pos(flipped,'K_1'),[0,-3,5]);
    expect(flipped.view).toEqual(hidden.view);
    expectPoint(pos(reflectDrawing(flipped,'z'),'Q'),pos(hidden,'Q'));

    const visible={...hidden,view:{...hidden.view,axes:true},coordinateFrame:{
      origin:[0,0,2] as Vec3,x:[1,0,0] as Vec3,y:[0,1,0] as Vec3,zSign:1 as const,
    }};
    const mirrored=reflectDrawing(visible,'z');
    expectPoint(pos(mirrored,'A'),[0,0,1]);
    expectPoint(pos(mirrored,'P'),[0,0,-1]);
    expect(mirrored.coordinateFrame).toEqual(visible.coordinateFrame);

    const flat={...d,view:{...d.view,mode:'plane' as const,axes:false}};
    const flatMirrored=reflectDrawing(flat,'z');
    expectPoint(pos(flatMirrored,'C'),[0,-2,5]);
    expect(project(pos(flatMirrored,'C'),flatMirrored)).toEqual([0,2]);
  });

  it('creates a closed polygon from segments and a polyhedron from its vertices',()=>{
    const d=input('A=(0,0,0)','B=(4,0,0)','C=(4,4,0)','D=(0,4,0)','P=(1,1,3)',
      'AB','BC','CD','DA');
    expect(d.objects.filter(o=>o.kind==='polygon')).toHaveLength(1);
    const poly=appendHybridInput(d,'多面体 ABCDP');
    const body=poly.objects.find(o=>o.kind==='solid')!;
    expect(poly.objects.filter(o=>o.kind==='polygon')).toHaveLength(5);
    const mesh=resolveGeometry(poly).meshes.find(m=>m.id===body.id)!;
    expect(mesh.edges).toHaveLength(8);
    expect(mesh.vertexIds).toHaveLength(5);
  });

  it('uses a side of an existing square to close a new face',()=>{
    const square=input('A=(0,0,0)','B=(2,0,0)','C=(2,2,0)','D=(0,2,0)','正方形ABCD');
    for(const height of [0,3]){
      const pointAdded=appendHybridInput(square,`E=(1,4,${height})`);
      const open=appendHybridInput(pointAdded,'CE');
      expect(open.objects.filter(o=>o.kind==='polygon')).toHaveLength(1);
      const closed=appendHybridInput(open,'DE');
      const faces=closed.objects.flatMap(o=>o.kind==='polygon'?[o.points.map(id=>closed.objects.find(p=>p.id===id)!.symbol).sort().join('')]:[]);
      expect(faces.sort()).toEqual(['ABCD','CDE']);
    }
  });

  it('keeps coordinate references fixed through direct and indirect edits',()=>{
    const d=input('A=(?,?,?)','B=(4,0,0)','C=(0,4,0)','E是BC中点');
    const ref=['A','B','E'].map(name=>point(d,name).id);
    const framed=applyCoordinateFrame({...d,coordinateFrame:{origin:[0,0,0],x:[1,0,0],y:[0,1,0],zSign:1}},ref);
    const direct=solveHybrid(framed,{id:ref[0],screen:project([2,0,0],framed)});
    expectPoint(pos(direct,'A'),[0,0,0]);
    const changed={...framed,objects:framed.objects.map(o=>o.id===point(framed,'C').id?
      {...point(framed,'C'),construction:{type:'free' as const,position:[0,5,0] as Vec3}}:o)};
    expect(()=>assertCoordinateReferences(changed)).toThrow(/参照点 E/);
    expect(()=>assertCoordinateReferences(normalizeDrawing(JSON.parse(JSON.stringify(framed))))).not.toThrow();
  });

  it('solves Chinese line-plane, plane-plane, and oriented dihedral angle statements',()=>{
    const d=input('A=(0,0,0)','B=(1,0,0)','C=(0,1,0)','D=(0,0,1)','E=(1,0,1)','F=(0,0,2)','G=(1,0,2)',
      'CD与平面DEFG所成的角的余弦值是 sqrt(2)/2','(平面)ABC、(平面)DEFG所成角的大小为90°',
      '二面角C-AB-D的正弦值是1');
    expect(()=>assertHybridConditions(d)).not.toThrow();
    const readable=d.hybrid!.conditions.flatMap(row=>hybridStatements(row,resolveGeometry(d))).flat()
      .map(part=>'text' in part?part.text:part.math).join('');
    expect(readable).toContain('余弦');
    expect(readable).toContain('二面角');
    expect(readable).toContain('共面');
    expect(readable).not.toContain('dihedral(');
    const withCollinearPrefix=input('A=(0,0,0)','B=(1,0,0)','C=(2,0,0)','D=(0,1,0)','P=(0,0,1)',
      'AP与ABCD所成角为90度');
    expect(()=>assertHybridConditions(withCollinearPrefix)).not.toThrow();
  });

  it('reports the conflicting plane points when a four-point plane is impossible',()=>{
    const d=input('A=(0,0,0)','B=(1,0,0)','C=(0,1,0)','D=(0,0,1)','E=(1,1,0)');
    expect(()=>solveHybrid(appendHybridInput(d,'AB与平面ABCD所成角为0'))).toThrow(/共面.*A B C D/);
    expect(()=>solveHybrid(appendHybridInput(d,'平面ABCD'))).toThrow(/共面.*A B C D/);
    expect(input('A=(0,0,0)','B=(1,0,0)','C=(1,1,0)','D=(0,1,0)','平面ABCD')
      .objects.some(o=>o.kind==='polygon'&&o.points.length===4)).toBe(true);
  });

  it('creates undeclared path points and distinguishes segment, line, and directed ray',()=>{
    const d=input('A=(0,0,0)','B=(1,0,0)');
    expect(ambiguousPointPath(d,'M在AB上')).toEqual({point:'M',ends:['A','B']});
    expect(ambiguousPointPath(d,'M在射线AB上')).toBeUndefined();
    for(const [kind,expected] of [['线段',1],['直线',2],['射线',2]] as const){
      const created=solveHybrid(appendHybridInput(d,`M在${kind}AB上`));
      expectPoint(pos(created,'M'),[.5,0,0]);
      const result=solveHybrid(created,{id:point(created,'M').id,screen:project([2,0,0],created)});
      expectPoint(pos(result,'M'),[expected,0,0]);
      if(kind==='射线'){
        const back=solveHybrid(created,{id:point(created,'M').id,screen:project([-2,0,0],created)});
        expectPoint(pos(back,'M'),[0,0,0]);
      }
    }
  });

  it('draws segments from point names and reuses existing segments and prism edges',()=>{
    const d=input('三棱柱 ABC-A_1B_1C_1');
    expect(appendHybridInput(d,'AA_1')).toBe(d);
    const diagonal=appendHybridInput(d,'C_1 A');
    expect(diagonal.objects.filter(o=>o.kind==='segment')).toHaveLength(1);
    expect(appendHybridInput(diagonal,'线段 A C_1')).toBe(diagonal);
  });

  it('declares points directly from unique constructions and preserves IDs on redefinition',()=>{
    const d=input('A=(0,0,0)','B=(4,0,0)','C=(0,2,0)','P=(2,1,3)',
      'E是BC中点','G为三角形ABC的重心','H是P到平面ABC的垂足','F是P到直线AB的垂足','division(M, AB, 3)');
    expectPoint(pos(d,'E'),[2,1,0]);
    expectPoint(pos(d,'G'),[4/3,2/3,0]);
    expectPoint(pos(d,'H'),[2,1,0]);
    expectPoint(pos(d,'F'),[2,0,0]);
    expectPoint(pos(d,'M'),[3,0,0]);
    expect(d.hybrid?.conditions).toHaveLength(0);
    const redefined=appendHybridInput(d,'E是线段 AC 的中点');
    expect(point(redefined,'E').id).toBe(point(d,'E').id);
    expectPoint(pos(redefined,'E'),[0,1,0]);
  });

  it('requires a branch only when an intersection is ambiguous',()=>{
    const d=input('A=(0,0,0)','B=(4,0,0)','C=(0,2,0)','l=Line(A,B)','m=Line(A,C)',
      'J是l和m的交点','R是C关于直线l的对称点','c=Circle(A,2)','M是圆c的圆心');
    expectPoint(pos(d,'J'),[0,0,0]);
    expectPoint(pos(d,'R'),[0,-2,0]);
    expectPoint(pos(d,'M'),[0,0,0]);
    expect(()=>appendHybridInput(d,'Q是l与c的交点')).toThrow('多个交点');
    expect(appendHybridInput(d,'Q是l与c的交点(1)').objects.some(o=>o.symbol==='Q')).toBe(true);
  });

  it('keeps fixed world coordinates when dragging and restores mobility after removal',()=>{
    const d=input('P=(1,2,?)','A=(0,0,0)','B=(1,0,0)','C=(0,1,0)','P在ABC上');
    const target={id:point(d,'P').id,screen:project([1,2,4],d)};
    expectPoint(pos(solveHybrid(d,target),'P'),[1,2,0]);
    const removed=solveHybrid({...d,hybrid:{active:false,conditions:[]}});
    const moved=solveHybrid(removed,target);
    expectPoint(pos(moved,'P'),[1,2,4]);
    expect(hybridPointDof(point(moved,'P'))).toBe(1);
  });

  it('treats free canvas points and snapped points as model inputs',()=>{
    let d=input('A=(0,0,0)','B=(2,0,0)','C=(0,2,0)','s=Segment(A,B)');
    const add=(position:Vec3,construction?:DrawingPoint['construction'])=>{
      const {id,state}=stagedPoint(d,initialTool('point'),{position,hint:'',construction});
      d={...d,objects:[...d.objects,...state.staged]};
      return d.objects.find(o=>o.id===id) as DrawingPoint;
    };
    const free=add([4,2,2]), line=add([1,0,0],pointOnPath(d,object(d,'s').id,[1,0,0]));
    const face=add([.5,.5,0],faceConstruction(d,['A','B','C'].map(n=>point(d,n).id),[.5,.5,0]));
    expect([free,line,face].map(hybridPointDof)).toEqual([3,1,2]);
    const moved=solveHybrid(d,{id:line.id,screen:project([4,0,0],d)});
    expectPoint(pos(moved,line.symbol!),[2,0,0]);
    const movedFace=solveHybrid(d,{id:face.id,screen:project([1,1,0],d)});
    expectPoint(pos(movedFace,face.symbol!),[1,1,0]);
  });

  it('fits a partially free point in world coordinates and preserves explicit coordinates',()=>{
    const d=input('P=(1,2,?)','A=(1,2,4)','B=(0,2,3)','C=(0,3,3)','D=(1,2,3)','P在BCD上');
    expectPoint(pos(d,'P'),[1,2,3]);
    expectPoint(pos(d,'A'),[1,2,4]);
    expect(hybridPointDof(point(d,'P'))).toBe(1);
    expect(hybridPointDof(point(d,'A'))).toBe(0);
    const reopened=normalizeDrawing(JSON.parse(JSON.stringify(d)));
    expectPoint(pos(reopened,'P'),[1,2,3]);
  });

  it('solves a scalar referenced by a geometric condition and a dependent point',()=>{
    const d=input('A=(0,0,0)','B=(3,0,0)','a=?','C=(a,2,?)','c=Parametric(a*cos(t),a*sin(t),0,2*pi)','AB=a');
    expect(resolveGeometry(d).numbers.get(object(d,'a').id)).toBeCloseTo(3,5);
    expectPoint(pos(d,'C'),[3,2,0]);
    expect(pointAt(resolveGeometry(d).curves.get(object(d,'c').id)!,0)[0]).toBeCloseTo(3,5);
    let large=input('A=(0,0,0)','B=(12,0,0)','a=?');
    large=solveHybrid(large,{id:object(large,'a').id,value:0});
    large=solveHybrid(appendHybridInput(large,'AB=a'));
    expect(resolveGeometry(large).numbers.get(object(large,'a').id)).toBeCloseTo(12,5);
  });

  it('handles line and plane aliases, LaTeX, and point incidences',()=>{
    const d=input('直线l','平面α','点P','P在l上','P在平面α上','l\\perp α');
    expect(object(d,'l').hybridFrame?.values).toHaveLength(4);
    expect(object(d,'α').hybridFrame?.values).toHaveLength(3);
    expect(d.hybrid?.conditions).toHaveLength(3);
    expect(hybridSuggestions(d,'P在l')[0]?.[0]).toBe('P在l上');
    const fixed=input('A=(0,0,0)','B=(3,0,0)','直线l','直线 l 垂直于 AB');
    expect(()=>assertHybridConditions(fixed)).not.toThrow();
  });

  it('declares cube and pyramid with ordinary, reusable vertices',()=>{
    const d=input('正方体ABCD-A_1B_1C_1D_1');
    expect(d.objects.filter(o=>o.hybridShape)).toHaveLength(6);
    expect(hybridShapeDefault('三棱锥')).toBe('三棱锥 P-ABC');
    expect(input('三棱锥P-ABC').objects.filter(o=>o.hybridShape)).toHaveLength(4);
    expect(input('等边三角形 ABC').objects.filter(o=>o.hybridShape)).toHaveLength(1);
    expect(input('三棱柱ABC-A_1B_1C_1').objects.filter(o=>o.hybridShape)).toHaveLength(5);
    expect(input('圆锥O_1 P A').objects.some(o=>o.hybridShape&&o.kind==='solid'&&o.shape==='cone')).toBe(true);
    const removed=normalizeDrawing(solveHybrid({...d,hybrid:{active:true,conditions:[]}}));
    expect(removed.objects.some(o=>o.hybridShape||o.kind==='solid')).toBe(false);
  });

  it('supports circle incidences and diameters through existing curve constructions',()=>{
    const d=input('A=(2,0,0)','B=(-2,0,0)','c=Circle(O,2)','onCurve(A B,c)','diameter(AB,c)');
    expect(()=>assertHybridConditions(d)).not.toThrow();
  });

  it('rejects inconsistent changes and keeps disconnected groups independent',()=>{
    const d=input('A=(0,0,0)','B=(3,0,0)','P=(1,2,?)','a=?','AB=a','C=(0,0,2)','D=(2,0,2)','E=(0,2,2)','P在CDE上');
    const b=point(d,'B');
    expect(()=>assertHybridConditions({...d,objects:d.objects.map(o=>o.id===b.id?{...b,construction:{type:'free',position:[4,0,0]}}:o)})).toThrow('AB=a');
    expect(()=>solveHybrid(appendHybridInput(d,'AB=9'))).toThrow();
    expectPoint(pos(d,'P'),[1,2,2]);
  });

  it('rejects unsolved or degenerate submissions without changing the existing model',()=>{
    const d=input('A=(0,0,0)','B=(0,0,0)','点P');
    expect(()=>solveHybrid(appendHybridInput(d,'P在AB上'),undefined,0)).toThrow();
    expect(d.hybrid?.conditions).toHaveLength(0);
  });

  it('binds condition references by ID and keeps vector and length syntax distinct',()=>{
    const d=input('A=(0,0,0)','B=(1,0,0)','C=(2,0,0)','vec(AB)=vec(BC)','AB=BC');
    const renamed={...d,objects:d.objects.map(o=>o.symbol==='A'?{...o,name:'Q',symbol:'Q'}:o)};
    expect(solveHybrid(renamed).hybrid?.conditions).toHaveLength(2);
    expect(()=>hybridCondition(d,'E在AB上')).toThrow('未定义点');
  });
});
