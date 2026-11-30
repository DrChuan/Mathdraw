import {it,expect} from 'vitest';
import {newDrawing} from './types';
import {horizontalAxes,translateAxes,flipPlanarY} from './planarAxes';
import {coordinateAxis,pointObject,resolveGeometry,project} from './geometry';
import {normalizeDrawing} from './model';
import {reflectDrawing} from './constraints/rebase';

it('makes a selected oblique line horizontal and keeps free geometry fixed',()=>{
  const d=newDrawing(),p=pointObject('A',[4,1,0]);d.objects.push(p);
  const next=horizontalAxes(d,[1,2,0],[4,5,0]);
  expect(coordinateAxis(next,'x').direction[0]).toBeCloseTo(Math.SQRT1_2);
  expect(project([1,2,0],next)[1]).toBeCloseTo(project([4,5,0],next)[1]);
  expect(resolveGeometry(next).points.get(p.id)!.p).toEqual([4,1,0]);
  expect(normalizeDrawing(JSON.parse(JSON.stringify(next))).coordinateFrame).toEqual(next.coordinateFrame);
});
it('moves the origin without changing directions and reverses only y',()=>{
  const d=horizontalAxes(newDrawing(),[1,2,0],[4,5,0]);
  const next=translateAxes(d,[3,4,0]);
  expect(coordinateAxis(next,'x').origin).toEqual([3,4,0]);
  expect(next.coordinateFrame!.x).toEqual(d.coordinateFrame!.x);
  expect(next.coordinateFrame!.y).toEqual(d.coordinateFrame!.y);
  const flipped=flipPlanarY(next);
  expect(flipped.coordinateFrame!.y).toEqual(next.coordinateFrame!.y.map(v=>-v));
  expect(flipPlanarY(flipped).coordinateFrame).toEqual(next.coordinateFrame);
});
it('reverses winding around the relocated and rotated x axis',()=>{
  const d=horizontalAxes(newDrawing(),[1,2,0],[4,5,0]);
  const p=pointObject('A',[1,4,0]);d.objects.push(p);
  const flipped=reflectDrawing(d,'y');
  expect(resolveGeometry(flipped).points.get(p.id)!.p[0]).toBeCloseTo(3);
  expect(resolveGeometry(flipped).points.get(p.id)!.p[1]).toBeCloseTo(2);
  const restored=reflectDrawing(flipped,'y');
  resolveGeometry(restored).points.get(p.id)!.p.forEach((v,i)=>expect(v).toBeCloseTo([1,4,0][i]));
});
