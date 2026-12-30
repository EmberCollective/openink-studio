import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lintTypography } from '../scripts/lint-typography.mjs';

const base = readFileSync(new URL('../ui/src/workbench.css', import.meta.url), 'utf8');
function check({ css = base, extra = '', jsx = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'openink-type-'));
  try {
    writeFileSync(join(dir, 'workbench.css'), css);
    writeFileSync(join(dir, 'styles.css'), extra);
    writeFileSync(join(dir, 'Example.tsx'), jsx);
    return lintTypography(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('sidebar text rules leave modal labels and canvas text independent', () => {
  assert.deepEqual(check({ extra: '.modal .field-label {font-size:13px}',
    jsx: '<svg><text style={{fontSize: 8}}>1</text></svg>' }), []);
});

test('titles, group headings, labels and notes require their own size, weight and line height', () => {
  for (const [from, to] of [
    ['--sidebar-title: 14px', '--sidebar-title: 12px'],
    ['var(--sidebar-title)', 'var(--sidebar-label)'],
    ['var(--sidebar-section)', 'var(--sidebar-title)'],
    ['var(--sidebar-label)', '12px'],
    ['var(--sidebar-note)', 'var(--sidebar-label)'],
    ['font-weight: 600', 'font-weight: 400'],
    ['font-weight: 500', 'font-weight: 600'],
    ['line-height: 18px', 'line-height: 14px'],
    ['.sidebar-heading,', ''],
    ['.section-heading > span:first-child,', ''],
    ['.field-label small,', ''],
  ]) {
    assert.match(check({ css: base.replace(from, to) }).join('\n'), /前端UI一致性规范.md#侧边栏文字层级/, from);
  }
});

test('scoped overrides, shorthand, duplicates and narrow windows cannot reset the scale', () => {
  for (const extra of [
    '@media(max-width:1200px){.left-panel .sidebar-heading{font-size:12px}}',
    '.section-heading > span{font: bold 16px sans-serif}',
    '.workspace-tabs { &:hover button { font-weight:700 } }',
    '.selection-empty strong{line-height:16px!important}',
    '.field-label {all:unset}',
    '.other {--sidebar-title:12px}',
    '.other {font-size:var(--sidebar-note)}',
    '.paper-row strong {font-size:20px!important}',
  ]) assert.match(check({ extra }).join('\n'), /styles.css:1/, extra);
  assert.ok(check({ css: base + '.sidebar-heading{font-size:var(--sidebar-title)}' }).length);
});

test('inline styles on a sidebar or descendants cannot override shared text roles', () => {
  for (const style of ['{{fontSize:12}}', '{{lineHeight:10}}', '{{fontWeight:700}}',
    '{{"--sidebar-title":"10px"}}', '{customStyle}']) {
    const jsx = '<aside className="left-panel"><h2 style=' + style + '>画板</h2></aside>';
    assert.match(check({ jsx }).join('\n'), /Example.tsx:1/, style);
  }
});
