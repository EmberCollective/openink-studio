import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lintScrollbars } from '../scripts/lint-scrollbars.mjs';

const entry = "@import './scrollbars.css';";
const styles = entry + '\n:root { --idle: #aaa; --hover: #666; --down: #222 }';
const shared = `
  @media (forced-colors: none) {
    ::-webkit-scrollbar { width: 10px; height: 10px }
    ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent }
    ::-webkit-scrollbar-thumb { border: 2px solid transparent; background-clip: padding-box }
    ::-webkit-scrollbar-thumb:enabled { background-color: var(--idle) }
    ::-webkit-scrollbar-thumb:hover { background-color: var(--hover) }
    ::-webkit-scrollbar-thumb:active { background-color: var(--down) }
    @supports not selector(::-webkit-scrollbar) {
      * { scrollbar-width: thin; scrollbar-color: var(--hover) transparent }
    }
  }
`;

function check(files) {
  const dir = mkdtempSync(join(tmpdir(), 'openink-scrollbars-'));
  try {
    for (const [file, text] of Object.entries({ 'styles.css': styles, 'scrollbars.css': shared, ...files })) {
      if (text !== null) writeFileSync(join(dir, file), text);
    }
    return lintScrollbars(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('one stylesheet entry with global scrollbars, local layout and no duplicate imports', () => {
  assert.deepEqual(check({
    'layout.css': '/* scrollbar-width: thin */ .list { overflow: auto; scrollbar-gutter: stable }',
    'layout.tsx': 'const scrollbarWidth = 8; const list = <div style={{ scrollbarGutter: "stable" }} />;',
  }), []);
  assert.ok(check({ 'scrollbars.css': null }).length);
  assert.ok(check({ 'styles.css': styles.replace(entry, '') }).length);
  assert.ok(check({ 'styles.css': styles + entry }).length);
  assert.ok(check({ 'other.css': entry }).length);
  assert.ok(check({ 'view.ts': 'import "./scrollbars.css"' }).length);
});

test('rejects component-specific selectors and local CSS and JS overrides', () => {
  for (const rule of ['.panel::-webkit-scrollbar-thumb:hover { background: red }',
    '.list { scrollbar-width: none }', '@media print { * { scrollbar-color: auto } }']) {
    assert.ok(check({ 'view.css': rule }).length, rule);
    assert.ok(check({ 'scrollbars.css': shared + rule }).length, rule);
  }
  assert.ok(check({ 'scrollbars.css': shared + '.panel { color: red }' }).length);
  for (const [file, source] of [
    ['view.tsx', '<div style={{ scrollbarWidth: "thin" }} />'],
    ['view.js', 'node.style.scrollbarColor = "auto"'],
    ['view.ts', 'el.style.setProperty("scrollbar-width", "none")'],
    ['view.ts', 'const css = `.view::-webkit-scrollbar { width: ${size}px }`'],
    ['view.ts', 'const style = { "scrollbar-color": "auto" }'],
  ]) assert.ok(check({ [file]: source }).length, source);
});

test('enforces both target dimensions and thumb clipping', () => {
  for (const [from, to] of [['width: 10px', 'width: 8px'], ['height: 10px', 'height: 12px'],
    ['2px solid transparent', '2px solid red'], ['2px solid', '1px solid'], ['padding-box', 'border-box']]) {
    assert.ok(check({ 'scrollbars.css': shared.replace(from, to) }).length, to);
  }
});

test('three visible states must differ after resolving tokens and spelling variants', () => {
  for (const color of ['var(--hover)', '#666666', 'rgb(102, 102, 102)', 'transparent', 'var(--missing)']) {
    assert.ok(check({ 'scrollbars.css': shared.replace('var(--down)', color) }).length, color);
  }
  assert.ok(check({ 'scrollbars.css': shared.replace(/.*:active.*\n/, '') }).length);
  assert.deepEqual(check({ 'styles.css': styles.replace('#222', 'rgba(102,102,102,.5)') }), []);
});

test('state rules cannot mask the active color or reset the transparent hit area', () => {
  const overrides = shared.replace(/(.*:hover.*\n)(.*:active.*\n)/, '$2$1');
  assert.ok(check({ 'scrollbars.css': overrides }).length);
  assert.ok(check({ 'scrollbars.css': shared.replace('var(--hover)', 'var(--hover) !important') }).length);
  assert.ok(check({ 'scrollbars.css': shared.replace('background-color:', 'background:') }).length);
});
