import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lintSpacing } from '../scripts/lint-spacing.mjs';

const tokens = ':root { --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px }';

function check(css, jsx) {
  const dir = mkdtempSync(join(tmpdir(), 'openink-spacing-'));
  try {
    writeFileSync(join(dir, 'styles.css'), tokens + '\n' + css);
    if (jsx) writeFileSync(join(dir, 'App.tsx'), jsx);
    return lintSpacing(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('workbench gaps accept only the four spacing tokens on either axis', () => {
  for (const selector of ['.panel .fixture', '.editor-grid .example']) {
    const rule = declaration => selector + ' { ' + declaration + ' }';
    for (const prop of ['gap', 'row-gap', 'column-gap']) {
      for (const n of [1, 2, 3, 4]) {
        const css = rule(`${prop}: var(--space-${n})`);
        assert.deepEqual(check(css), [], css);
      }
      for (const value of ['4px', '8px', '12px', '16px', '7px', 'var(--space-5)', 'var(--missing)']) {
        const css = rule(prop + ': ' + value);
        assert.ok(check(css).length, css);
      }
    }
    assert.deepEqual(check(rule('gap: var(--space-2) var(--space-4)')), []);
    for (const pair of ['4px var(--space-2)', 'var(--space-3) 8px', 'var(--space-1) var(--missing)']) {
      assert.ok(check(rule('gap: ' + pair)).length, pair);
    }
  }
});

test('paragraph spacing belongs to the parent gap, including at narrow widths', () => {
  const parent = '.panel .fixture { display: grid; gap: var(--space-2) }';
  assert.deepEqual(check(parent + '.panel p + p { margin: 0 }'), []);
  for (const declaration of ['margin: 0 0 8px', 'margin-top: var(--space-2)', 'margin-block-start: 4px']) {
    assert.ok(check(parent + '.panel p + p { ' + declaration + ' }').length, declaration);
  }
  assert.ok(check(parent + '@media (max-width: 850px) { .panel .fixture { column-gap: 8px } }').length);
});

test('fields use a 4px gap and field grids use 12px rows and 8px columns', () => {
  const fields = '.field { gap: var(--space-1) } .field-grid { gap: var(--space-3) var(--space-2) }';
  assert.deepEqual(check(fields), []);
  for (const change of [
    '.field { gap: var(--space-2) }',
    '.field { gap: 4px }',
    '.field-grid { gap: var(--space-2) var(--space-3) }',
    '.field-grid { gap: 12px 8px }',
    '@media (max-width: 850px) { .field-grid { row-gap: var(--space-1) } }',
  ]) assert.ok(check(fields + change).length, change);
});

test('inline panel gaps cannot bypass CSS and modal controls are outside the workbench', () => {
  for (const style of ['gap: 8', 'rowGap: "4px"', 'columnGap: "var(--space-2)"']) {
    assert.ok(check('', `<aside className="panel" style={{ ${style} }} />`).length, style);
  }
  assert.deepEqual(check('.modal .button { gap: 7px; margin-top: 6px }'), []);
});

test('scoped and responsive declarations cannot replace shared spacing', () => {
  for (const css of [
    '.section .columns { gap: 3px }', '.panel .row { gap: var(--space-2) !important }',
    '.selection-empty p { margin-bottom: var(--space-1) }', '.panel .row { margin-inline: 17px }',
    '.panel .field.compact { column-gap: var(--space-3) }',
    '@media (max-width: 850px) { .panel { --space-1: 7px } }',
    '.field-grid { grid-column-gap: var(--space-4) }',
  ]) assert.ok(check(css).length, css);
  assert.deepEqual(check('.panel .row { margin-inline: var(--space-2) }.field-grid { row-gap: var(--space-3); column-gap: var(--space-2) }'), []);
  assert.ok(check('', '<main className="editor-grid"><div style={{ marginTop: 22 }} /></main>').length);
});
