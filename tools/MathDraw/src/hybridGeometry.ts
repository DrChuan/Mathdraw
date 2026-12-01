import { add, cross, dot, mul, norm, perpendicular, sub, unit } from './constraints/math';
import { resolveLocusGeometry } from './geometry';
import type { DrawingDocument, DrawingPoint, GeometryObject, Vec3 } from './types';

export function hybridPointDof(point: DrawingPoint): number {
  if (point.locked || point.constraintSet || point.hybridHelper) return 0;
  const c = point.construction;
  if (c.type === 'free') return point.hybridAxes?.length ?? (point.parameters ? 0 : 3);
  if (c.type === 'onPath' || c.type === 'onAxis') return point.parameters ? 0 : 1;
  return point.hybridFace && c.type === 'planeOffset' ? 2 : 0;
}

export function hybridFramePoints(frame: NonNullable<GeometryObject['hybridFrame']>): Vec3[] {
  const [axis, u, v] = frame.axes;
  const [a, b, c, d] = frame.values;
  const horizontal=add(mul(axis,Math.cos(a)),mul(u,Math.sin(a)));
  const direction=add(mul(horizontal,Math.cos(b)),mul(v,Math.sin(b)));
  const lateral=add(mul(axis,-Math.sin(a)),mul(u,Math.cos(a)));
  const vertical = cross(direction, lateral);
  if (d !== undefined) {
    const p = add(frame.origin??[0,0,0],add(mul(lateral, c), mul(vertical, d)));
    return [p, add(p, direction)];
  }
  const p = add(frame.origin??[0,0,0],mul(direction, c));
  return [p, add(p, mul(lateral, 3)), add(p, mul(vertical, 3))];
}

export function frameAxes(direction: Vec3): Vec3[] {
  const axis = unit(direction), u = perpendicular(axis);
  return [axis, u, cross(axis, u)];
}

export function faceConstruction(doc: DrawingDocument, ids: string[], position: Vec3): DrawingPoint['construction'] {
  const g = resolveLocusGeometry(doc);
  const [a, b, ...others] = ids;
  const origin = g.points.get(a)!.p;
  const u = unit(sub(g.points.get(b)!.p, origin));
  const third = others.find(id => norm(cross(u, sub(g.points.get(id)!.p, origin))) > 1e-8);
  if (!third) throw Error('平面退化');
  const v = cross(unit(cross(u, sub(g.points.get(third)!.p, origin))), u);
  const delta = sub(position, origin);
  return {type: 'planeOffset', plane: {type: 'points', points: [a,b,third]}, anchor: a, offset: [dot(delta,u),dot(delta,v),0]};
}

export function pathBounds(doc: DrawingDocument, point: DrawingPoint): [number, number] {
  const c = point.construction;
  if (c.type === 'onAxis') return [doc.dimension === '3d' ? 0 : -Infinity, Infinity];
  if (c.type !== 'onPath') return [-Infinity, Infinity];
  const g = resolveLocusGeometry(doc);
  const curve = g.curves.get(c.path);
  if (curve?.parametric) return [curve.parametric.tMin, curve.parametric.tMax];
  const edge = g.edges.find(e => e.id === c.path);
  const owner = edge && g.objects.get(edge.owner);
  return !edge ? [-Infinity, Infinity] : owner?.kind === 'line' ? [owner.ray ? 0 : -Infinity, Infinity] : [0, 1];
}

