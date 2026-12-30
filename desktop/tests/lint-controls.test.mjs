import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lintControls } from '../scripts/lint-controls.mjs';

function check(source, file = 'Panel.tsx') {
  const dir = mkdtempSync(join(tmpdir(), 'openink-controls-'));
  try {
    writeFileSync(join(dir, file), source);
    return lintControls(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function rejects(source, file = 'Panel.tsx') {
  const errors = check(source, file);
  assert.ok(errors.length, source);
  for (const error of errors) {
    assert.ok(error.startsWith(file + ':'), error);
    assert.match(error, /:\d+\s+.+。建议.+。docs\/contracts\/前端UI一致性规范\.md#控件选用表$/, error);
  }
}

test('shared controls, status text and decorative icons remain reusable', () => {
  assert.deepEqual(check(`
    import { Check } from 'lucide-react';
    import { WorkbenchAction } from './WorkbenchAction';
    import Toggle from './Toggle';
    import { DraftNumberInput } from './DraftNumberInput';
    <section>
      <WorkbenchAction action="connect" onClick={connect} />
      <button className={busy ? "button full" : "button primary full"} onClick={save} />
      <button className="icon-button"><Check /></button>
      <Toggle label="启用" checked={on} onChange={setOn} />
      <DraftNumberInput type="number" className="text-input" />
      <input className="text-input" /><textarea className="text-input" />
      <select><option>选项</option></select>
      <details className="sub-fold"><summary>设置</summary><p role="status">已保存</p></details>
    </section>
  `), []);
  assert.deepEqual(check(`
    function WorkbenchSash() {
      return <div className={dragging ? "workbench-sash dragging" : "workbench-sash"} role="separator" aria-orientation="vertical" tabIndex={0} onPointerDown={start} onKeyDown={step} />;
    }
  `, 'WorkbenchSash.tsx'), []);
  rejects('<div className="workbench-sash" role="separator" aria-orientation="vertical" tabIndex={0} onKeyDown={step} />', 'App.tsx');
  rejects('<div className="workbench-sash" role="separator" tabIndex={0} />', 'WorkbenchSash.tsx');
  rejects('<div role="separator" aria-orientation="vertical" tabIndex={0} onKeyDown={step} />', 'WorkbenchSash.tsx');
});

test('both dynamic branches, extra classes and inline overrides are checked', () => {
  for (const source of [
    '<button />', '<button className="button neon" />', '<button className="primary" />',
    '<button className={busy ? "button" : "button new-style"} />',
    '<button className={`button ${active ? "my-btn" : ""}`} />',
    '<button className={styles.button} />', '<button className="button" style={{fontSize:20}} />',
    '<button className="button" {...props} />', '<input className="new-input" />',
    '<textarea className="special" />', '<select className="fancy" />',
    '<Toggle className="switch" />', '<details className="my-details" />',
    '<DraftNumberInput type="checkbox" />', '<button className="toggle-row" />',
  ]) rejects(source);
});

test('the workbench action and local menu exceptions cannot be copied into other panels', () => {
  const action = `function WorkbenchAction() {
    const variant = paused ? "task-pause-btn" : disconnect ? "" : "primary";
    return <button type="button" className={\`button full workbench-action \${variant}\`} data-action={action} />;
  }`;
  assert.deepEqual(check(action, 'WorkbenchAction.tsx'), []);
  rejects('<button className="button full workbench-action primary" />', 'App.tsx');
  rejects('<button className="button primary full start-button" />', 'App.tsx');
  rejects('<WorkbenchAction className="button primary" action="pause" />');
  rejects('<button className="button primary full inline-submit" />', 'App.tsx');
  rejects('<button className="button full dark" />', 'App.tsx');
  assert.deepEqual(check('<nav className="workspace-tabs"><button /></nav>', 'App.tsx'), []);
  rejects('<nav className="workspace-tabs"><button /></nav>');
  rejects('<nav className={open ? "workspace-tabs" : ""}><button /></nav>', 'App.tsx');
  rejects('<button />', 'App.tsx');
  rejects('<div className="field"><textarea /></div>', 'App.tsx');
  rejects('.task-stop-btn.button { border: 0 }', 'styles.css');
});

test('number editors, checkboxes and sliders have narrow implementation boundaries', () => {
  for (const type of ['number', 'checkbox', 'range', 'radio', 'color', 'file', 'date']) {
    rejects(`<input className="text-input" type={"${type}"} />`);
  }
  rejects('<input type={kind} className="text-input" />');
  rejects('<input type={ok ? "text" : "number"} className="text-input" />');
  const choice = '<label className="ink-page-check"><input type="checkbox" checked={selected} /></label>';
  assert.deepEqual(check(choice, 'InkFontImport.tsx'), []);
  rejects(choice);
  rejects('<input type="checkbox" checked={selected} />', 'InkFontImport.tsx');
  rejects('<>' + choice + choice + '</>', 'InkFontImport.tsx');
});

test('event handlers and interactive roles do not convert arbitrary elements into controls', () => {
  for (const source of [
    '<div onClick={start} />', '<span onKeyDown={toggle} />', '<div onPointerDown={drag} />',
    '<div role="switch" />', '<div role={"button"} />', '<div role={role} />',
    '<div role={busy ? "status" : otherRole} />', '<label onClick={save} />',
    '<div tabIndex={0} />', '<div contentEditable />', '<span className="button" />',
    '<div className="fancy-toggle" />', '<div className="ink-page-card" role="button" />',
    '<button className="button" role="switch" />', '<a href="#" />',
  ]) rejects(source);
});

test('custom controls, third-party components and disguised component imports are rejected', () => {
  for (const source of [
    '<SmartSwitch />', '<my-slider />', '<Widgets.Picker />',
    'function FancyButton() { return <button className="button" /> }',
    'import { Toggle } from "./Other"; <Toggle />',
    'import { Button as Toggle } from "component-package"; <Toggle />',
    'import { Check } from "lucide-react"; <Check onClick={save} />',
    'React.createElement("button", { className: "fancy" })',
  ]) rejects(source);
});

test('controls cannot introduce private CSS variants, even under a media query', () => {
  assert.deepEqual(check('.button.primary:hover, .text-input:focus { color: inherit }', 'styles.css'), []);
  for (const source of [
    '.new-button { color: red }', '.button.new { padding: 0 }', '.new .icon-button { font-size: 16px }',
    '.privateToggle { border: 0 }',
    '.panel .unregistered { cursor: pointer }', '[role="switch"] { display: block }',
    '@media (max-width: 600px) { .local input { height: 10px } }',
  ]) rejects(source, 'styles.css');
});

test('all violations report their own source lines, fixes and the control guide', () => {
  const errors = check('<>\n<input type="number" />\n<input type="checkbox" />\n</>');
  assert.equal(errors.length, 2);
  assert.match(errors[0], /^Panel\.tsx:2 .*DraftNumberInput/);
  assert.match(errors[1], /^Panel\.tsx:3 .*Toggle/);
});
