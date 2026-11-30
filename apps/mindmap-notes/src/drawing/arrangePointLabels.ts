import { arrowGeometry, clipLine, textBounds, type DrawingScene, type SceneBounds } from "./scene";
import type { Vec2 } from "./types";

const pointLabelId = (id: string, owner: string) =>
  id === "axis:O" ? id : id === `${owner}:label` || id.startsWith(`${owner}:label:`) ? owner : undefined;

const translate = (box: SceneBounds, [x, y]: Vec2, padding = 0): SceneBounds =>
  [box[0] + x - padding, box[1] + x + padding, box[2] + y - padding, box[3] + y + padding];

const intersects = (a: SceneBounds, b: SceneBounds) =>
  a[0] <= b[1] && a[1] >= b[0] && a[2] <= b[3] && a[3] >= b[2];

const directions: Vec2[] = Array.from({length: 16}, (_, i) => {
  const angle = (i - 2) * Math.PI / 8;
  return [Math.cos(angle), Math.sin(angle)];
});

interface Candidate {
  offset: Vec2;
  box: SceneBounds;
  cost: number;
}

/** Layout in the same pixels as the drawing, including the current 3D projection. */
export function arrangePointLabels(scene: DrawingScene, size: Vec2): Map<string, Vec2> {
  const segments = scene.paths.flatMap(path => {
    if (scene.pointLabels.has(pointLabelId(path.id, path.owner) ?? "")) return [];
    const arrow = path.arrow && arrowGeometry(path.points, path.width);
    const points = arrow ? [...path.points.slice(0, -1), arrow.join] : path.points;
    const pairs = points.slice(1).map((b, i) => [points[i], b]);
    if (arrow) pairs.push([arrow.tip, arrow.left], [arrow.left, arrow.right], [arrow.right, arrow.tip]);
    return pairs.map(([a, b]) => {
      const bounds: SceneBounds = [
        Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1]),
      ];
      const padding = path.width / 2;
      return {a, b, bounds: translate(bounds, [0, 0], padding), padding};
    });
  });
  const fixedBoxes = scene.texts
    .filter(text => !scene.pointLabels.has(pointLabelId(text.id, text.owner) ?? ""))
    .map(text => translate(textBounds(text), text.p, 2));
  for (const dot of scene.dots) {
    const r = dot.radius;
    fixedBoxes.push(translate([-r, r, -r, r], dot.p));
  }
  for (const {anchor} of scene.pointLabels.values()) {
    fixedBoxes.push(translate([-2, 2, -2, 2], anchor));
  }

  const labels = [...scene.pointLabels].map(([id, {anchor, bounds}]) => {
    const [x, y] = anchor;
    const onCanvas = x >= 0 && x <= size[0] && y >= 0 && y <= size[1];
    const halfWidth = (bounds[1] - bounds[0]) / 2;
    const halfHeight = (bounds[3] - bounds[2]) / 2;
    const reach = 100 + 2 * Math.max(halfWidth, halfHeight);
    const vicinity = translate([-reach, reach, -reach, reach], anchor);
    const localSegments = segments.filter(segment => intersects(segment.bounds, vicinity));
    const localBoxes = fixedBoxes.filter(box => intersects(box, vicinity));
    // Prefer open space away from edges meeting at the vertex.
    let outwardX = 0, outwardY = 0;
    for (const {a, b} of localSegments) {
      if (!clipLine(a, b, [x - 1, x + 1, y - 1, y + 1])) continue;
      for (const [px, py] of [a, b]) {
        const length = Math.hypot(px - x, py - y);
        if (length < 2) continue;
        outwardX -= (px - x) / length;
        outwardY -= (py - y) / length;
      }
    }
    const outwardLength = Math.hypot(outwardX, outwardY);
    const preference: Vec2 = outwardLength > .3
      ? [outwardX / outwardLength, outwardY / outwardLength]
      : directions[0];

    const candidates: Candidate[] = [];
    // Keep the nearest edge of each label about the same distance from its point.
    for (const gap of [8, 12, 17, 24, 34, 48, 68, 96]) {
      for (const [dx, dy] of directions) {
        let low = gap, high = Math.hypot(halfWidth, halfHeight) + gap;
        for (let step = 0; step < 10; step++) {
          const radius = (low + high) / 2;
          const distance = Math.hypot(
            Math.max(0, Math.abs(dx * radius) - halfWidth),
            Math.max(0, Math.abs(dy * radius) - halfHeight),
          );
          if (distance < gap) low = radius;
          else high = radius;
        }
        const offset: Vec2 = [
          dx * high - (bounds[0] + bounds[1]) / 2,
          dy * high - (bounds[2] + bounds[3]) / 2,
        ];
        const box = translate(bounds, [x + offset[0], y + offset[1]], 2);
        const outside = onCanvas && (box[0] < 5 || box[1] > size[0] - 5 || box[2] < 5 || box[3] > size[1] - 5);
        const crossesLine = localSegments.some(({a, b, bounds, padding}) =>
          intersects(box, bounds) && clipLine(a, b, translate(box, [0, 0], padding)) !== null);
        const coversFixed = localBoxes.some(other => intersects(box, other));
        const cost = gap + 3 * (1 - dx * preference[0] - dy * preference[1]) +
          Number(outside) * 4000 + Number(crossesLine) * 2000 + Number(coversFixed) * 500;
        candidates.push({offset, box, cost});
      }
    }
    return {id, candidates, vicinity, available: candidates.filter(candidate => candidate.cost < 500).length};
  });

  // Place the labels with the fewest options first, then let each label try again
  // with the positions of all the others known.
  labels.sort((a, b) => a.available - b.available);
  const placed = new Map<string, Candidate>();
  for (const order of [labels, [...labels].reverse()]) {
    for (const {id, candidates, vicinity} of order) {
      placed.delete(id);
      const nearby = [...placed.values()].filter(other => intersects(vicinity, other.box));
      let best = candidates[0], bestCost = Infinity;
      for (const candidate of candidates) {
        let cost = candidate.cost;
        if (cost >= bestCost) continue;
        const overlaps = nearby.filter(other => intersects(candidate.box, other.box)).length;
        if (overlaps) cost += 500 + 300 * (1 - 1 / overlaps);
        if (cost < bestCost) {
          best = candidate;
          bestCost = cost;
        }
      }
      placed.set(id, best);
    }
  }
  return new Map([...placed].map(([id, candidate]) => [id, candidate.offset]));
}
