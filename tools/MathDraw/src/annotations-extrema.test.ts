import { expect, it } from "vitest";
import { newDrawing } from "./types";
import { applyDefinition, definition, normalizeDrawing } from "./model";
import { resolveGeometry } from "./geometry";
import { curveExtrema } from "./extrema";
import { sampleCurve } from "./curves";
import { sceneFor, shaftData, arrowData } from "./scene";

it("retains the original radical through editing and reopening a free point and a circle",()=>{
  let doc=applyDefinition(newDrawing(),"A=(2*sqrt(3)+1, sqrt(2))");
  doc=applyDefinition(doc,"C=Circle(A, sqrt(7)+1)");
  doc=normalizeDrawing(JSON.parse(JSON.stringify(doc)));
  const a=doc.objects.find(o=>o.symbol==="A")!, c=doc.objects.find(o=>o.symbol==="C")!;
  expect(definition(doc,a)).toContain("2*sqrt(3)+1");
  expect(definition(doc,c)).toContain("sqrt(7)+1");
  expect(resolveGeometry(doc).points.get(a.id)?.p[0]).toBeCloseTo(2*Math.sqrt(3)+1);
  doc=applyDefinition(doc,"A=(sqrt(5),2)",a.id);
  expect(definition(doc,doc.objects.find(o=>o.id===a.id)!)).toContain("sqrt(5)");
});

it("finds strict extrema and keeps an extremum linked to a moved parabola",()=>{
  const find=(source:string)=>{
    const doc=applyDefinition(newDrawing(),source), curve=[...resolveGeometry(doc).curves.values()][0];
    return {doc,curve,points:curveExtrema(curve,[-8,8,-8,8],sampleCurve(curve,[-8,8,-8,8]).paths)};
  };
  const {doc,curve,points}=find("C:y=(x-1)^2+2");
  expect(points).toHaveLength(1);
  expect(points[0].point[0]).toBeCloseTo(1);
  expect(points[0].point[1]).toBeCloseTo(2);
  const withPoint=applyDefinition(doc,'A=Extremum(C,"conic",2,1)');
  const changed=applyDefinition(withPoint,"C:y=(x-3)^2+4",curve.id);
  const point=changed.objects.find(o=>o.symbol==="A")!;
  const updated=resolveGeometry(changed).points.get(point.id)!.p;
  expect(updated[0]).toBeCloseTo(3);
  expect(updated[1]).toBeCloseTo(4);
  expect(find("C:y=x^3").points).toHaveLength(0);
  expect(find("C:y=sin(x)").points.some(p=>Math.abs(p.point[0]-Math.PI/2)<1e-6)).toBe(true);
  expect(find("C:x^2+y^2=4").points).toHaveLength(4);
});

it("renders only enabled coordinate marks, with saved offsets, exact radicals and two-place approximations",()=>{
  let doc=applyDefinition(newDrawing(),"A=(2*sqrt(3)+1,pi)");
  doc={...doc,axisFontSize:30,axisLabelOffsets:{x:[-80,38]},objects:doc.objects.map(o=>
    o.kind==="point"&&o.symbol==="A" ? {...o,coordinates:"axes",coordinateAxes:[true,false,false]} : o
  )};
  const size:[number,number]=[880,640];
  const scene=sceneFor(doc,[],size);
  expect(scene.paths.filter(p=>p.id.includes(":projection:"))).toHaveLength(1);
  expect(scene.texts.find(t=>t.axisLabel==="x")?.fontSize).toBe(30);
  const mark=scene.texts.filter(t=>t.coordinateAxis===0);
  expect(mark.map(t=>t.text).join("")).toContain("3");
  const next=sceneFor({...doc,objects:doc.objects.map(o=>o.kind==="point"&&o.symbol==="A"
    ? {...o,coordinateAxes:[true,true,false],coordinateOffsets:[[15,28],[-20,-5],[5,18]]} : o)},[],size);
  expect(next.texts.find(t=>t.coordinateAxis===0)!.p[0]-mark[0].p[0]).toBeCloseTo(10);
  expect(next.texts.filter(t=>t.coordinateAxis===1).map(t=>t.text).join("")).toContain("π");
  const numeric=sceneFor({...doc,objects:doc.objects.map(o=>o.kind==="point"&&o.symbol==="A"
    ? {...o,literalSource:undefined,coordinateAxes:[false,true,false]} : o)},[],size);
  expect(numeric.texts.filter(t=>t.coordinateAxis===1).map(t=>t.text).join("")).toContain("3.14");
});

it("shortens the thick shaft before its tip and widens the arrowhead",()=>{
  const path={id:"v",owner:"v",points:[[0,0],[40,0]] as [number,number][],width:10,arrow:true,dashed:false};
  expect(shaftData(path)).not.toContain("40");
  expect(arrowData(path.points,path.width)).toContain(",10.6");
  expect(arrowData(path.points,path.width)).toContain("M40,0");
});
