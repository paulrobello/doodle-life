import type { RefObject } from "react";

export interface BrushOutlineRingsProps {
  readonly cursorRef: RefObject<SVGGElement | null>;
  readonly radius: number;
}

export function BrushOutlineRings({ cursorRef, radius }: BrushOutlineRingsProps) {
  return (
    <g ref={cursorRef} className="dl-brush-outline">
      <circle className="dl-brush-outline-contrast" r={radius} />
      <circle className="dl-brush-outline-edge" r={radius} />
    </g>
  );
}

export function showBrushOutline(cursor: SVGGElement | null, x: number, y: number): void {
  if (cursor === null) {
    return;
  }
  cursor.setAttribute("transform", `translate(${x} ${y})`);
  cursor.dataset.visible = "true";
}

export function hideBrushOutline(cursor: SVGGElement | null): void {
  if (cursor !== null) {
    delete cursor.dataset.visible;
  }
}
