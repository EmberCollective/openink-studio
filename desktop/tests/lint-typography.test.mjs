import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lintTypography } from '../scripts/lint-typography.mjs';

const base = readFileSync(new URL('../ui/src/workbench.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
function check({ css = base, extra = '', paper = '', jsx = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'openink-type-'));
  try {
    writeFileSync(join(dir, 'workbench.css'), css);
    writeFileSync(join(dir, 'styles.css'), extra);
    if (paper) writeFileSync(join(dir, 'paper.css'), paper);
    writeFileSync(join(dir, 'Example.tsx'), jsx);
    return lintTypography(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('allows approved token roles, modal controls, font: inherit, and SVG text carve-outs', () => {
  assert.deepEqual(check({
    extra: '.modal .field-label { font-size: var(--font-size-section); } .custom-btn { font: inherit; font-weight: 400; } .ink-canvas-character { font-size: var(--font-size-glyph); }',
    paper: '.paper-guideline-label { font-size: 2px; font-weight: 400; }',
    jsx: '<svg><text style={{ fontSize: 10 }}>1</text><tspan style={{ fontWeight: 600 }}>2</tspan></svg>',
  }), []);
});

test('enforces the exact 6 root font-size constants and bans raw px or glyph misuse anywhere', () => {
  for (const [from, to] of [
    ['--font-size-micro: 11px', '--font-size-micro: 10px'],
    ['--font-size-body: 12px', '--font-size-body: 13px'],
    ['--font-size-section: 13px', '--font-size-section: 12px'],
    ['--font-size-panel: 14px', '--font-size-panel: 15px'],
    ['--font-size-dialog: 16px', '--font-size-dialog: 18px'],
    ['--font-size-glyph: 28px', '--font-size-glyph: 24px'],
    ['font-size: var(--font-size-body);', 'font-size: 14px;'],
    ['var(--font-size-panel);\n  font-weight: 400', 'var(--font-size-panel);\n  font-weight: 600'],
    ['var(--font-size-section);\n  font-weight: 400', 'var(--font-size-section);\n  font-weight: 600'],
    ['var(--font-size-body);\n  font-weight: 400', 'var(--font-size-body);\n  font-weight: 500'],
    ['line-height: 18px', 'line-height: 14px'],
    ['.sidebar-heading,', ''],
    ['.section-heading > span:first-child,', ''],
    ['.native-titlebar .application-menu > summary,', ''],
    ['.template-card strong,', ''],
    ['.field-label small,', ''],
  ]) {
    assert.match(check({ css: base.replace(from, to) }).join('\n'), /前端UI一致性规范.md#文字层级与字体规范/, from);
  }
  for (const extra of [
    '.modal-heading h2 { font-size: 16px; }',
    '.other { font-size: 12px; }',
    '.other { font-size: 1rem; }',
    '.other { --font-size-extra: 15px; }',
    '.other { --sidebar-title: 14px; }',
    '.button { font-size: var(--font-size-glyph); }',
    '.code-view { font: 12px/1.75 monospace; }',
    '.modal-heading h2 { font-weight: 600; }',
  ]) {
    assert.match(check({ extra }).join('\n'), /styles\.css:1/, extra);
  }
});

test('scoped overrides, duplicates and narrow windows cannot reset workbench typography', () => {
  for (const extra of [
    '@media(max-width:1280px){.left-panel .sidebar-heading{font-size:var(--font-size-body)}}',
    '.section-heading > span{font: bold 16px sans-serif}',
    '.workspace-tabs { &:hover button { font-weight:700 } }',
    '.selection-empty strong{line-height:16px!important}',
    '.field-label {all:unset}',
    '.template-card strong { font-size: var(--font-size-section); }',
    '.native-titlebar .titlebar-project { font-size: var(--font-size-micro); }',
    '.paper-row strong { font-size: var(--font-size-panel) !important; }',
  ]) assert.match(check({ extra }).join('\n'), /styles\.css:1/, extra);
  assert.ok(check({ css: base + '.sidebar-heading{font-size:var(--font-size-panel)}' }).length);
});

test('inline styles on non-SVG elements cannot override font size, weight or line height', () => {
  for (const style of ['{{fontSize:12}}', '{{lineHeight:10}}', '{{fontWeight:700}}',
    '{{"--font-size-body":"10px"}}', '{customStyle}']) {
    const jsx = '<aside className="left-panel"><h2 style=' + style + '>画板</h2></aside>';
    assert.match(check({ jsx }).join('\n'), /Example\.tsx:1/, style);
  }
  assert.match(check({ jsx: '<div style={{ fontSize: 15 }}>任意弹窗正文</div>' }).join('\n'), /Example\.tsx:1/);
});
