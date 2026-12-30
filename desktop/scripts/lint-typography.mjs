import { pathToFileURL } from 'node:url';
import { checkInlineStyles, uiSources } from './ui-sources.mjs';

const guide = 'docs/contracts/前端UI一致性规范.md#侧边栏文字层级';
const scale = { title: 14, section: 13, label: 12, note: 11 };
const roles = [
  ['title', 600, 20, ['.sidebar-heading', '.workspace-tabs button[aria-pressed="true"]']],
  ['title', 500, 20, ['.workspace-tabs button']],
  ['section', 600, 18, [
    '.section-heading > span:first-child', '.selection-empty strong',
    '.selection-inspector-head > strong', '.paper-workflow .paper-row > strong',
  ]],
  ['label', 500, 16, ['.sub-fold > summary']],
  ['label', 400, 16, [
    '.field-label', '.toggle-row', '.paper-field', '.paper-fields label',
    '.registration-panel .calibration-grid label', '.speed-row > span', '.jog-step > span',
  ]],
  ['note', 400, 16, [
    '.field-note', '.field-label small', '.sub-fold-meta', '.selection-inspector-head strong small',
    '.selection-inspector > p', '.protocol-note', '.jog-step small', '.section-aside',
  ]],
];

const required = new Map();
for (const [role, size] of Object.entries(scale)) required.set(':root --sidebar-' + role, size + 'px');
for (const [role, weight, height, selectors] of roles) {
  for (const selector of selectors) {
    required.set(selector + ' font-size', 'var(--sidebar-' + role + ')');
    required.set(selector + ' font-weight', String(weight));
    required.set(selector + ' line-height', height + 'px');
  }
}

const area = /\.(?:left-panel|right-panel|panel|panel-scroll|workspace-tab-content|section|section-summary|section-collapsible|section-body|selection-properties|task-fixed|panel-fieldset|calibration-grid)(?![\w-])/;
const names = new Set(roles.flatMap(([, , , selectors]) => selectors.flatMap(s => s.match(/\.[\w-]+/g))));
const sidebar = selector => area.test(selector) || selector.match(/\.[\w-]+/g)?.some(name => names.has(name));
const type = /^(?:all|font|font-size|font-size-adjust|font-weight|line-height)$/;
const token = /--sidebar-(?:title|section|label|note)\b/;
// These shared controls also appear outside the sidebar.
const controlSizes = new Map([
  ['styles.css .modal .field-label', '13px'],
  ['styles.css .jog-step select', '12px'],
  ['paper.css .paper-row strong', '13px'],
]);

export function lintTypography(dir) {
  const errors = [], missing = new Map(required);
  for (const { file, source, css } of uiSources(dir)) {
    const report = (line, reason) => errors.push(file + ':' + line + '  ' + reason + '  见 ' + guide);
    if (!css) {
      checkInlineStyles(source, sidebar, key => type.test(key) || token.test(key),
        line => report(line, '侧栏字号、字重与行高由 workbench.css 统一设置'));
      continue;
    }
    source.walkDecls(d => {
      const prop = d.prop.startsWith('--') ? d.prop : d.prop.toLowerCase();
      const usesToken = token.test(d.prop) || token.test(d.value);
      if (!type.test(prop) && !usesToken) return;
      // Check nested selectors too, so a media query or "&:hover" cannot shrink a heading.
      let scope = '';
      for (let p = d.parent.parent; p; p = p.parent) if (p.selector) scope += p.selector + ' ';
      for (const selector of d.parent.selectors ?? ['']) {
        if (!usesToken && !sidebar(scope + selector)) continue;
        if (d.parent.parent === source && prop === 'font-size' && !d.important &&
            controlSizes.get(file + ' ' + selector) === d.value) continue;
        const key = selector + ' ' + prop;
        const value = required.get(key);
        if (file !== 'workbench.css' || d.parent.parent !== source || d.important || !missing.has(key)) {
          report(d.source.start.line, key + ' 不允许局部覆盖或重复定义');
        } else {
          missing.delete(key);
          if (d.value !== value) report(d.source.start.line, key + ' 应为 ' + value);
        }
      }
    });
  }
  for (const [key, value] of missing) errors.push('workbench.css 缺少 ' + key + ': ' + value + '  见 ' + guide);
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = lintTypography();
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else console.log('侧边栏文字层级检查通过。');
}
