import { sampleCurve } from "./curves";
import { resolveGeometry, validateDrawing } from "./geometry";
import { normalizeDrawing } from "./model";
import { exportSvg, sceneFor } from "./scene";
import type { Vec2 } from "./types";

export async function rasterThumbnail(source: string): Promise<string> {
  try {
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 100;
    const context = canvas.getContext("2d");
    const ratio = Math.min(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
    context?.drawImage(image, (canvas.width - image.naturalWidth * ratio) / 2,
      (canvas.height - image.naturalHeight * ratio) / 2, image.naturalWidth * ratio, image.naturalHeight * ratio);
    return canvas.toDataURL("image/png");
  } catch { return ""; }
}

export function drawThumbnail(content: string): Promise<string> {
  const drawing = normalizeDrawing(validateDrawing(JSON.parse(content)));
  const size: Vec2 = [520, 360];
  const curves = Array.from(resolveGeometry(drawing).curves.values(), curve => sampleCurve(curve, curve.range, 64, 35));
  return rasterThumbnail(exportSvg(sceneFor(drawing, curves, size), drawing, size));
}
