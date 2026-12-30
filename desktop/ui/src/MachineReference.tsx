import { useId } from "react";
import { referenceViewSize } from "./pointerGeometry";

/** Fixed software machine axes; the outline does not represent physical travel. */
export function MachineReference({ angle, ghost, paperWidth, paperHeight }: { angle: number; ghost: boolean; paperWidth: number; paperHeight: number }) {
  const id = useId(), rotation = 0;
  const size = referenceViewSize(paperWidth, paperHeight, angle);
  const width = paperWidth + 24, height = paperHeight + 24;
  const transform = `translate(${size.width / 2} ${size.height / 2}) rotate(${rotation}) translate(${-paperWidth / 2} ${-paperHeight / 2})`;
  return <>
    {ghost && <svg className="machine-reference" viewBox={`0 0 ${size.width} ${size.height}`} width="100%" height="100%" aria-hidden="true"><g transform={transform}><rect data-reference="ghost" x="-12" y="-12" width={width} height={height} fill="#e9ebee" fillOpacity=".45" stroke="#cfd2d8" strokeWidth="1" /></g></svg>}
    <svg className="machine-reference" style={{ zIndex: 1 }} viewBox={`0 0 ${size.width} ${size.height}`} width="100%" height="100%" aria-label="机器方向参考（不表示实际尺寸、位置或可书写范围）">
    <defs>
      <marker id={`${id}-x`} markerWidth="5" markerHeight="5" refX="4" refY="2.5" orient="auto"><path d="M0 0L5 2.5L0 5" fill="#dc2626" /></marker>
      <marker id={`${id}-y`} markerWidth="5" markerHeight="5" refX="4" refY="2.5" orient="auto"><path d="M0 0L5 2.5L0 5" fill="#16a34a" /></marker>
    </defs>
    <g data-reference="direction" transform={transform}>
      <path d="M0 0H38" stroke="#dc2626" strokeWidth="1.2" markerEnd={`url(#${id}-x)`} />
      <path d="M0 0V38" stroke="#16a34a" strokeWidth="1.2" markerEnd={`url(#${id}-y)`} />
      <circle r="2" fill="white" stroke="#4a4d54" strokeWidth=".8" />
      <text transform={`translate(12 -15) rotate(${-rotation})`} fontSize="10" fill="#696d76">机器方向参考</text>
      <text transform={`translate(48 0) rotate(${-rotation})`} fontSize="10" fill="#b91c1c" dominantBaseline="middle">X</text>
      <text transform={`translate(0 50) rotate(${-rotation})`} fontSize="10" fill="#15803d" textAnchor="middle">+Y</text>
    </g>
  </svg></>;
}
