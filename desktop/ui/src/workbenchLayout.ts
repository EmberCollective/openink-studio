/**
 * 工作台三栏比例与拖拽宽度持久化（P2 黄金→白银连续曲线）。
 *
 * - 1280px：人因保底 224 / 244 px（画布 58.6%）
 * - 1440px：黄金分割 φ ≈ 1.618（38.5% : 61.5%，236 / 256 px）
 * - 1920px：三分法 1:2（33.2% : 66.8%，278 / 298 px）
 * - 2560px（2K）：白银分割 δs = 1 + √2 ≈ 2.414（29.3% : 70.7%，334 / 354 px）
 * - >2560px：默认上限封顶 334 / 354 px，避免单列表单过宽拉散
 * - 用户通过三点拖动条手动调整后，按像素记住偏好（范围 224/244–420 px，始终保证画布 ≥ 420 px），双击恢复默认比例。
 */

export const WORKBENCH_WIDTHS_KEY = "openink-workbench-widths-v1";
export const ACTIVITY_RAIL_WIDTH = 44;
export const MIN_CANVAS_WIDTH = 420;
export const OVERLAY_BREAKPOINT = 850;

export type PaneSide = "left" | "right";

export type WorkbenchWidths = {
  left: number | null;
  right: number | null;
};

type PaneSpec = {
  min: number;
  max: number;
  defaultMax: number;
  intercept: number;
  slope: number;
};

export const PANE_LIMITS: Record<PaneSide, PaneSpec> = {
  left: { min: 224, max: 420, defaultMax: 338, intercept: 114, slope: 0.0875 },
  right: { min: 244, max: 420, defaultMax: 358, intercept: 134, slope: 0.0875 },
};

export const DEFAULT_WORKBENCH_WIDTHS: WorkbenchWidths = { left: null, right: null };

type WidthStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

/** 对应 workbench.css 中的连续 P2 曲线 clamp(min, calc(intercept + 8.75vw), defaultMax)。 */
export function defaultPaneWidth(side: PaneSide, viewportWidth: number): number {
  const spec = PANE_LIMITS[side];
  const raw = spec.intercept + spec.slope * Math.max(0, viewportWidth);
  return Math.round(Math.min(spec.defaultMax, Math.max(spec.min, raw)));
}

/** 计算 .editor-grid 内除左右面板内容宽和画布宽之外的固定边框/间隙开销（px）。 */
export function fixedChromeOverhead(_leftOpen: boolean, rightOpen: boolean): number {
  // 拖动条零占位悬浮于 2px 缝隙正中：外 padding 4 + (rail 44 + workbench-start 左右边框 2) + 左缝 2 + 右缝(2/0)
  return 4 + ACTIVITY_RAIL_WIDTH + 2 + 2 + (rightOpen ? 2 : 0);
}

/** 在保证中间画布不小于 MIN_CANVAS_WIDTH 的前提下，返回某侧允许的最大宽度。 */
export function maxPaneWidth(
  side: PaneSide,
  containerWidth: number,
  oppositeOpen: boolean,
  oppositeWidth: number,
): number {
  const spec = PANE_LIMITS[side];
  if (!Number.isFinite(containerWidth) || containerWidth <= OVERLAY_BREAKPOINT) return spec.max;
  const leftOpen = side === "left" ? true : oppositeOpen;
  const rightOpen = side === "right" ? true : oppositeOpen;
  const overhead = fixedChromeOverhead(leftOpen, rightOpen);
  const available = Math.floor(containerWidth - overhead - MIN_CANVAS_WIDTH - (oppositeOpen ? oppositeWidth : 0));
  return Math.max(spec.min, Math.min(spec.max, available));
}

export function clampPaneWidth(
  side: PaneSide,
  width: number,
  context: { containerWidth: number; oppositeOpen: boolean; oppositeWidth: number },
): number {
  const spec = PANE_LIMITS[side];
  const ceiling = maxPaneWidth(side, context.containerWidth, context.oppositeOpen, context.oppositeWidth);
  const finite = Number.isFinite(width) ? width : spec.min;
  return Math.round(Math.min(ceiling, Math.max(spec.min, finite)));
}

/**
 * 将用户已保存的偏好宽度映射到当前窗口宽度下的生效值：
 * - null 保持 null（交由 CSS clamp() 曲线实时响应）
 * - 窗口缩窄时按当前容器安全收紧，但不会覆盖用户已保存的宽屏偏好
 */
export function resolveEffectiveWidths(
  saved: WorkbenchWidths,
  context: { containerWidth: number; leftOpen: boolean; rightOpen: boolean },
): WorkbenchWidths {
  const { containerWidth, leftOpen, rightOpen } = context;
  if (!Number.isFinite(containerWidth) || containerWidth <= OVERLAY_BREAKPOINT) {
    return { left: null, right: null };
  }
  const baseLeft = saved.left ?? defaultPaneWidth("left", containerWidth);
  const baseRight = saved.right ?? defaultPaneWidth("right", containerWidth);
  let left = saved.left;
  let right = saved.right;

  if (left !== null && leftOpen) {
    left = clampPaneWidth("left", left, {
      containerWidth,
      oppositeOpen: rightOpen,
      oppositeWidth: rightOpen ? (right ?? baseRight) : 0,
    });
  }
  if (right !== null && rightOpen) {
    right = clampPaneWidth("right", right, {
      containerWidth,
      oppositeOpen: leftOpen,
      oppositeWidth: leftOpen ? (left ?? baseLeft) : 0,
    });
  }
  // 两边都手动拉宽且窗口变窄时，按比例同步收紧以保住 MIN_CANVAS_WIDTH
  if (left !== null && right !== null && leftOpen && rightOpen) {
    const budget = containerWidth - fixedChromeOverhead(true, true) - MIN_CANVAS_WIDTH;
    const total = left + right;
    if (budget > 0 && total > budget) {
      const minTotal = PANE_LIMITS.left.min + PANE_LIMITS.right.min;
      if (budget <= minTotal) {
        left = PANE_LIMITS.left.min;
        right = PANE_LIMITS.right.min;
      } else {
        const extraBudget = budget - minTotal;
        const extraTotal = Math.max(1, total - minTotal);
        left = Math.round(PANE_LIMITS.left.min + ((left - PANE_LIMITS.left.min) / extraTotal) * extraBudget);
        right = Math.max(PANE_LIMITS.right.min, Math.floor(budget - left));
      }
    }
  }
  return { left, right };
}

function normalizeStoredWidth(side: PaneSide, value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  const spec = PANE_LIMITS[side];
  return Number.isFinite(parsed) && parsed >= spec.min && parsed <= spec.max ? Math.round(parsed) : null;
}

export function normalizeWorkbenchWidths(value: unknown): WorkbenchWidths {
  if (!value || typeof value !== "object" || Array.isArray(value)) return DEFAULT_WORKBENCH_WIDTHS;
  const record = value as Record<string, unknown>;
  return {
    left: normalizeStoredWidth("left", record.left),
    right: normalizeStoredWidth("right", record.right),
  };
}

function defaultStorage(): WidthStorage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readWorkbenchWidths(storage?: WidthStorage | null): WorkbenchWidths {
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return DEFAULT_WORKBENCH_WIDTHS;
  try {
    const raw = store.getItem(WORKBENCH_WIDTHS_KEY);
    return raw ? normalizeWorkbenchWidths(JSON.parse(raw)) : DEFAULT_WORKBENCH_WIDTHS;
  } catch {
    return DEFAULT_WORKBENCH_WIDTHS;
  }
}

export function writeWorkbenchWidths(widths: WorkbenchWidths, storage?: WidthStorage | null): boolean {
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return false;
  try {
    store.setItem(WORKBENCH_WIDTHS_KEY, JSON.stringify(normalizeWorkbenchWidths(widths)));
    return true;
  } catch {
    return false;
  }
}
