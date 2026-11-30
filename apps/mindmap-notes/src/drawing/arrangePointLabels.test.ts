import { expect, it } from "vitest";
import { arrangePointLabels } from "./arrangePointLabels";
import { pointObject } from "./geometry";
import { normalizeDrawing } from "./model";
import { clipLine, sceneFor, type SceneBounds } from "./scene";
import { defaultStyle, newDrawing, type Vec2 } from "./types";

const size: Vec2 = [720, 540];

it.each(["2d", "3d"] as const)("arranges point names clear of rendered paths in %s", dimension => {
  const doc = newDrawing();
  doc.dimension = dimension;
  if (dimension === "3d") Object.assign(doc.view, {mode: "space", angle: 37, pitch: 24});
  const a = pointObject("A", [-2, -1, 0]);
  const b = pointObject("B", [2, -1, 0]);
  const c = pointObject("C_1", [0, 2, dimension === "3d" ? 1 : 0]);
  const hidden = {...pointObject("D", [1, 1, 0]), hidden: true};
  c.coordinates = "full";
  doc.objects.push(a, b, c, hidden);
  [[a, b], [b, c], [c, a]].forEach(([p, q], index) => {
    doc.objects.push({id: `edge-${index}`, name: `edge${index}`, kind: "segment", points: [p.id, q.id], style: defaultStyle()});
  });

  const scene = sceneFor(doc, [], size);
  const offsets = arrangePointLabels(scene, size);
  expect(offsets.size).toBe(4);
  expect(offsets.has(hidden.id)).toBe(false);
  expect(arrangePointLabels(scene, size)).toEqual(offsets);
  for (const object of doc.objects) {
    const offset = offsets.get(object.id);
    if (object.kind === "point" && offset) {
      object.labelOffset = offset;
      object.labelOffsetFixed = true;
    }
  }

  const arranged = sceneFor(normalizeDrawing(JSON.parse(JSON.stringify(doc))), [], size);
  for (const [id, {anchor, at, bounds}] of arranged.pointLabels) {
    const offset = offsets.get(id)!;
    expect(at).toEqual([anchor[0] + offset[0], anchor[1] + offset[1]]);
    const box: SceneBounds = [at[0] + bounds[0], at[0] + bounds[1], at[1] + bounds[2], at[1] + bounds[3]];
    const gap = Math.hypot(
      Math.max(0, box[0] - anchor[0], anchor[0] - box[1]),
      Math.max(0, box[2] - anchor[1], anchor[1] - box[3]),
    );
    expect(gap).toBeGreaterThanOrEqual(7.99);
    expect(gap).toBeLessThan(13);
    for (const path of arranged.paths.filter(path => !path.id.includes(":label:rule:"))) {
      for (let i = 1; i < path.points.length; i++) {
        expect(clipLine(path.points[i - 1], path.points[i], box)).toBeNull();
      }
    }
  }
});

it("exposes the displayed baseline when the legacy default offset was moved by rendering", () => {
  const doc = newDrawing();
  doc.view.axes = false;
  const point = pointObject("A", [1, 0, 0]);
  const obstruction = pointObject("B", [1.25, .33, 0]);
  obstruction.showName = false;
  doc.objects.push(point, obstruction);
  const {anchor, at} = sceneFor(doc, [], size).pointLabels.get(point.id)!;
  expect(at).not.toEqual([anchor[0] + point.labelOffset[0], anchor[1] + point.labelOffset[1]]);

  // The first drag update is relative to the displayed position.
  const delta: Vec2 = [-4, 6];
  point.labelOffset = [at[0] - anchor[0] + delta[0], at[1] - anchor[1] + delta[1]];
  point.labelOffsetFixed = true;
  expect(sceneFor(doc, [], size).pointLabels.get(point.id)!.at).toEqual([at[0] + delta[0], at[1] + delta[1]]);

  // Returning to the legacy default offset must still keep the explicit position.
  point.labelOffset = [9, -10];
  expect(sceneFor(doc, [], size).pointLabels.get(point.id)!.at).toEqual([anchor[0] + 9, anchor[1] - 10]);
});
