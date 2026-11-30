import {expect,it} from "vitest";
import {geometryNameSource} from "./geometryNames";
import {pointNames, parseConditions, segmentsFrom} from "./constraints/input";
import {newDrawing} from "./types";
import {applyDefinition, normalizeDrawing, resolveReference} from "./model";
import {labelRuns} from "./scene";
import {compileRecognition, parseExtraction} from "./recognition/model";
import {formatQuestionMath} from "./recognition/fulltext";

it("keeps prime marks, actual subscripts, and scientific notation distinct",()=>{
  expect(geometryNameSource(String.raw`A' A′ A″ A_{12} B₁ A^{\prime} 2e-8 "A1"`))
    .toBe('A_prime A_prime A_prime_prime A_12 B_1 A_prime 2e-8 "A1"');
  const points=pointNames("A A' B1 B2");
  expect(segmentsFrom("AA', B1B2",points)).toEqual([["A","A_prime"],["B_1","B_2"]]);
  expect(parseConditions("perpendicular(AA′,B1B2)",points)[0].refs).toEqual([["A","A_prime"],["B_1","B_2"]]);
  expect(labelRuns("A_12_prime")).toEqual([{text:"A",script:"normal"},{text:"12",script:"sub"},{text:"′",script:"normal"}]);
});

it("creates, references and reopens primed or indexed points and lines",()=>{
  let doc=newDrawing();
  for (const source of ["A1=(0,0)","A1'=(1,1)","l1=Line(A1,A1′)"]) doc=applyDefinition(doc,source);
  doc=normalizeDrawing(JSON.parse(JSON.stringify(doc)));
  expect(doc.objects.map(o=>o.symbol)).toEqual(expect.arrayContaining(["A_1","A_1_prime","l_1"]));
  expect(resolveReference(doc,"A1′")).toBe(resolveReference(doc,"A_1_prime"));
  expect(resolveReference(doc,"l1")).toBe(resolveReference(doc,"l_1"));
});

it("retains prime marks in transcribed text and compiles the recognized references",()=>{
  const text="已知点 A′、B1 和 B2，且 A′B1=2。";
  expect(formatQuestionMath(text)).toContain("$A'$");
  expect(formatQuestionMath(text)).toContain("$B_{1}$");
  const q=parseExtraction(JSON.stringify({
    mode:"spatial",points:"A′ B1 B2",segments:"A'B1,B1B2",
    scopes:[{id:"common",label:"公共题干"}],paragraphs:[{text,regions:["r1"]}],
    items:[{id:"item",role:"condition",text:"A′B1=2",source:"A'B1=2",regions:["r1"],scope:"common",enabled:true,necessary:true}],
  }),{image:"data:image/png;base64,AAAA",width:100,height:100,regions:[{id:"r1",text,box:[0,0,100,20]}]});
  const configuration=compileRecognition(q);
  expect(configuration.points).toBe("A_prime B_1 B_2");
  expect(parseConditions(configuration.conditions[0].source,pointNames(configuration.points))[0].refs).toEqual([["A_prime","B_1"]]);
});
