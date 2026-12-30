import { pathToFileURL } from 'node:url';
import { checkInlineStyles, dialog, uiSources } from './ui-sources.mjs';

const gap = /^(?:grid-)?(?:(row|column)-)?gap$/;
const margin = /^margin(?:-|$)/;
const token = /^var\(--space-([1-4])\)$/;
const area = /\.(?:editor-grid|workbench-pane|workbench-start|canvas-panel|sidebar-heading|workspace-tabs|section|section-heading|section-summary|panel-fieldset|selection-properties|panel|panel-scroll|workspace-tab-content|left-panel|right-panel|native-titlebar|statusbar|canvas-toolbar|activity-rail|task-fixed|left-action|right-action|section-body|section-collapsible|panel-group)(?![\w-])/;
const paragraph = /(?:^|[\s>+~])p(?![\w-])|\.field-note(?![\w-])/;
const classes = selector => selector.match(/\.[\w-]+/g) ?? [];
const rhythm = new Map();
for (const [steps, names] of [
  [[1], '.field .segmented .activity-rail .canvas-edit-tools .path-edit-toolbar .history-tools .jog-pad .pdf-pages .background-pagination'],
  [[2], '.port-row .font-select-row .action-stack .action-row .pen-buttons .task-buttons .batch-order .toggle-row .speed-row .recover-card .batch-list .jog-step .selection-inspector .selection-fields .selection-inspector-head .clipboard-actions .clipboard-heading .application-menus .run-readiness .upload-zone'],
  [[3], '.sub-fold-body .panel-group .selection-empty .text-layout-options .registration-panel .calibration-controls .batch-panel .bg-status-group'],
  [[1, 3], '.coordinate-caption'],
  [[3, 2], '.field-grid .calibration-grid'],
]) {
  for (const name of names.split(' ')) rhythm.set(name, steps);
}

export function lintSpacing(dir) {
  const errors = [], seen = new Set();
  let complete = false, resetParagraphs = false;
  for (const { file, source, css } of uiSources(dir)) {
    const report = (line, reason) => errors.push(file + ':' + line + '  ' + reason);
    if (!css) {
      checkInlineStyles(source, name => area.test(name) || rhythm.has(name),
        key => gap.test(key) || margin.test(key) || key.startsWith('--space-') || /^border-.*radius$/.test(key),
        line => report(line, '首页圆角和间距由共享 CSS 管理'));
      continue;
    }
    if (file === 'workbench.css') complete = true;
    source.walkDecls(d => {
      const prop = d.prop.toLowerCase(), line = d.source.start.line;
      const step = d.prop.match(/^--space-([1-4])$/);
      if (step && (d.parent.selector !== ':root' || d.parent.parent !== source ||
          d.value.trim() !== 4 * Number(step[1]) + 'px' || d.important)) report(line, '禁止修改或局部覆盖 ' + d.prop);
      if (!gap.test(prop) && !margin.test(prop)) return;
      for (const selector of d.parent.selectors ?? []) {
        if (dialog.test(selector)) continue;
        const name = classes(selector.split(/[\s>+~]+/).at(-1)).find(c => rhythm.has(c));
        const fixed = rhythm.get(name);
        const text = paragraph.test(selector);
        // Group spacing is distinct from the space between an icon and its caption.
        const groupText = text && (classes(selector).some(c => rhythm.has(c)) ||
          /^(?:p(?![\w-])|\.field-note(?![\w-]))/.test(selector));
        if (!area.test(selector) && !fixed && !groupText) continue;
        if (selector === '.panel-scroll p' && prop === 'margin' && d.value === '0' && d.parent.parent === source) {
          resetParagraphs = true;
        }
        // Pane gutters and joined tab buttons have a separate structural contract.
        if (selector === '.editor-grid' || (selector === '.right-panel > .workspace-tabs' && prop === 'gap' && d.value === '0')) continue;
        const values = d.value.trim().split(/\s+/);
        if (margin.test(prop)) {
          if (selector === '.editor-grid > .canvas-panel' && prop === 'margin-left') continue;
          if (values.some(v => v !== '0' && (text || (v !== 'auto' && !token.test(v))))) {
            report(line, selector + '  段落由父容器用 gap 分隔，其他外边距只能使用间距变量');
          }
          continue;
        }
        const axis = prop.match(gap)[1];
        const [row, col = row] = values.map(v => Number(v.match(token)?.[1]));
        const [wantRow, wantCol = wantRow] = fixed ?? [];
        if (d.important || values.length > (axis ? 1 : 2) || !row || !col ||
            (fixed && ((axis !== 'column' && row !== wantRow) || (axis !== 'row' && col !== wantCol)))) {
          report(line, selector + '  ' + prop + ' 应使用 ' + (fixed ? fixed.map(n => 'var(--space-' + n + ')').join(' ') : '--space-1 至 --space-4'));
        }
        if (!axis && selector === name && d.parent.parent === source) seen.add(name);
      }
    });
  }
  if (complete) {
    if (!resetParagraphs) errors.push('.panel-scroll p 缺少段落外边距重置');
    for (const name of rhythm.keys()) {
      if (!seen.has(name)) errors.push(name + ' 缺少默认间距');
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = lintSpacing();
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else console.log('首页组件与段落间距检查通过。');
}
