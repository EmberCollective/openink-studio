import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { PaneSide } from "./workbenchLayout";

type DragSession = {
  pointerId: number;
  startX: number;
  startWidth: number;
  minWidth: number;
  maxWidth: number;
  lastWidth: number;
};

type Props = {
  side: PaneSide;
  hidden: boolean;
  label: string;
  min: number;
  max: number;
  valueNow: number;
  onDragStart: () => { startWidth: number; maxWidth: number };
  onDragMove: (width: number) => void;
  onDragEnd: (width: number) => void;
  onDragCancel: () => void;
  onStep: (delta: number) => void;
  onReset: () => void;
};

/**
 * 工作台侧栏分隔拖动条（参考 VS Code Sash）：
 * 位于两个圆角面板间隙正中，居中显示三颗竖排圆点；支持拖拽调宽、双击恢复默认比例及键盘微调。
 */
export function WorkbenchSash({
  side,
  hidden,
  label,
  min,
  max,
  valueNow,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDragCancel,
  onStep,
  onReset,
}: Props) {
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<DragSession | null>(null);

  useEffect(() => {
    if (!dragging) return;
    document.body.classList.add("workbench-resizing");
    return () => document.body.classList.remove("workbench-resizing");
  }, [dragging]);

  function finishDrag(target: HTMLDivElement, pointerId: number, commit: boolean) {
    const session = dragRef.current;
    if (!session || session.pointerId !== pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId);
    if (commit) onDragEnd(session.lastWidth);
    else onDragCancel();
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (hidden || event.button !== 0) return;
    event.preventDefault();
    const { startWidth, maxWidth } = onDragStart();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth,
      minWidth: min,
      maxWidth,
      lastWidth: startWidth,
    };
    setDragging(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const session = dragRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    const dx = event.clientX - session.startX;
    const signed = side === "left" ? dx : -dx;
    const clamped = Math.round(Math.min(session.maxWidth, Math.max(session.minWidth, session.startWidth + signed)));
    if (clamped !== session.lastWidth) {
      session.lastWidth = clamped;
      onDragMove(clamped);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (hidden) return;
    const step = event.shiftKey ? 4 : 16;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onStep(side === "left" ? -step : step);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onStep(side === "left" ? step : -step);
    } else if (event.key === "Home" || event.key === "Enter") {
      event.preventDefault();
      onReset();
    }
  }

  return (
    <div
      className={`workbench-sash workbench-sash-${side}${dragging ? " dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(valueNow)}
      tabIndex={hidden ? -1 : 0}
      hidden={hidden}
      title="拖拽调节侧栏宽度，双击恢复默认比例"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={event => finishDrag(event.currentTarget, event.pointerId, true)}
      onPointerCancel={event => finishDrag(event.currentTarget, event.pointerId, false)}
      onDoubleClick={onReset}
      onKeyDown={handleKeyDown}
    >
      <span className="workbench-sash-grip" aria-hidden="true">
        <i className="workbench-sash-dot" />
        <i className="workbench-sash-dot" />
        <i className="workbench-sash-dot" />
      </span>
    </div>
  );
}
