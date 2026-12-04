import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { SceneBounds } from "./scene";
import type { Vec2 } from "./types";

export type CaptureFormat = "png" | "clipboard";

interface Props {
  size: Vec2;
  busy: boolean;
  onCancel: () => void;
  onExport: (format: CaptureFormat, bounds: SceneBounds) => void;
}

export function DrawingCapture({ size, busy, onCancel, onExport }: Props) {
  const overlay = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; start: Vec2 } | null>(null);
  const [bounds, setBounds] = useState<SceneBounds | null>(null);
  const [selecting, setSelecting] = useState(false);
  const canExport = !busy && !selecting && !!bounds;
  useEffect(() => { overlay.current?.focus(); }, []);

  function point(event: PointerEvent<SVGSVGElement>): Vec2 {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return [0, 0];
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return [Math.max(0, Math.min(size[0], x)), Math.max(0, Math.min(size[1], y))];
  }
  function selection(event: PointerEvent<SVGSVGElement>, start: Vec2): SceneBounds {
    const [x, y] = point(event);
    return [Math.min(start[0], x), Math.max(start[0], x), Math.min(start[1], y), Math.max(start[1], y)];
  }
  function resetDrag(event: PointerEvent<SVGSVGElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setSelecting(false);
    setBounds(null);
  }

  return (
    <div className="draw-capture" ref={overlay} tabIndex={-1} aria-label="截取图片"
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Escape" && !busy) {
          event.preventDefault();
          onCancel();
        }
      }}
      onContextMenu={event => event.preventDefault()}>
      <svg width="100%" height="100%" viewBox={`0 0 ${size[0]} ${size[1]}`} aria-hidden="true"
        onPointerDown={event => {
          if (event.button !== 0 || busy || drag.current) return;
          overlay.current?.focus();
          const start = point(event);
          drag.current = { id: event.pointerId, start };
          event.currentTarget.setPointerCapture(event.pointerId);
          setSelecting(true);
          setBounds([start[0], start[0], start[1], start[1]]);
        }}
        onPointerMove={event => {
          if (drag.current?.id === event.pointerId) setBounds(selection(event, drag.current.start));
        }}
        onPointerUp={event => {
          if (drag.current?.id !== event.pointerId) return;
          const region = selection(event, drag.current.start);
          drag.current = null;
          setSelecting(false);
          setBounds(region[1] - region[0] >= 16 && region[3] - region[2] >= 16 ? region : null);
        }}
        onPointerCancel={resetDrag}
        onLostPointerCapture={resetDrag}>
        {bounds && <>
          <path fillRule="evenodd" fill="#16282035"
            d={`M0 0H${size[0]}V${size[1]}H0Z M${bounds[0]} ${bounds[2]}H${bounds[1]}V${bounds[3]}H${bounds[0]}Z`} />
          <rect x={bounds[0]} y={bounds[2]} width={bounds[1] - bounds[0]} height={bounds[3] - bounds[2]}
            fill="none" stroke="#267453" strokeWidth="1.5" />
        </>}
      </svg>
      <div className="draw-capture-actions">
        <span role="status">{busy ? "正在截取…" : bounds && !selecting ? "可拖动重选范围" : "拖动框选要截取的范围"}</span>
        <button className="draw-primary" disabled={!canExport} onClick={() => bounds && onExport("png", bounds)}>保存 PNG…</button>
        <button disabled={!canExport} onClick={() => bounds && onExport("clipboard", bounds)}>复制到剪贴板</button>
        <button disabled={busy} onClick={onCancel}>取消</button>
      </div>
    </div>
  );
}
