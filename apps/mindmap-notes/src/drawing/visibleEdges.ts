import { axisReference } from "./axes";
import { constraintHidden } from "./constraints/document";
import { norm, sub, type GeometryEdge, type resolveGeometry } from "./geometry";
import type { DrawingDocument, GeometryObject } from "./types";

export function visibleDrawingEdges(doc: DrawingDocument, geometry: ReturnType<typeof resolveGeometry>): GeometryEdge[] {
  const { edges, objects, points, errors } = geometry;
  const endpointAliases = new Map<string, string>();
  for (const mesh of geometry.meshes) {
    const solid = objects.get(mesh.id);
    const construction = solid?.kind === "solid" ? solid.construction : undefined;
    if (construction?.type !== "apex" && construction?.type !== "extrusion") continue;
    const base = objects.get(construction.base);
    if (base?.kind !== "polygon" && base?.kind !== "triangle") continue;
    base.points.forEach((id, index) => endpointAliases.set(`${mesh.id}:v:${index}`, id));
    if (construction.type === "apex") endpointAliases.set(`${mesh.id}:v:${base.points.length}`, construction.apex);
  }

  const groups = new Map<string, { edge: GeometryEdge; owner?: GeometryObject; priority: number }>();
  for (const edge of edges) {
    const owner = objects.get(edge.owner);
    if (owner?.hidden || constraintHidden(objects, owner) || errors.has(edge.owner)) continue;
    const a = points.get(edge.a), b = points.get(edge.b);
    if (!a || !b || norm(sub(a.p, b.p)) < 1e-9) continue;

    const mode = doc.edgeStyles[edge.id];
    // Condition faces hide their strokes when the condition's segments own the boundary.
    if (owner?.constraintFace && mode === "hidden") continue;
    if (mode === undefined && owner?.style.line === "hidden") continue;

    const bounded = !edge.vector && owner?.kind !== "line" && !axisReference(edge.id);
    const ends = [edge.a, edge.b].map(id => endpointAliases.get(id) ?? id);
    const key = bounded ? JSON.stringify(ends.sort()) : edge.id;
    const priority = (owner?.kind === "segment" ? 2 : 0) + (mode && mode !== "auto" ? 1 : 0);
    const previous = groups.get(key);
    if (!previous || priority > previous.priority) groups.set(key, { edge, owner, priority });
  }

  return [...groups.values()].flatMap(({ edge, owner }) =>
    (doc.edgeStyles[edge.id] ?? owner?.style.line) === "hidden" ? [] : [edge]);
}
