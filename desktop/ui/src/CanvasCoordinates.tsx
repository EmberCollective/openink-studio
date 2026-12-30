import type { Point } from "./editorGeometry";
import { mapMachineCoordinates, outsideDirection, type Registration } from "./coordinateGeometry";
export function CanvasCoordinates({
  registration,
  first,
  origin,
  position,
  width,
  height,
  pixelsPerMm,
  startLabel = "路径起点",
}: {
  registration?: Registration;
  first: Point | null;
  origin: number[] | null;
  position: number[] | null;
  width: number;
  height: number;
  pixelsPerMm: number;
  startLabel?: string;
}) {
  const mapped = origin ? mapMachineCoordinates(origin, position, registration) : null;
  const unit = 1 / Math.max(0.2, pixelsPerMm),
    r = 4 * unit,
    font = 10 * unit;
  function marker(
    kind: string,
    p: Point,
    color: string,
    label: string,
    offset: number,
  ) {
    const dx = p.x > width * 0.7 ? -5 * unit : 6 * unit,
      dy = p.y < 8 * unit ? (offset + 12) * unit : offset * unit;
    const coincide =
      kind === "pen" &&
      !!first &&
      Math.hypot(p.x - first.x, p.y - first.y) < 0.001;
    return (
      <g key={kind} data-coordinate={kind} data-x={p.x} data-y={p.y}>
        <circle
          cx={p.x}
          cy={p.y}
          r={coincide ? r * 1.6 : r}
          fill={coincide ? "none" : color}
          stroke={coincide ? color : "white"}
          strokeWidth={unit}
        />
        <text
          x={p.x + dx}
          y={p.y + dy}
          textAnchor={dx < 0 ? "end" : "start"}
          fontSize={font}
          fill={color}
          stroke="white"
          strokeWidth={2.3 * unit}
          paintOrder="stroke"
          strokeLinejoin="round"
        >
          {label}
        </text>
      </g>
    );
  }
  const mappedOrigin = mapped?.origin,
    outside = mappedOrigin ? outsideDirection(mappedOrigin, width, height) : "";
  const mappedPen = mapped?.pen,
    penOutside = mappedPen ? outsideDirection(mappedPen, width, height) : "";
  const penNearOrigin =
    !!mappedPen &&
    !!mappedOrigin &&
    Math.hypot(mappedPen.x - mappedOrigin.x, mappedPen.y - mappedOrigin.y) < 10 * unit;
  return (
    <g className="coordinate-overlay" pointerEvents="none">
      {first && marker("start", first, "#b45309", startLabel, -8)}
      {mappedOrigin && !outside && (
        <g
          data-coordinate="origin"
          data-x={mappedOrigin.x}
          data-y={mappedOrigin.y}
        >
          <path
            d={`M${mappedOrigin.x - 5 * unit},${mappedOrigin.y}h${10 * unit}M${mappedOrigin.x},${mappedOrigin.y - 5 * unit}v${10 * unit}`}
            stroke="#171717"
            strokeWidth={1.4 * unit}
          />
          <circle
            cx={mappedOrigin.x}
            cy={mappedOrigin.y}
            r={6 * unit}
            fill="none"
            stroke="#171717"
            strokeWidth={unit}
          />
          <text
            x={Math.min(
              width - 2 * unit,
              Math.max(2 * unit, mappedOrigin.x + 8 * unit),
            )}
            y={
              mappedOrigin.y < 12 * unit
                ? mappedOrigin.y + 28 * unit
                : mappedOrigin.y - 12 * unit
            }
            fontSize={font}
            textAnchor={mappedOrigin.x > width * 0.65 ? "end" : "start"}
            fill="#171717"
            stroke="white"
            strokeWidth={2.3 * unit}
            paintOrder="stroke"
          >
            定位点1
          </text>
        </g>
      )}
      {mappedOrigin && outside && (
        <g
          data-coordinate="origin"
          data-outside="true"
          data-x={mappedOrigin.x}
          data-y={mappedOrigin.y}
          transform={`translate(${Math.max(4 * unit, Math.min(width - 4 * unit, mappedOrigin.x))},${Math.max(4 * unit, Math.min(height - 4 * unit, mappedOrigin.y))})`}
        >
          <path
            d={`M${-3 * unit},${-3 * unit}L${4 * unit},0L${-3 * unit},${3 * unit}`}
            fill="none"
            stroke="#171717"
            strokeWidth={1.5 * unit}
            transform={`rotate(${(Math.atan2(mappedOrigin.y - height / 2, mappedOrigin.x - width / 2) * 180) / Math.PI})`}
          />
        </g>
      )}
      {mappedPen && !penOutside && (
        <g data-coordinate="pen" data-x={mappedPen.x} data-y={mappedPen.y}>
          <circle
            cx={mappedPen.x}
            cy={mappedPen.y}
            r={9.5 * unit}
            fill="rgba(43, 87, 154, 0.16)"
            stroke="#2b579a"
            strokeWidth={1.2 * unit}
          />
          <circle
            cx={mappedPen.x}
            cy={mappedPen.y}
            r={4.5 * unit}
            fill="#2b579a"
            stroke="#ffffff"
            strokeWidth={1.5 * unit}
          />
          <text
            x={mappedPen.x + (mappedPen.x > width * 0.7 ? -12 * unit : 12 * unit)}
            y={mappedPen.y + (penNearOrigin ? 18 * unit : mappedPen.y < 14 * unit ? 16 * unit : 4 * unit)}
            textAnchor={mappedPen.x > width * 0.7 ? "end" : "start"}
            fontSize={font}
            fontWeight="600"
            fill="#2b579a"
            stroke="white"
            strokeWidth={2.8 * unit}
            paintOrder="stroke"
            strokeLinejoin="round"
          >
            当前笔尖
          </text>
        </g>
      )}
      {mappedPen && penOutside && (() => {
        const cx = Math.max(8 * unit, Math.min(width - 8 * unit, mappedPen.x));
        const cy = Math.max(8 * unit, Math.min(height - 8 * unit, mappedPen.y));
        const angle = (Math.atan2(mappedPen.y - cy, mappedPen.x - cx) * 180) / Math.PI;
        return (
          <g
            data-coordinate="pen"
            data-outside="true"
            data-x={mappedPen.x}
            data-y={mappedPen.y}
            transform={`translate(${cx},${cy})`}
          >
            <circle r={6.5 * unit} fill="rgba(43, 87, 154, 0.18)" stroke="#2b579a" strokeWidth={1.2 * unit} />
            <path
              d={`M${-3 * unit},${-3 * unit}L${4.5 * unit},0L${-3 * unit},${3 * unit}`}
              fill="none"
              stroke="#2b579a"
              strokeWidth={1.6 * unit}
              transform={`rotate(${angle})`}
            />
            <text
              x={cx > width * 0.65 ? -10 * unit : 10 * unit}
              y={cy < 18 * unit ? 14 * unit : -8 * unit}
              textAnchor={cx > width * 0.65 ? "end" : "start"}
              fontSize={font}
              fontWeight="600"
              fill="#2b579a"
              stroke="white"
              strokeWidth={2.8 * unit}
              paintOrder="stroke"
            >
              当前笔尖（纸外）
            </text>
          </g>
        );
      })()}
    </g>
  );
}
