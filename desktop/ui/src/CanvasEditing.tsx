import { DraftNumberInput } from "./DraftNumberInput";
import { assignBatch, batchStatus } from "./batchModel";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import {
  CheckSquare,
  ClipboardPaste,
  Copy,
  LockKeyhole,
  Redo2,
  RotateCw,
  Scissors,
  Trash2,
  Undo2,
  UnlockKeyhole,
  X,
} from "lucide-react";
import {
  boundsOf,
  bottomGuideOffset,
  copyPaths,
  deletePaths,
  groupAt,
  hitStroke,
  movePaths,
  pastePaths,
  rectangle,
  resizePaths,
  rotatePaths,
  resizeHandles,
  handlePoint,
  resizeFromHandle,
  rotationFromPointer,
  selectByRectangle,
  strokesOfSameOwner,
  type Bounds,
  type Drawing,
  type Point,
  type ResizeHandle,
} from "./editorGeometry";
import { dedupeSelection, mergeNearbyEnds, sortSelectionForWriting } from "./tidySelection";

function NumericEdit({
  label,
  value,
  onCommit,
  disabled = false,
}: {
  label: string;
  value: number;
  onCommit: (v: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className="edit-numeric">
      <span>{label}</span>
      <DraftNumberInput
        aria-label={`选区${label}`}
        disabled={disabled}
        type="number"
        step="0.5"
        value={value}
        onChange={(e) => onCommit(Number(e.target.value))}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <small>mm</small>
    </label>
  );
}

type Snapshot = { document: Drawing; selection: number[] };
type Drag = {
  start: Point;
  current: Point;
  kind: "move" | "box" | "resize" | "rotate";
  document: Drawing;
  selection: number[];
  mode: "replace" | "add" | "subtract";
  hit: number | null;
  /** 点在字的空白处时命中的整字笔画；用于单击选字与加选/减选整字。 */
  hitIds: number[];
  handle?: ResizeHandle;
  bounds?: Bounds;
  owner: SVGGElement;
  pointerId: number;
};

export function useCanvasEditing({
  document,
  sourceKey,
  locked,
  extracting,
  onChange,
  onMessage,
  writtenIds,
  onResetWritten,
  strokeColor,
  pasteBatch,
  snapGuides = [],
  focusScope = ".canvas-panel",
  canvasBounds,
}: {
  canvasBounds?: Bounds;
  document: Drawing | null;
  sourceKey: unknown;
  locked: boolean;
  extracting: boolean;
  writtenIds?: ReadonlySet<string>;
  strokeColor?: (document: Drawing, index: number) => string | undefined;
  pasteBatch?: string;
  snapGuides?: { start: [number, number]; end: [number, number] }[];
  focusScope?: string;
  onResetWritten?: (selection: number[]) => void;
  onChange: (d: Drawing) => void;
  onMessage: (message: string) => void;
}) {
  const [selection, setSelection] = useState<number[]>([]),
    [draft, setDraft] = useState<Drawing | null>(null),
    [marquee, setMarquee] = useState<Bounds | null>(null),
    [history, setHistory] = useState<Snapshot[]>([]),
    [future, setFuture] = useState<Snapshot[]>([]),
    [clipboard, setClipboard] = useState<Point[][]>([]),
    [proportional, setProportional] = useState(true),
    [angle, setAngle] = useState(0);
  // 右键菜单：屏幕坐标 + 命中的笔画/整字，方便直接对当前内容操作。
  const [menu, setMenu] = useState<{ x: number; y: number; hit: number | null; group: number[] } | null>(null);
  const [rotationPreview, setRotationPreview] = useState<{ box: Bounds; angle: number } | null>(null);
  const handlesRef = useRef<SVGGElement | null>(null);
  const [screenUnit, setScreenUnit] = useState(0.5);
  const lockedRef = useRef(locked || extracting);
  lockedRef.current = locked || extracting;
  const drag = useRef<Drag | null>(null),
    canvasFocused = useRef(false);
  function cancelDrag() {
    const previous = drag.current;
    drag.current = null;
    setDraft(null);
    setMarquee(null);
    setRotationPreview(null);
    if (previous?.owner.hasPointerCapture?.(previous.pointerId)) previous.owner.releasePointerCapture(previous.pointerId);
  }
  useEffect(() => {
    setSelection([]);
    setHistory([]);
    setFuture([]);
    cancelDrag();
  }, [sourceKey]);
  useEffect(() => {
    if (locked || extracting) {
      cancelDrag();
    }
  }, [locked, extracting]);
  useEffect(() => {
    if (drag.current && drag.current.document !== document) cancelDrag();
  }, [document]);
  const active = !!document && !locked && !extracting;
  useLayoutEffect(() => {
    const svg = handlesRef.current?.ownerSVGElement;
    if (!svg) return;
    const measure = () => {
      const matrix = svg.getScreenCTM?.();
      const scale = matrix ? Math.hypot(matrix.a, matrix.b) : svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
      if (!Number.isFinite(scale) || scale <= 0) return;
      const next = 1 / scale;
      // 每次布局都会重新测量，重复派发相同值也可能触发嵌套更新。
      if (Math.abs(screenUnit - next) > .00001) setScreenUnit(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  });
  const visible = draft || document;
  const selected = new Set(selection);
  const box = useMemo(
    () => (visible ? boundsOf(visible, selection) : null),
    [visible, selection],
  );
  const safe = (action: () => void) => {
    try {
      action();
    } catch (e) {
      onMessage(String(e));
    }
  };
  function commit(next: Drawing, ids = selection) {
    if (!document || locked || extracting) return;
    setHistory((h) => [...h.slice(-39), { document, selection }]);
    setFuture([]);
    setSelection(ids);
    setDraft(null);
    onChange(next);
  }
  function undo() {
    if (locked || extracting || !document || !history.length) return;
    const previous = history[history.length - 1];
    setHistory(history.slice(0, -1));
    setFuture((f) => [{ document, selection }, ...f]);
    setSelection(previous.selection);
    onChange(previous.document);
  }
  function redo() {
    if (locked || extracting || !document || !future.length) return;
    const next = future[0];
    setHistory((h) => [...h, { document, selection }]);
    setFuture(future.slice(1));
    setSelection(next.selection);
    onChange(next.document);
  }
  function copy() {
    if (document && selection.length) {
      setClipboard(copyPaths(document, selection));
      onMessage(`已复制 ${selection.length} 条完整路径`);
    }
  }
  function remove() {
    if (document && selection.length)
      commit(deletePaths(document, selection), []);
  }
  function cut() {
    if (locked || extracting) return;
    copy();
    remove();
  }
  function paste() {
    if (!document || locked || extracting || !clipboard.length) return;
    if (pasteBatch && batchStatus(document, pasteBatch, writtenIds || new Set()) === "已完成") { onMessage("当前批次已完成，请在线路中新建批次后粘贴"); return; }
    const next = pastePaths(document, clipboard);
    if (pasteBatch) next.document = assignBatch(next.document, next.selection, pasteBatch);
    commit(next.document, next.selection);
    onMessage(`已粘贴 ${next.selection.length} 条路径，可直接拖动定位`);
  }
  function duplicate() {
    if (!document || locked || extracting || !selection.length) return;
    if (pasteBatch && batchStatus(document, pasteBatch, writtenIds || new Set()) === "已完成") { onMessage("当前批次已完成，请在线路中新建批次后复制"); return; }
    const groups = document.strokeGroups;
    const copied = selection.map(i => groups?.[i]);
    const next = pastePaths(document, copyPaths(document, selection), { x: 3, y: 3 });
    // 复制文字时沿用原字的字符分组，双击仍只选一个字。
    if (groups && groups.length === document.strokes.length && copied.every(g => g !== undefined)) {
      const max = groups.reduce((m, g) => Math.max(m, g), 0);
      const remap = new Map<number, number>();
      next.document = { ...next.document, strokeGroups: [...groups, ...copied.map(g => { if (!remap.has(g!)) remap.set(g!, max + remap.size + 1); return remap.get(g!)!; })] };
    }
    if (pasteBatch) next.document = assignBatch(next.document, next.selection, pasteBatch);
    commit(next.document, next.selection);
    onMessage(`已复制 ${next.selection.length} 条路径，可直接拖动定位`);
  }
  function all() {
    if (document) {
      setSelection(document.strokes.map((_, i) => i));
    }
  }
  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if (e.key === "Escape" && drag.current) {
        e.preventDefault();
        cancelDrag();
        return;
      }
      const target = e.target as HTMLElement;
      if (
        target.closest(
          "input,textarea,select,[contenteditable=true],[role=dialog],[data-registration-handle]",
        ) ||
        locked ||
        extracting ||
        !document
      )
        return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      // 不必先点画布：没有选区时只放行带修饰键的全局命令；有选区时删除、
      // 方向键等直接生效。否则点过侧栏按钮后快捷键就“失灵”，用起来很别扭。
      if (!canvasFocused.current && !selection.length && !mod) return;
      if (mod && key === "a") {
        e.preventDefault();
        all();
      } else if (mod && key === "c") {
        e.preventDefault();
        copy();
      } else if (mod && key === "x") {
        e.preventDefault();
        cut();
      } else if (mod && key === "v") {
        e.preventDefault();
        paste();
      } else if (mod && key === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if (mod && key === "y") {
        e.preventDefault();
        redo();
      } else if (mod && key === "d") {
        e.preventDefault();
        duplicate();
      } else if (key === "delete" || key === "backspace") {
        e.preventDefault();
        remove();
      } else if (key === "escape") {
        setSelection([]);
      } else if (
        ["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(key) &&
        document &&
        selection.length
      ) {
        e.preventDefault();
        const step = e.altKey ? 0.1 : e.shiftKey ? 5 : 1;
        commit(
          movePaths(
            document,
            selection,
            key === "arrowleft" ? -step : key === "arrowright" ? step : 0,
            key === "arrowup" ? -step : key === "arrowdown" ? step : 0,
          ),
        );
      }
    }
    window.addEventListener("keydown", keyboard);
    const outside = (e: globalThis.PointerEvent) => {
      canvasFocused.current = !!(e.target as Element).closest(focusScope);
    };
    window.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", keyboard);
      window.removeEventListener("pointerdown", outside);
    };
  });
  function point(e: { clientX: number; clientY: number; currentTarget: SVGGElement }): Point {
    const svg = e.currentTarget.ownerSVGElement!;
    const ctm = svg.getScreenCTM?.();
    if (ctm) {
      const p = svg.createSVGPoint();
      p.x = e.clientX;
      p.y = e.clientY;
      return p.matrixTransform(ctm.inverse());
    }
    const r = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * svg.viewBox.baseVal.width,
      y: ((e.clientY - r.top) / r.height) * svg.viewBox.baseVal.height,
    };
  }
  function down(e: PointerEvent<SVGGElement>) {
    if (!active || !document || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    canvasFocused.current = true;
    (window.document.activeElement as HTMLElement)?.blur();
    const p = point(e),
      svg = e.currentTarget.ownerSVGElement!,
      matrix = svg.getScreenCTM?.(),
      tolerance = matrix ? 4 / Math.max(.001, Math.hypot(matrix.a, matrix.b)) : 4 * svg.viewBox.baseVal.width / svg.getBoundingClientRect().width;
    const hit = hitStroke(document, p, tolerance);
    // 点在笔画之间的空白处时，按字的外框兜底命中，避免“必须正好点在笔画上”。
    const groupHit = hit === null ? groupAt(document, p, tolerance) : null;
    const groupIds = groupHit === null ? [] : strokesOfSameOwner(document, groupHit);
    const inside =
      box &&
      p.x >= box.x &&
      p.x <= box.x + box.width &&
      p.y >= box.y &&
      p.y <= box.y + box.height;
    // 无修饰键：点中笔画只选这一笔；点在字的空白处直接选中整字。
    // Shift/Alt：先进入框选，松手时按移动距离区分「单击加/减」还是「框选加/减」。
    // 无修饰键：点中笔画只选这一笔；点在字的空白处直接选中整字。
    // Shift / Alt：加选 / 减选，拖拽框选同样适用。
    const mode = e.altKey ? "subtract" as const : e.shiftKey ? "add" as const : "replace" as const;
    let ids = selection;
    let kind: "move" | "box" = "box";
    if (mode === "replace") {
      if (inside && selection.length && (hit === null || selection.includes(hit))) kind = "move";
      else if (hit !== null) { ids = [hit]; setSelection(ids); kind = "move"; }
      else if (groupIds.length) { ids = groupIds; setSelection(ids); kind = "move"; }
      else { setSelection([]); ids = []; }
    }
    drag.current = {
      start: p,
      current: p,
      kind,
      document,
      selection: ids,
      mode,
      hit,
      hitIds: groupIds,
      owner: e.currentTarget,
      pointerId: e.pointerId,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (kind === "box") setMarquee(rectangle(p, p));
  }
  function move(e: PointerEvent<SVGGElement>) {
    const d = drag.current;
    if (!d || !active) return;
    const p = point(e);
    d.current = p;
    if (d.kind === "resize" && d.handle && d.bounds) {
      const origin = handlePoint(d.bounds, d.handle);
      setDraft(resizeFromHandle(d.document, d.selection, d.handle, { x: origin.x + p.x - d.start.x, y: origin.y + p.y - d.start.y }, proportional));
    }
    else if (d.kind === "rotate" && d.bounds) {
      const degrees = rotationFromPointer(d.bounds, d.start, p, e.shiftKey);
      setDraft(rotatePaths(d.document, d.selection, degrees));
      setRotationPreview({ box: d.bounds, angle: degrees });
    } else if (d.kind === "move")
      setDraft(
        moved(d, p, e.altKey),
      );
    else setMarquee(rectangle(d.start, p));
  }
  function moved(d: Drag, p: Point, bypassSnap: boolean) {
    const dx = p.x - d.start.x, dy = p.y - d.start.y;
    const matrix = d.owner.ownerSVGElement?.getScreenCTM?.();
    const tolerance = matrix ? 6 / Math.max(.001, Math.hypot(matrix.a, matrix.b)) : 0;
    return movePaths(d.document, d.selection, dx, bypassSnap ? dy : bottomGuideOffset(d.document, d.selection, dx, dy, snapGuides, tolerance));
  }
  function up(e: PointerEvent<SVGGElement>) {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setMarquee(null);
    setRotationPreview(null);
    if (!active) {
      setDraft(null);
      return;
    }
    const p = point(e);
    if ((d.kind === "resize" && d.handle) || (d.kind === "rotate" && d.bounds)) {
      setDraft(null);
      if (!lockedRef.current && Math.hypot(p.x - d.start.x, p.y - d.start.y) > .01) {
        const origin = d.handle && d.bounds ? handlePoint(d.bounds, d.handle) : p;
        commit(d.kind === "resize" ? resizeFromHandle(d.document, d.selection, d.handle!, { x: origin.x + p.x - d.start.x, y: origin.y + p.y - d.start.y }, proportional) : rotatePaths(d.document, d.selection, rotationFromPointer(d.bounds!, d.start, p, e.shiftKey)), d.selection);
      }
    } else if (d.kind === "move") {
      setDraft(null);
      if (Math.hypot(p.x - d.start.x, p.y - d.start.y) > 0.01)
        commit(
          moved(d, p, e.altKey),
          d.selection,
        );
    } else {
      const travel = Math.hypot(p.x - d.start.x, p.y - d.start.y);
      if (travel < 1.) {
        // 修饰键下的单击：点在笔画上改单笔，点在字的空白处改整字。
        const clicked = d.hit !== null ? [d.hit] : d.hitIds;
        if (d.mode === "add") {
          if (clicked.length) setSelection([...new Set([...d.selection, ...clicked])]);
        } else if (d.mode === "subtract") {
          if (clicked.length) setSelection(d.selection.filter((i) => !clicked.includes(i)));
        } else if (d.mode === "replace") {
          setSelection(clicked);
        }
      } else {
        const ids = selectByRectangle(d.document, rectangle(d.start, p));
        if (d.mode === "add") setSelection([...new Set([...d.selection, ...ids])]);
        else if (d.mode === "subtract") setSelection(d.selection.filter((i) => !ids.includes(i)));
        else setSelection(ids);
      }
    }
    if (d.owner.hasPointerCapture(e.pointerId)) d.owner.releasePointerCapture(e.pointerId);
  }
  function doubleClick(e: MouseEvent<SVGGElement>) {
    if (!active || lockedRef.current || !document || !box) return;
    const p = point(e);
    const matrix = e.currentTarget.ownerSVGElement?.getScreenCTM?.();
    const tolerance = matrix ? 4 / Math.max(.001, Math.hypot(matrix.a, matrix.b)) : 1;
    const hit = hitStroke(document, p, tolerance) ?? groupAt(document, p, tolerance);
    if (hit === null) return;
    const ids = strokesOfSameOwner(document, hit);
    if (ids.length <= 1) { setSelection([hit]); return; }
    setSelection(e.shiftKey ? [...new Set([...selection, ...ids])] : ids);
    const groups = document.strokeGroups;
    const oneCharacter = groups && groups.length === document.strokes.length && ids.every((i) => groups[i] === groups[hit]);
    onMessage(oneCharacter ? `已选中 1 个字 · ${ids.length} 条笔画` : `已选中同一素材的 ${ids.length} 条笔画`);
  }
  function contextMenu(e: MouseEvent<SVGGElement>) {
    if (!active || !document) return;
    e.preventDefault();
    e.stopPropagation();
    canvasFocused.current = true;
    const p = point(e);
    const matrix = e.currentTarget.ownerSVGElement?.getScreenCTM?.();
    const tolerance = matrix ? 6 / Math.max(.001, Math.hypot(matrix.a, matrix.b)) : 1;
    const hit = hitStroke(document, p, tolerance) ?? groupAt(document, p, tolerance);
    const group = hit === null ? [] : strokesOfSameOwner(document, hit);
    // 右键默认把命中的字一起选中；菜单里可以再改成“只选这一笔”。
    if (hit !== null && !selection.includes(hit)) setSelection(group.length ? group : [hit]);
    setMenu({
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - 200)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - 330)),
      hit,
      group,
    });
  }
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setMenu(null); };
    window.addEventListener("pointerdown", close);
    window.addEventListener("wheel", close, { passive: true });
    window.addEventListener("keydown", key);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("wheel", close);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", close);
    };
  }, [menu]);
  function tidySort() {
    if (!document || lockedRef.current || extracting) return;
    const result = sortSelectionForWriting(document, selection);
    if (result.doc === document) { onMessage("选区已经是书写顺序"); return; }
    commit(result.doc, selection);
    onMessage(`已按书写顺序整理 ${selection.length} 条笔画（上→下、左→右）`);
  }
  function tidyMerge() {
    if (!document || lockedRef.current || extracting) return;
    try {
      const result = mergeNearbyEnds(document, selection, 0.6, writtenIds ?? new Set());
      if (!result.merged) { onMessage("没有端点距离在 0.6mm 内、可以拼接的笔画"); return; }
      commit(result.doc, result.selection);
      onMessage(`已拼接 ${result.merged} 处断笔，选区剩 ${result.selection.length} 条`);
    } catch (error) {
      onMessage(String(error));
    }
  }
  function tidyDedupe() {
    if (!document || lockedRef.current || extracting) return;
    const result = dedupeSelection(document, selection);
    if (!result.removed) { onMessage("没有发现逐点重合的重复笔画"); return; }
    commit(result.doc, result.selection);
    onMessage(`已删除 ${result.removed} 条重复笔画`);
  }
  function handleDown(e: PointerEvent<SVGGElement>, handle?: ResizeHandle) {
    if (!active || lockedRef.current || !document || !box || e.button !== 0 || drag.current) return;
    e.preventDefault();
    e.stopPropagation();
    canvasFocused.current = true;
    (window.document.activeElement as HTMLElement)?.blur();
    const p = point(e);
    drag.current = { start: p, current: p, kind: handle ? "resize" : "rotate", document, selection: [...selection], mode: "replace" as const, hit: null, hitIds: [], handle, bounds: box, owner: e.currentTarget, pointerId: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  const lineShapes = useMemo(
    () =>
      visible?.strokes.map((s, i) => (
        <polyline
          key={i}
          points={s.map((p) => `${p.x},${p.y}`).join(" ")}
          fill="none"
          stroke={strokeColor?.(visible, i) || (writtenIds?.has(visible.strokeIds?.[i] || "") ? "#159875" : selected.has(i) ? "#2b579a" : "#171717")}
          strokeWidth={selected.has(i) ? 0.5 : 0.28}
          strokeLinecap="round"
          strokeLinejoin="round"
        >{writtenIds?.has(visible.strokeIds?.[i] || "") && <title>已书写</title>}</polyline>
      )),
    [visible, selection, writtenIds, strokeColor],
  );
  const layer = (
    <g
      className={active ? "canvas-edit-layer active" : "canvas-edit-layer"}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onDoubleClick={doubleClick}
      onContextMenu={contextMenu}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
      style={{ touchAction: active ? "none" : "auto" }}
    >
      {active && visible && (
        <rect
          x={canvasBounds?.x ?? 0}
          y={canvasBounds?.y ?? 0}
          width={canvasBounds?.width ?? visible.width_mm}
          height={canvasBounds?.height ?? visible.height_mm}
          fill="transparent"
        />
      )}
      {lineShapes}
      {marquee && (
        <rect
          x={marquee.x}
          y={marquee.y}
          width={marquee.width}
          height={marquee.height}
          fill="rgba(43, 87, 154, 0.10)"
          stroke="#2b579a"
          strokeWidth={0.3}
          strokeDasharray="1 .7"
          pointerEvents="none"
        />
      )}
    </g>
  );
  const frame = rotationPreview?.box || box;
  const handleNames: Record<ResizeHandle, string> = { nw: "左上", n: "上中", ne: "右上", e: "右中", se: "右下", s: "下中", sw: "左下", w: "左中" };
  const handles = active && frame ? <g ref={handlesRef} className="selection-handles" transform={rotationPreview ? `rotate(${rotationPreview.angle} ${frame.x + frame.width / 2} ${frame.y + frame.height / 2})` : undefined} onPointerMove={move} onPointerUp={up} onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag} style={{ touchAction: "none" }}>
    <rect x={frame.x} y={frame.y} width={Math.max(.05, frame.width)} height={Math.max(.05, frame.height)} fill="none" stroke="#2b579a" strokeWidth={screenUnit} pointerEvents="none" />
    <line x1={frame.x + frame.width / 2} x2={frame.x + frame.width / 2} y1={frame.y} y2={frame.y - 24 * screenUnit} stroke="#2b579a" strokeWidth={screenUnit} pointerEvents="none" />
    {resizeHandles.map((handle) => {
      const p = handlePoint(frame, handle);
      const enabled = ((handle.includes("e") || handle.includes("w")) && frame.width > 0) || ((handle.includes("n") || handle.includes("s")) && frame.height > 0);
      return <g key={handle} role="button" tabIndex={enabled ? 0 : -1} aria-label={`${handleNames[handle]}缩放手柄`} aria-disabled={!enabled} data-resize-handle={handle} className={`selection-handle handle-${handle}`} onPointerDown={(e) => { if (enabled) handleDown(e, handle); }} onKeyDown={(e) => {
        if (!enabled || !document || !box || lockedRef.current || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault(); e.stopPropagation();
        const step = e.shiftKey ? 5 : 1;
        const origin = handlePoint(box, handle);
        commit(resizeFromHandle(document, selection, handle, { x: origin.x + (e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0), y: origin.y + (e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0) }, proportional));
      }}>
        <title>{handleNames[handle]}缩放；角点遵循比例锁，边中点单轴缩放</title>
        <circle cx={p.x} cy={p.y} r={10 * screenUnit} fill="transparent" />
        <circle cx={p.x} cy={p.y} r={4 * screenUnit} fill="white" stroke="#2b579a" strokeWidth={1.25 * screenUnit} pointerEvents="none" />
      </g>;
    })}
    <g role="button" tabIndex={0} aria-label="旋转选区手柄" className="selection-rotate-handle" onPointerDown={(e) => handleDown(e)} onKeyDown={(e) => {
      if (!document || lockedRef.current || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      commit(rotatePaths(document, selection, (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 15 : 1)));
    }}>
      <title>拖动绕中心旋转，Shift 吸附 15°；方向键旋转</title>
      <circle cx={frame.x + frame.width / 2} cy={frame.y - 24 * screenUnit} r={12 * screenUnit} fill="transparent" />
      <circle cx={frame.x + frame.width / 2} cy={frame.y - 24 * screenUnit} r={8 * screenUnit} fill="white" stroke="#2b579a" strokeWidth={screenUnit} pointerEvents="none" />
      <RotateCw x={frame.x + frame.width / 2 - 5 * screenUnit} y={frame.y - 29 * screenUnit} width={10 * screenUnit} height={10 * screenUnit} color="#23477f" pointerEvents="none" />
    </g>
  </g> : null;
  const toolbar = (
    <div className="path-edit-toolbar">
      {onResetWritten && selection.some((index) => writtenIds?.has(document?.strokeIds?.[index] || "")) && <button className="button" disabled={locked || extracting} onClick={() => onResetWritten(selection)}>重置选区书写标记</button>}
      {document && (
        <>
          <button
            className="icon-button"
            aria-label="全选路径 Ctrl+A"
            title="全选路径 Ctrl+A"
            data-tip="全选路径 (Ctrl+A)"
            disabled={!document || locked || extracting}
            onClick={all}
          >
            <CheckSquare size={16} strokeWidth={1.75} />
          </button>
          <button className="icon-button" aria-label="复制 Ctrl+C" title="复制 Ctrl+C" data-tip="复制选中 (Ctrl+C)" disabled={!selection.length || locked || extracting} onClick={copy}><Copy size={16} strokeWidth={1.75} /></button>
          <button className="icon-button" aria-label="剪切 Ctrl+X" title="剪切 Ctrl+X" data-tip="剪切选中 (Ctrl+X)" disabled={!selection.length || locked || extracting} onClick={cut}><Scissors size={16} strokeWidth={1.75} /></button>
          <button className="icon-button" aria-label="粘贴 Ctrl+V" title="粘贴 Ctrl+V" data-tip="粘贴 (Ctrl+V)" disabled={!clipboard.length || locked || extracting} onClick={paste}><ClipboardPaste size={16} strokeWidth={1.75} /></button>
          <button className="icon-button danger-icon" aria-label="删除 Delete" title="删除 Delete" data-tip="删除选中 (Delete)" disabled={!selection.length || locked || extracting} onClick={remove}><Trash2 size={16} strokeWidth={1.75} /></button>
          <span className="edit-toolbar-note">
            {extracting
              ? "字形提取中，编辑已暂停"
              : locked
                ? "作业进行中，编辑已锁定"
                : selection.length
                  ? `已选 ${selection.length} 条完整路径`
                  : "直接在白纸拖框选择；单击字的空白处选整字，Shift 加选、Alt 减选"}
          </span>
        </>
      )}
    </div>
  );
  const contextMenuView = (() => {
    if (!menu) return null;
    const m = menu;
    const act = (action: () => void) => () => { setMenu(null); action(); };
    return (
      <div
        className="context-menu"
        role="menu"
        style={{ left: m.x, top: m.y }}
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        {m.hit !== null && <button role="menuitem" onClick={act(() => setSelection([m.hit!]))}>只选这一笔</button>}
        {m.group.length > 1 && <button role="menuitem" onClick={act(() => setSelection(m.group))}>选中整字（{m.group.length} 笔）</button>}
        {(m.hit !== null || m.group.length > 1) && <hr />}
        <button role="menuitem" disabled={!selection.length} onClick={act(copy)}>复制<kbd>Ctrl+C</kbd></button>
        <button role="menuitem" disabled={!selection.length} onClick={act(cut)}>剪切<kbd>Ctrl+X</kbd></button>
        <button role="menuitem" disabled={!clipboard.length} onClick={act(paste)}>粘贴<kbd>Ctrl+V</kbd></button>
        <button role="menuitem" disabled={!selection.length} onClick={act(duplicate)}>原位复制<kbd>Ctrl+D</kbd></button>
        <button role="menuitem" disabled={!selection.length} onClick={act(remove)}>删除<kbd>Delete</kbd></button>
        <hr />
        <button role="menuitem" disabled={!document?.strokes.length} onClick={act(all)}>全选<kbd>Ctrl+A</kbd></button>
        {selection.length > 0 && <>
          <button role="menuitem" disabled={selection.length < 2 || locked || extracting} onClick={act(tidySort)}>整理：按书写顺序排序</button>
          <button role="menuitem" disabled={locked || extracting} onClick={act(tidyMerge)}>整理：拼接近端点</button>
          <button role="menuitem" disabled={locked || extracting} onClick={act(tidyDedupe)}>整理：删除重复笔画</button>
        </>}
        {onResetWritten && selection.some((index) => writtenIds?.has(document?.strokeIds?.[index] || "")) && <button role="menuitem" onClick={act(() => onResetWritten(selection))}>重置书写标记</button>}
        <button role="menuitem" disabled={!selection.length} onClick={act(() => setSelection([]))}>取消选择<kbd>Esc</kbd></button>
      </div>
    );
  })();
  const historyToolbar = <div className="history-tools" role="group" aria-label="编辑历史">
    <button className="icon-button canvas-tool" title="撤销 Ctrl+Z" aria-label="撤销 Ctrl+Z" data-tip="撤销 (Ctrl+Z)" disabled={!history.length || locked || extracting} onClick={undo}><Undo2 size={16} strokeWidth={1.75} /></button>
    <button className="icon-button canvas-tool" title="重做 Ctrl+Shift+Z" aria-label="重做 Ctrl+Shift+Z" data-tip="重做 (Ctrl+Shift+Z)" disabled={!future.length || locked || extracting} onClick={redo}><Redo2 size={16} strokeWidth={1.75} /></button>
  </div>;
  const inspector =
    selection.length > 0 && box && document ? (
      <div className="selection-inspector">
        <div className="selection-inspector-head">
          <strong>
            选区变换 <small>{selection.length} 条路径</small>
          </strong>
          <div>
            <button
              className="icon-button"
              title="取消选择"
              onClick={() => setSelection([])}
            >
              <X size={15} />
            </button>
          </div>
        </div>
        <div className="selection-fields">
          <NumericEdit
            label="X"
            value={box.x}
            disabled={locked || extracting}
            onCommit={(x) =>
              safe(() => commit(movePaths(document, selection, x - box.x, 0)))
            }
          />
          <NumericEdit
            label="Y"
            value={box.y}
            disabled={locked || extracting}
            onCommit={(y) =>
              safe(() => commit(movePaths(document, selection, 0, y - box.y)))
            }
          />
          <NumericEdit
            label="宽"
            value={box.width}
            disabled={locked || extracting || box.width === 0}
            onCommit={(w) =>
              safe(() =>
                commit(
                  resizePaths(
                    document,
                    selection,
                    w,
                    proportional && box.width
                      ? (box.height * w) / box.width
                      : box.height,
                  ),
                ),
              )
            }
          />
          <button
            className={proportional ? "ratio-lock on" : "ratio-lock"}
            title={proportional ? "等比缩放已开启" : "允许独立拉伸宽高"}
            onClick={() => setProportional((v) => !v)}
          >
            {proportional ? (
              <LockKeyhole size={14} />
            ) : (
              <UnlockKeyhole size={14} />
            )}
          </button>
          <NumericEdit
            label="高"
            value={box.height}
            disabled={locked || extracting || box.height === 0}
            onCommit={(h) =>
              safe(() =>
                commit(
                  resizePaths(
                    document,
                    selection,
                    proportional && box.height
                      ? (box.width * h) / box.height
                      : box.width,
                    h,
                  ),
                ),
              )
            }
          />
          <label className="edit-numeric angle">
            <span>旋转</span>
            <DraftNumberInput
              aria-label="选区旋转角度"
              type="number"
              value={angle}
              disabled={locked || extracting}
              onChange={(e) => setAngle(Number(e.target.value) || 0)}
            />
            <small>°</small>
          </label>
          <button
            className="button small"
            disabled={locked || extracting || angle === 0}
            onClick={() =>
              safe(() => {
                commit(rotatePaths(document, selection, angle));
                setAngle(0);
              })
            }
          >
            应用
          </button>
        </div>
        <p>
          框选按完整路径操作，不裁断笔画。首点标为橙色；校准后按固定画布位置实写，Jog
          只移动笔尖。
        </p>
      </div>
    ) : null;
  return {
    selection,
    undo, redo, copy, cut, paste, remove, selectAll: all,
    canUndo: active && history.length > 0,
    canRedo: active && future.length > 0,
    canCopy: active && selection.length > 0,
    canPaste: active && clipboard.length > 0,
    canSelectAll: active && !!document?.strokes.length,
    layer,
    handles,
    toolbar,
    contextMenu: contextMenuView,
    historyToolbar,
    inspector,
    displayDocument: visible,
    clearSelection: () => setSelection([]),
    selectPaths: (ids: number[]) => setSelection(ids.filter(i => Number.isInteger(i) && i >= 0 && i < (document?.strokes.length || 0))),
    commitAll: (next: Drawing, selection: number[] = []) => commit(next, selection),
    hasEdits: history.length > 0,
  };
}
