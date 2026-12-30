import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lintWorkbench } from '../scripts/lint-workbench.mjs';

const markup = [
  '<main className="editor-grid">',
  '<div className="workbench-start workbench-pane">',
  '<nav className="activity-rail"></nav><aside className="left-panel panel"><h2 className="sidebar-heading">素材</h2></aside></div>',
  '<WorkbenchSash side="left" />',
  '<section className="canvas-panel workbench-pane"></section>',
  '<WorkbenchSash side="right" />',
  '<aside className="right-panel panel workbench-pane"><nav className="workspace-tabs"></nav></aside></main>',
].join('');
const styles = [
  '@import "./workbench.css";',
  ':root { --workbench-gap: 2px; --radius-lg: 8px; --radius-sm: 4px; --action-bar-height: 48px; --control-h-lg: 36px; --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px }',
  '.activity-rail button { padding: 0; height: var(--control-h-lg); width: var(--control-h-lg); align-items: center }',
  '.activity-rail .activity-settings { margin-top: auto }',
  '.button.workbench-action { min-height: var(--control-h-lg); margin: 0; height: var(--control-h-lg); font-size: var(--font-size-section); letter-spacing: 0.5px }',
  '.left-action, .right-action { height: var(--action-bar-height); align-items: center }',
  '.panel-scroll { overflow: auto }',
  '.sidebar-heading, .left-action, .right-action { padding: 0 var(--space-4) }',
  '.workspace-tab-content > :is(.section, fieldset):not([hidden]) ~ .section, .workspace-tab-content > :is(.section, fieldset):not([hidden]) ~ fieldset > .section { border-top: 1px solid var(--border) }',
  '.panel .section { padding: var(--space-4); gap: var(--space-3) }',
  '.panel .section-collapsible { padding: 0 }',
  '.section-collapsible > .section-summary { padding: 6px var(--space-4) }',
  '.section-collapsible > .section-body { padding: var(--space-3) var(--space-4) var(--space-4); gap: var(--space-3) }',
  '.task-fixed .section { padding: var(--space-2) var(--space-4); gap: var(--space-2) }',
  '@supports (width: 1cqi) {',
  '.panel-scroll .section:not(.section-collapsible), .panel-scroll .section-summary, .panel-scroll .section-body {',
  '  padding-inline-end: max(var(--space-1), var(--space-4) + 100% - 100cqi); } }',
  '.sidebar-heading, .canvas-toolbar, .workspace-tabs { border-bottom: 1px solid var(--border) }',
  '.sidebar-heading, .canvas-toolbar, .workspace-tabs, .panel-scroll .section, .left-action, .task-fixed, .right-action { border-image: linear-gradient(to right, transparent var(--space-1), var(--border) var(--space-1) calc(100% - var(--space-1)), transparent 0) 1 0 }',
  '.left-action, .task-fixed, .right-action { border-top: 1px solid var(--border) }',
].join('\n');
const pane = [
  '.panel { container-type: inline-size }',
  '.activity-rail { padding: var(--space-2) 0 calc((var(--action-bar-height) - 1px - var(--control-h-lg)) / 2) }',
  '.recovery-lock { border: 0 }',
  '.editor-grid { display: flex; gap: var(--workbench-gap); padding: var(--workbench-gap) }',
  '.workbench-pane { border: 1px solid var(--border); border-radius: var(--radius-lg); overflow: hidden }',
  '.workbench-sash::after { border-radius: var(--radius-sm) }',
  '.workbench-sash:focus-visible { outline: 2px solid var(--accent-ring); outline-offset: 1px }',
  '.left-panel { border-inline-start: 1px solid var(--border) }',
].join('\n');

function check(files) {
  const dir = mkdtempSync(join(tmpdir(), 'openink-workbench-'));
  try {
    for (const [file, text] of Object.entries({ 'App.tsx': markup, 'styles.css': styles, 'workbench.css': pane, ...files })) {
      writeFileSync(join(dir, file), text);
    }
    return lintWorkbench(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('shared pane geometry does not constrain controls inside it', () => {
  assert.deepEqual(check({ 'other.css': '.left-panel .button { border: 1px solid var(--border) }' }), []);
  for (const change of [styles.replace('8px', '14px'), styles.replace('2px', '4px'),
    styles.replace('2px', '0'), styles.slice(styles.indexOf(':root')),
    styles.replace('border-top', 'border-right'), styles.replace('1px', '2px')]) {
    assert.ok(check({ 'styles.css': change }).length, change);
  }
});

test('both sides keep the same complete outline and continuous space', () => {
  for (const change of [pane.replace('gap: var(--workbench-gap)', 'gap: 0'), pane.replace('padding:', 'padding-top:'),
    pane.replace('1px solid', '2px solid'), pane.replace('var(--radius-lg)', '8px 0 0 8px'),
    pane.replace('overflow: hidden', 'overflow: visible'), pane.replace('border-inline-start', 'border')]) {
    assert.ok(check({ 'workbench.css': change }).length, change);
  }
});

test('local borders and breakpoint overrides cannot double a seam', () => {
  for (const local of ['.activity-rail { border-right: 1px solid var(--border) }',
    '.studio .left-panel:hover { border-left-width: 2px }', '.statusbar { border-top: 1px solid var(--border) }',
    '.editor-grid > .canvas-panel { margin-left: -4px }', '.workbench-start { box-shadow: inset 0 1px }',
    '@media (max-width: 1200px) { .editor-grid { column-gap: 0 } }',
    '.workbench-pane { margin-inline: 4px }',
    '.right-panel { border-start-start-radius: 0 !important }']) {
    assert.ok(check({ 'local.css': local }).length, local);
  }
});

test('all three columns must opt into the shared outline', () => {
  for (const change of [markup.replace('canvas-panel workbench-pane', 'canvas-panel'),
    markup.replace('<WorkbenchSash side="left" />', ''),
    markup.replace('<WorkbenchSash side="right" />', '<div className="divider" />'),
    markup.replace('activity-rail', 'other'), markup.replace('<nav', '<nav style={{borderRight: 1}}')]) {
    assert.ok(check({ 'App.tsx': change }).length, change);
  }
});

test('the scrollbar fits inside the same 16px inset as the fixed actions', () => {
  for (const change of [styles.replace('16px', '20px'), styles.replace('100cqi', '100vw'),
    styles.replace('width: 1cqi', 'width: 1vw'), styles.replace('gap: var(--space-3)', 'gap: 10px'),
    styles.replace('padding: 0 var(--space-4)', 'padding: 0 17px')]) {
    assert.ok(check({ 'styles.css': change }).length, change);
  }
  assert.ok(check({ 'workbench.css': pane.replace('inline-size', 'normal') }).length);
  for (const change of ['.left-panel .panel-scroll { scrollbar-gutter: stable }',
    '.workspace-tab-content { padding-right: 10px }', '.right-panel .section { padding: 15px }',
    '.left-panel .section-body { row-gap: 16px }', '.left-action { padding-inline-end: 24px }',
    '@media (min-width: 1500px) { .panel-scroll .section { padding: 20px } }']) {
    assert.ok(check({ 'other.css': change }).length, change);
  }
});

test('settings and the primary buttons share one vertical center', () => {
  for (const change of [styles.replace('48px', '52px'), styles.replace('36px', '32px'),
    styles.replace('padding: 0; height:', 'height:'), styles.replace('margin-top: auto', 'margin-top: 6px'), styles.replace('align-items: center', 'align-items: end')]) {
    assert.ok(check({ 'styles.css': change }).length, change);
  }
  assert.ok(check({ 'workbench.css': pane.replace(' - 1px', '') }).length);
  for (const change of ['.activity-settings { transform: translateY(3px) }',
    '.activity-rail { padding-bottom: 12px }', '.left-action { height: 52px }',
    '.left-action button { margin-bottom: 1px }', '.right-action .workbench-action { height: 32px }',
    '.section .workbench-action { background: var(--ink-solid) }', '[data-action=connect] { font-size: 15px }']) {
    assert.ok(check({ 'other.css': change }).length, change);
  }
});

test('the activity rail shares one continuous vertical seam with the left panel', () => {
  for (const change of [pane.replace('border-inline-start', 'border-inline-end'),
    pane.replace('border-inline-start: 1px', 'border-inline-start: 2px'),
    pane + '.left-panel { border-image: linear-gradient(to bottom,transparent 4px,var(--border) 4px) 0 1 }',
    pane + '@media (max-width:1200px){.left-panel {border-image-source: none}}',
    pane + '.activity-rail {border-right: 1px solid var(--border)}']) {
    assert.ok(check({ 'workbench.css': change }).length, change);
  }
});

test('long horizontal dividers leave a 4px opening at both ends', () => {
  for (const change of [styles.replace('to right', 'to bottom'), styles.replace('100% - var(--space-1)', '100%'),
    styles.replace('.panel-scroll .section, ', ''), styles.replace('--radius-sm: 4px', '--radius-sm: 6px'),
    styles.replace('var(--border) var(--space-1)', 'red var(--space-1)')]) {
    assert.ok(check({ 'styles.css': change }).length, change);
  }
  for (const local of ['.section { border-image: none }', '.panel .section { border: 0 }',
    '@media (max-width: 1200px) { .task-fixed { border-image-source: none } }']) {
    assert.ok(check({ 'other.css': local }).length, local);
  }
});

test('a lone properties tab never draws a trailing line before hidden tabs', () => {
  for (const selector of ['.section', '.panel-scroll .section', '.selection-properties',
    '.selection-empty', '.workspace-tab-content', '.workspace-tab-content > .section']) {
    assert.ok(check({ 'other.css': selector + ' { border-bottom: 1px solid var(--border) }' }).length, selector);
  }
  for (const change of [styles.replace(':not([hidden])', ''), styles.replace(' ~ fieldset', ' + fieldset'),
    styles.replace(' ~ .section', ' .section')]) {
    assert.ok(check({ 'styles.css': change }).length, change);
  }
});

test('a sidebar must keep its heading role even if the CSS is unchanged', () => {
  for (const bad of [markup.replaceAll('h2', 'small'), markup.replace('sidebar-heading', 'field-note'),
    markup.replace('workspace-tabs', 'section-heading')]) {
    assert.match(check({ 'App.tsx': bad }).join('\n'), /文字层级与字体规范/);
  }
});
