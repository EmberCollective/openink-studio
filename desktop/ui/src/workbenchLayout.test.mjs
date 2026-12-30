import test from "node:test";
import assert from "node:assert/strict";
import * as api from "./workbenchLayout.ts";

function memory(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); },
  };
}

test("P2 curve transitions smoothly from floor (1280) -> golden (1440) -> thirds (1920) -> silver (2560) -> cap (3840)", () => {
  assert.equal(api.defaultPaneWidth("left", 1280), 226);
  assert.equal(api.defaultPaneWidth("right", 1280), 246);
  assert.equal(api.defaultPaneWidth("left", 1200), 224);
  assert.equal(api.defaultPaneWidth("right", 1200), 244);

  const l1440 = api.defaultPaneWidth("left", 1440);
  const r1440 = api.defaultPaneWidth("right", 1440);
  assert.equal(l1440, 240);
  assert.equal(r1440, 260);
  const chrome1440 = l1440 + r1440 + api.fixedChromeOverhead(true, true);
  assert.ok(Math.abs(chrome1440 / 1440 - 0.385) < 0.003);

  assert.equal(api.defaultPaneWidth("left", 1920), 282);
  assert.equal(api.defaultPaneWidth("right", 1920), 302);

  const l2560 = api.defaultPaneWidth("left", 2560);
  const r2560 = api.defaultPaneWidth("right", 2560);
  assert.equal(l2560, 338);
  assert.equal(r2560, 358);
  const chrome2560 = l2560 + r2560 + api.fixedChromeOverhead(true, true);
  assert.ok(Math.abs(chrome2560 / 2560 - 0.293) < 0.002);

  assert.equal(api.defaultPaneWidth("left", 3840), 338);
  assert.equal(api.defaultPaneWidth("right", 3840), 358);
});

test("clamping protects minimum canvas width in dual-pane and single-pane layouts", () => {
  const maxLeftDual = api.maxPaneWidth("left", 1100, true, 260);
  assert.equal(maxLeftDual, 1100 - 54 - api.MIN_CANVAS_WIDTH - 260);
  assert.equal(
    api.clampPaneWidth("left", 420, { containerWidth: 1100, oppositeOpen: true, oppositeWidth: 260 }),
    maxLeftDual,
  );
  // Closing the opposite panel lets the remaining sidebar grow up to its 420px ceiling.
  assert.equal(
    api.clampPaneWidth("left", 420, { containerWidth: 1100, oppositeOpen: false, oppositeWidth: 0 }),
    420,
  );
});

test("resolveEffectiveWidths preserves null defaults and scales dual custom widths without mutating saved values", () => {
  assert.deepEqual(
    api.resolveEffectiveWidths({ left: null, right: null }, { containerWidth: 2560, leftOpen: true, rightOpen: true }),
    { left: null, right: null },
  );
  const wide = { left: 400, right: 400 };
  const narrowed = api.resolveEffectiveWidths(wide, { containerWidth: 1150, leftOpen: true, rightOpen: true });
  const canvas = 1150 - api.fixedChromeOverhead(true, true) - narrowed.left - narrowed.right;
  assert.ok(canvas >= api.MIN_CANVAS_WIDTH);
  assert.ok(narrowed.left >= api.PANE_LIMITS.left.min && narrowed.right >= api.PANE_LIMITS.right.min);
  assert.deepEqual(
    api.resolveEffectiveWidths(wide, { containerWidth: 2560, leftOpen: true, rightOpen: true }),
    wide,
  );
  assert.deepEqual(
    api.resolveEffectiveWidths(wide, { containerWidth: 800, leftOpen: true, rightOpen: true }),
    { left: null, right: null },
  );
});

test("persists custom widths safely and falls back to null on invalid or throwing storage", () => {
  const store = memory();
  assert.deepEqual(api.readWorkbenchWidths(store), { left: null, right: null });
  assert.equal(api.writeWorkbenchWidths({ left: 312.4, right: null }, store), true);
  assert.deepEqual(api.readWorkbenchWidths(store), { left: 312, right: null });
  assert.deepEqual(api.readWorkbenchWidths(memory({ [api.WORKBENCH_WIDTHS_KEY]: "{bad" })), { left: null, right: null });
  assert.deepEqual(
    api.readWorkbenchWidths(memory({ [api.WORKBENCH_WIDTHS_KEY]: JSON.stringify({ left: 99, right: 999 }) })),
    { left: null, right: null },
  );
  const broken = {
    getItem: () => { throw new Error("denied"); },
    setItem: () => { throw new Error("denied"); },
  };
  assert.deepEqual(api.readWorkbenchWidths(broken), { left: null, right: null });
  assert.equal(api.writeWorkbenchWidths({ left: 300, right: 320 }, broken), false);
});
