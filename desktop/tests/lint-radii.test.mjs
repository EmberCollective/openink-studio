import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lintRadii } from '../scripts/lint-radii.mjs';

// Use a clean fixture directory so existing UI exceptions cannot mask regressions.
function check(source, extension = 'css') {
  const dir = mkdtempSync(join(tmpdir(), 'openink-radii-'));
  try {
    writeFileSync(join(dir, 'sample.' + extension), source);
    return lintRadii(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [selectors, min, max] of [
  [['.keycap', '.tag'], 4, 6],
  [['.row'], 8, 10],
  [['input', 'button', '.button', '.small-button', 'textarea', 'select', 'summary'], 4, 4],
  [['.card'], 12, 16],
  [['.floating-panel', '.settings-panel', '.window'], 14, 20],
]) {
  test(selectors.join(', ') + ' enforce inclusive radius limits', () => {
    for (const selector of selectors) {
      const rule = radius => `${selector} { border-radius: ${radius}px }`;
      for (const value of [min, max]) assert.deepEqual(check(rule(value)), [], rule(value));
      for (const value of [min - 1, max + 1]) assert.ok(check(rule(value)).length, rule(value));
    }
  });
}

test('button radius resolves CSS tokens and rejects square and pill shapes', () => {
  const token = radius => `:root { --radius-control: ${radius} } .button { border-radius: var(--radius-control) }`;
  assert.deepEqual(check(token('4px')), []);
  assert.ok(check(token('14px')).length);
  for (const value of ['0', '6px', '8px', '999px', '50%']) {
    assert.ok(check(`button { border-radius: ${value} }`).length, value);
  }
});

test('checks individual physical and logical corners and each shorthand value', () => {
  for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right',
    'start-start', 'start-end', 'end-start', 'end-end']) {
    const rule = radius => `.card { border-${corner}-radius: ${radius}px }`;
    assert.deepEqual(check(rule(12)), [], corner);
    assert.ok(check(rule(10)).length, corner);
  }
  assert.deepEqual(check('.button { border-radius: 4px 4px 4px 4px / 4px }'), []);
  assert.ok(check('.button { border-radius: 4px 4px 8px 4px }').length);
});

test('checks React numeric pixels, CSS strings, classes and per-corner style properties', () => {
  const jsx = source => check(source, 'tsx');
  assert.deepEqual(jsx('<button style={{ borderRadius: 4 }} />'), []);
  assert.deepEqual(jsx('<div className="floating-panel" style={{ borderStartEndRadius: "20px" }} />'), []);
  assert.ok(jsx('<button style={{ borderRadius: 12 }} />').length);
  assert.ok(jsx('<button style={{ borderRadius: "50%" }} />').length);
  assert.ok(jsx('<div className="card" style={{ borderTopLeftRadius: 8 }} />').length);
  assert.ok(jsx('<div className="floating-panel" style={{ borderEndStartRadius: "12px" }} />').length);
});

test('direct inner radius subtracts padding with a four pixel floor', () => {
  const nested = (outer, padding, inner) => check(`
    .card { border-radius: ${outer}px; padding: ${padding}px }
    .card > .inner { border-radius: ${inner}px }
  `);
  assert.deepEqual(nested(16, 8, 8), []);
  assert.ok(nested(16, 8, 10).length);
  assert.deepEqual(nested(12, 12, 4), []);
  assert.ok(nested(12, 12, 6).length);
});

test('only square non-control shapes can use 50 percent', () => {
  const circle = ' { width: 6px; height: 6px; border-radius: 50% }';
  assert.deepEqual(check('.indicator' + circle), []);
  assert.ok(check('button' + circle).length);
  assert.ok(check('.label { width: 40px; height: 6px; border-radius: 50% }').length);
});

test('check resolved local tokens, aliases and computed styles without a legacy allowlist', () => {
  const alias = ':root { --r: 14px; --alias: var(--r); }';
  assert.deepEqual(check(alias + '.floating-panel { border-radius: var(--alias) }'), []);
  assert.ok(check(alias + '.floating-panel { --r: 8px; border-radius: var(--alias) }').length);
  assert.ok(check('.button { border-radius: 7px }').length);
  assert.ok(check('.button { border-radius: var(--unknown) }').length);
  assert.ok(check('<button style={{ borderRadius: on ? 4 : 8 }} />', 'tsx').length);
  assert.ok(check('<button style={{ borderRadius: value }} />', 'tsx').length);
});

test('docked surfaces have square seams, independent children keep their own scale', () => {
  for (const selector of ['.workbench-start > .activity-rail', '.left-panel', '.sidebar-heading',
    '.ink-canvas-panel', '.ink-side-panel', '.ink-properties', '.workspace-tabs', '.task-fixed']) {
    assert.deepEqual(check(selector + ' { border-radius: 0 }'), []);
    assert.ok(check(selector + ' { border-radius: 14px }').length);
    assert.ok(check(selector + ' { border-end-end-radius: 4px }').length);
  }
  assert.deepEqual(check('.workbench-pane { border-radius: 8px }'), []);
  for (const radius of ['0', '6px', '10px', '14px', '8px 0 0 8px']) {
    assert.ok(check('.workbench-pane { border-radius: ' + radius + ' }').length);
  }
  assert.deepEqual(check('.left-panel { padding: 16px; border-radius: 0 } .left-panel > .button { border-radius: 4px }'), []);
  assert.ok(check('<aside className="left-panel panel" style={{ borderRadius: 14 }} />', 'tsx').length);
  assert.deepEqual(check('.ink-variants { border-radius: 14px } .ink-variant { border-radius: 12px }'), []);
});

test('left-aligned selection marks round only exposed corners', () => {
  const mark = '.font-rule-nav-item[aria-pressed="true"]::before';
  assert.deepEqual(check(mark + ' { border-radius: 0 4px 4px 0 }'), []);
  for (const value of ['4px', '0 4px 4px 4px', '0 6px 6px 0', '0 7px 7px 0']) {
    assert.ok(check(mark + ' { border-radius: ' + value + ' }').length);
  }
});

test('card groups keep both gap axes on the assigned scale', () => {
  for (const [group, size] of [['.ink-character-grid', 8], ['.ink-page-thumbnails', 8],
    ['.ink-variant-list', 12], ['.settings-panels', 12], ['.variant-grid', 16]]) {
    const gap = size + 'px';
    const rule = props => group + ' { ' + props + ' }';
    assert.deepEqual(check(rule('gap: ' + gap)), []);
    assert.deepEqual(check(rule('row-gap: ' + gap + '; column-gap: ' + gap)), []);
    assert.deepEqual(check(rule('gap: ' + gap + ' ' + gap)), []);
    for (const props of ['display:grid', 'row-gap:' + gap, 'gap:10px', 'gap:0 ' + gap,
      'gap:' + gap + ' 14px', 'gap:' + gap + '; grid-column-gap:15px']) {
      assert.ok(check(rule(props)).length, rule(props));
    }
  }
});

test('character panels have a separate 16px default and 12px narrow layout', () => {
  const wide = '.ink-character-body { gap: 16px }';
  const narrow = '@media (max-width:1100px) { .ink-character-body { gap: 12px } }';
  const stack = '@media (max-width:780px) { .ink-character-body { grid-template-columns:1fr } }';
  assert.deepEqual(check(wide + narrow + stack), []);
  assert.deepEqual(check('.variant-grid { gap: 16px } @media (max-width:700px) { .variant-grid { grid-template-columns:1fr } }'), []);
  for (const css of [wide, narrow, narrow + wide, wide.replace('16px', '12px') + narrow,
    wide + narrow.replace('1100', '1099'), wide + narrow.replace('gap:', 'row-gap:'),
    wide + narrow + stack.replace('1fr', '1fr; column-gap:16px')]) {
    assert.ok(check(css).length, css);
  }
});

test('gap aliases work without hiding a scoped, inline or later override', () => {
  const cards = ':root { --space: 8px; --alias: var(--space) } .ink-character-grid { gap: var(--alias) }';
  assert.deepEqual(check(cards + '.ink-character-grid > .card { gap: 3px }'), []);
  for (const extra of ['.ink-character-grid { gap: 12px }', '.modal .ink-character-grid { row-gap: 4px }',
    '@media (max-width:780px) { :root { --space: 12px } }', '.ink-character-grid { --alias: var(--alias) }']) {
    assert.ok(check(cards + extra).length, extra);
  }
  assert.ok(check('<div className="ink-character-grid" style={{ columnGap: 4 }} />', 'tsx').length);
});

test('rectangular controls share one radius across panes, dialogs and nested menus', () => {
  for (const selector of ['.editor-grid .button', '.activity-rail button', '.left-panel .text-input',
    '.right-panel select', '.canvas-toolbar .icon-button', '.statusbar .zoom-value', '.editor-grid input',
    '.editor-grid textarea', '.modal .button', '.context-menu button', '.ink-page-card', '.ink-page-check',
    '.ink-character-card.button', '.template-card', '.font-rule-nav-item', '.menu-item', '.ink-step',
    '.button.workbench-action', '.toolbar :is(button, input)', 'div[role="button"]', 'input[type="text"]']) {
    assert.deepEqual(check(selector + ' { border-radius: 4px }'), [], selector);
    assert.ok(check(selector + ' { border-radius: 8px }').length, selector);
    assert.ok(check(selector + ':hover { border-top-right-radius: 6px }').length, selector);
  }
  const menu = '.context-menu { border-radius: 14px; padding: 4px }';
  assert.deepEqual(check(menu + '.context-menu > button { border-radius: 4px }'), []);
  assert.ok(check(menu + '.context-menu > button { border-radius: 10px }').length);
});

test('only edge tabs and native caption buttons can have square control corners', () => {
  for (const selector of ['.native-titlebar .window-controls .icon-button', '.ink-mode-tabs button',
    '.workspace-tabs button']) {
    assert.deepEqual(check(selector + ' { border-radius: 0 }'), []);
    assert.ok(check(selector + ':hover { border-radius: 4px }').length);
  }
  assert.ok(check('.new-tabs button { border-radius: 0 }').length);
  assert.ok(check('.window-controls .button { border-radius: 0 }').length);
});

test('round switch and slider parts have their own dimensions and shape', () => {
  assert.deepEqual(check('.switch { border-radius: 10px }'), []);
  assert.ok(check('.switch { border-radius: 8px }').length);
  assert.ok(check('button.switch { border-radius: 10px }').length);
  for (const selector of ['.switch i', '.dual-slider-thumb::-webkit-slider-thumb', '.dual-slider-thumb::-moz-range-thumb']) {
    const shape = selector + ' { width: 11px; height: 11px; border-radius: 50% }';
    assert.deepEqual(check(shape), []);
    assert.ok(check(shape.replace('50%', '4px')).length);
    assert.ok(check(shape.replace('width: 11px', 'width: 12px')).length);
  }
});

test('shared tokens cannot be shadowed or removed, and diagnostics point to the control table', () => {
  const css = ':root { --radius-sm: 4px } button { border-radius: var(--radius-sm) }';
  assert.deepEqual(check(css), []);
  for (const extra of ['.modal { --radius-sm: 8px }', '@media (max-width: 900px) { :root { --radius-sm: 6px } }',
    '.editor-grid { display: flex }', 'button { border-start-end-radius: 8px }',
    '.button { all: unset }', '.button { -webkit-border-radius: 8px }',
    'button { &:hover { border-radius: 8px } }', 'button { @media (max-width: 850px) { border-radius: 8px } }']) {
    const errors = check(css + extra);
    assert.ok(errors.length, extra);
    assert.ok(errors.every(e => e.includes('docs/contracts/前端UI一致性规范.md#控件选用表')));
  }
  assert.ok(check('<div style={{ "--radius-sm": "6px" }} />', 'tsx').length);
});

test('registered controls cannot be restyled by a class-only selector', () => {
  for (const name of ['ink-stroke-chip', 'font-rule-set-select', 'workbench-action', 'font-preview-retry', 'trajectory-zoom']) {
    assert.match(check('.' + name + ' { border-radius: 12px }')[0], /sample.css:1.*4px/);
  }
  for (const jsx of ['<div role="button" style={{borderRadius:8}} />',
    '<DraftNumberInput style={{borderEndEndRadius:10}} />',
    '<button style={{ ["borderRadius"]:8 }} />']) assert.ok(check(jsx, 'tsx').length, jsx);
});
