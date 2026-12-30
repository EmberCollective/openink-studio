import { useRef, useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import type { RouteDocument } from "./useRoutePlan";
import { DraftNumberInput } from "./DraftNumberInput";

export type RouteVariant = { id: "original" | "current" | "merged" | "aggressive"; label: string; document: RouteDocument; stroke_owners: string[]; strokes: number; draw_mm: number; travel_mm: number; z_mm: number; estimated_seconds: number; compute_ms: number; geometry_preserved: boolean; savings_percent: number; eligible: boolean; added_bridges: { x: number; y: number }[][]; removed_overlap_mm: number; coverage_preserved: boolean };
export type RouteComparisonResult = { variants: RouteVariant[]; recommended: string; calibrated?: boolean };
export function canApplyRouteVariant(variant: RouteVariant) {
  return (variant.id === "merged" || variant.id === "aggressive") && variant.eligible && variant.coverage_preserved;
}
type Options = { trajectoryEnabled: boolean; allowGap: boolean; maxGap: number; deduplicate: boolean; onAllowGap: (enabled: boolean) => void; onMaxGap: (value: number) => void; onDeduplicate: (enabled: boolean) => void };
export function RouteComparison({ result, pending, error, stale, locked, onRefresh, onApply, options }: { result: RouteComparisonResult | null; pending: boolean; error: string; stale: boolean; locked: boolean; onRefresh: () => void; onApply: (variant: RouteVariant) => void; options: Options }) {
  const [selected, setSelected] = useState("current");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const original = result?.variants.find((variant) => variant.id === "original");
  const candidate = result?.variants.find((variant) => variant.id === selected) || result?.variants.find((variant) => variant.id === result.recommended);
  const clampZoom = (v: number) => Math.min(12, Math.max(0.5, Math.round(v * 100) / 100));
  const resetView = () => { setZoom(1); setPan({ x: 0, y: 0 }); };
  return <div className="route-comparison">
    <div className="route-comparison-controls">
      <fieldset className="route-writing-options-bar" disabled={locked}>
        <label className="route-opt-check">
          <input type="checkbox" aria-label="允许跨小间隙连笔" checked={options.allowGap} onChange={(e) => options.onAllowGap(e.target.checked)} />
          <span>跨间隙连笔</span>
        </label>
        <label className="route-opt-gap">
          <span>间距</span>
          <DraftNumberInput aria-label="最大连接距离" type="number" min={0} max={1} step={0.05} value={options.maxGap} disabled={!options.allowGap} onChange={(e) => options.onMaxGap(Number(e.target.value))} />
          <small>mm</small>
        </label>
        <label className="route-opt-check">
          <input type="checkbox" aria-label="删除重叠笔路" checked={options.deduplicate} onChange={(e) => options.onDeduplicate(e.target.checked)} />
          <span>删除重叠笔路</span>
        </label>
      </fieldset>
      <button className="button" disabled={pending || locked} onClick={onRefresh}>
        <span>{pending ? "正在计算对照…" : "重新计算对照"}</span>
      </button>
    </div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {stale && <p className="route-stale-note" role="status">参数已变更，旧对照不可应用，请重新计算。</p>}
    {result && <>
      <div className="route-comparison-table">
        <table>
          <thead>
            <tr>
              <th className="sticky-action-col">应用</th>
              <th>方案</th>
              <th>完整用时</th>
              <th>节省</th>
              <th>额外连笔</th>
            </tr>
          </thead>
          <tbody>
            {result.variants.map((variant) => {
              const bridgeMm = variant.added_bridges.reduce(
                (sum, stroke) => sum + stroke.slice(1).reduce((length, p, i) => length + Math.hypot(p.x - stroke[i].x, p.y - stroke[i].y), 0),
                0,
              );
              const applicable = variant.id === "merged" || variant.id === "aggressive";
              return (
                <tr key={variant.id} aria-selected={candidate?.id === variant.id} onClick={() => setSelected(variant.id)}>
                  <td className="sticky-action-col" onClick={(e) => e.stopPropagation()}>
                    {applicable ? (
                      <button
                        className="button route-apply-btn"
                        disabled={pending || locked || stale || !canApplyRouteVariant(variant)}
                        onClick={() => onApply(variant)}
                      >
                        应用{variant.id === "merged" ? "合并方案" : "连写方案"}
                      </button>
                    ) : (
                      <span className="route-baseline-tag">对照</span>
                    )}
                  </td>
                  <td className="route-label-col">
                    <button type="button" className="text-button" onClick={() => setSelected(variant.id)}>
                      {variant.label}{result.recommended === variant.id ? " · 推荐" : ""}
                    </button>
                  </td>
                  <td>{variant.estimated_seconds.toFixed(1)} 秒</td>
                  <td className={variant.savings_percent > 0 ? "route-savings-pos" : ""}>{variant.savings_percent.toFixed(2)}%</td>
                  <td>{bridgeMm.toFixed(2)} mm</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {candidate && (
        <div className="route-preview-wrap">
          <div className="route-preview-bar">
            <div className="route-preview-legend">
              <span><i style={{ background: "#9ca3af" }} />原线</span>
              <span><i style={{ background: "#2b579a" }} />{candidate.label}</span>
              <span><i style={{ background: "#b91c1c" }} />额外连笔</span>
            </div>
            <div className="route-preview-zoom">
              <button type="button" className="icon-button" aria-label="缩小对照图" title="缩小" onClick={() => setZoom((z) => clampZoom(z / 1.25))}><Minus size={14} /></button>
              <span className="route-zoom-pct">{Math.round(zoom * 100)}%</span>
              <button type="button" className="icon-button" aria-label="放大对照图" title="放大" onClick={() => setZoom((z) => clampZoom(z * 1.25))}><Plus size={14} /></button>
              <button type="button" className="icon-button" aria-label="复位对照图" title="复位视图" disabled={zoom === 1 && pan.x === 0 && pan.y === 0} onClick={resetView}><RotateCcw size={13} /></button>
            </div>
          </div>
          <div
            className={`route-comparison-canvas ${dragRef.current ? "dragging" : ""}`}
            onWheel={(e) => {
              e.preventDefault();
              const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
              setZoom((z) => clampZoom(z * factor));
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              dragRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
            }}
            onPointerMove={(e) => {
              if (!dragRef.current) return;
              setPan({
                x: dragRef.current.px + (e.clientX - dragRef.current.x),
                y: dragRef.current.py + (e.clientY - dragRef.current.y),
              });
            }}
            onPointerUp={() => { dragRef.current = null; }}
            onPointerCancel={() => { dragRef.current = null; }}
          >
            <svg
              viewBox={`0 0 ${candidate.document.width_mm} ${candidate.document.height_mm}`}
              aria-label="优化方案墨迹对照"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: "center center",
              }}
            >
              <g fill="none" stroke="#9ca3af" strokeWidth=".7">{original?.document.strokes.map((stroke, index) => <polyline key={index} points={stroke.map((p) => `${p.x},${p.y}`).join(" ")} />)}</g>
              <g fill="none" stroke="#2b579a" strokeWidth=".35">{candidate.document.strokes.map((stroke, index) => <polyline key={index} points={stroke.map((p) => `${p.x},${p.y}`).join(" ")} />)}</g>
              <g aria-label="新增连笔" fill="none" stroke="#b91c1c" strokeWidth=".8">{candidate.added_bridges.map((stroke, index) => <polyline key={index} points={stroke.map((p) => `${p.x},${p.y}`).join(" ")} />)}</g>
            </svg>
          </div>
        </div>
      )}
    </>}
  </div>;
}
