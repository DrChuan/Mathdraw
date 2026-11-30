import { expect, it } from 'vitest';
import fixture from './fixtures/occluded-circle.mathdraw.json';
import { normalizeDrawing } from './model';
import { resolveGeometry } from './geometry';
import { sampleCurve } from './curves';
import { sceneFor } from './scene';
import type { DrawingDocument } from './types';

it('keeps hidden arcs continuous so the dash pattern has visible gaps', () => {
  const doc = normalizeDrawing(fixture as unknown as DrawingDocument);
  const geometry = resolveGeometry(doc);
  expect(geometry.errors.size).toBe(0);
  const curve = [...geometry.curves.values()][0];
  const samples = sampleCurve(curve, curve.range, 180, 2000);
  const paths = sceneFor(doc, [samples]).paths.filter(p => p.owner === curve.id);
  const hidden = paths.filter(p => p.dashed);
  expect(hidden.length).toBeGreaterThan(0);
  expect(paths.some(p => !p.dashed)).toBe(true);
  expect(hidden.some(p => p.points.length > 2)).toBe(true);
  // A hidden arc must run through multiple 5px dash + 4px gap cycles.
  const lengths = hidden.map(p => p.points.slice(1).reduce((n, q, i) =>
    n + Math.hypot(q[0] - p.points[i][0], q[1] - p.points[i][1]), 0));
  expect(Math.max(...lengths)).toBeGreaterThan(18);
});
