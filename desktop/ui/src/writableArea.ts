import type { Bounds } from "./editorGeometry";

// Optional fit-to-page geometry, never a machine travel limit.
export function writableArea(width: number, height: number, margin: number): Bounds | null {
  if (![width, height, margin].every(Number.isFinite) || margin < 0 || width <= 2 * margin || height <= 2 * margin) return null;
  return { x: margin, y: margin, width: width - 2 * margin, height: height - 2 * margin };
}
