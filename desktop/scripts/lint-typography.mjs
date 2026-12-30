import { pathToFileURL } from 'node:url';
import { checkInlineStyles, property, ts, uiSources } from './ui-sources.mjs';

const guide = 'docs/contracts/前端UI一致性规范.md#文字层级与字体规范';
const scale = { micro: 11, body: 12, section: 13, panel: 14, dialog: 16, glyph: 28 };
const glyphSelectors = new Set(['.ink-preview-glyph > span', '.ink-canvas-character']);
const allowedFontSize = /^var\(--font-size-(micro|body|section|panel|dialog|glyph)\)$/;
const roles = [
  ['panel', 400, 20, ['.sidebar-heading', '.workspace-tabs button[aria-pressed="true"]', '.workspace-tabs button']],
  ['section', 400, 18, [
    '.section-heading > span:first-child', '.selection-empty strong',
    '.selection-inspector-head > strong', '.paper-workflow .paper-row > strong',
  ]],
  ['body', 400, 16, [
    '.native-titlebar .application-menu > summary', '.native-titlebar .titlebar-project', '.statusbar',
    '.sub-fold > summary', '.field-label', '.toggle-row', '.paper-field', '.paper-fields label',
    '.registration-panel .calibration-grid label', '.speed-row > span', '.jog-step > span',
    '.threshold-row > span', '.pdf-pages', '.field-note', '.selection-inspector > p',
    '.template-card strong', '.upload-zone strong', '.legacy-picker strong', '.threshold-row strong',
    '.reg-metric strong', '.text-button.task-batch-summary', '.task-progress-top',
    '.task-progress-label', '.task-progress-label strong', '.run-readiness', '.run-readiness button',
  ]],
  ['micro', 400, 16, [
    '.field-label small', '.sub-fold-meta', '.selection-inspector-head strong small',
    '.protocol-note', '.jog-step small', '.section-aside', '.template-card small',
    '.upload-zone small', '.legacy-picker small', '.reg-metric span', '.batch-item small',
    '.pen-buttons small', '.threshold-row small', '.application-menu kbd', '.jog-center',
    '.task-progress-label small',
  ]],
];

const required = new Map([[':root font-size', 'var(--font-size-body)']]);
for (const [role, size] of Object.entries(scale)) required.set(':root --font-size-' + role, size + 'px');
for (const [role, weight, height, selectors] of roles) {
  for (const selector of selectors) {
    required.set(selector + ' font-size', 'var(--font-size-' + role + ')');
    required.set(selector + ' font-weight', String(weight));
    required.set(selector + ' line-height', height + 'px');
  }
}

const area = /\.(?:native-titlebar|statusbar|left-panel|right-panel|panel|panel-scroll|workspace-tab-content|section|section-summary|section-collapsible|section-body|selection-properties|task-fixed|panel-fieldset|calibration-grid)(?![\w-])/;
const roleNames = new Set(
  roles
    .flatMap(([, , , selectors]) => selectors.flatMap(s => s.match(/\.[\w-]+/g) ?? []))
    .filter(name => name !== '.text-button')
);
const lockedScope = selector => area.test(selector) || selector.match(/\.[\w-]+/g)?.some(name => roleNames.has(name));
const sidebarInline = lockedScope;
const typeProp = /^(?:all|font|font-size|font-size-adjust|font-weight|line-height)$/;
const fontToken = /^--(?:font-size|sidebar-(?:title|section|label|note))\b/;
const usesFontToken = text => /--(?:font-size-[\w-]+|sidebar-(?:title|section|label|note))\b/.test(text);
const controlSizes = new Map([
  ['styles.css .modal .field-label', 'var(--font-size-section)'],
  ['styles.css .jog-step select', 'var(--font-size-body)'],
  ['paper.css .paper-row strong', 'var(--font-size-panel)'],
  ['paper.css .paper-row > span', 'var(--font-size-body)'],
  ['styles.css .button.workbench-action', 'var(--font-size-section)'],
  ['styles.css .small-status.connection-badge', 'var(--font-size-micro)'],
  ['styles.css .titlebar-about-head', 'var(--font-size-panel)'],
  ['styles.css .titlebar-about-row', 'var(--font-size-body)'],
  ['styles.css .native-titlebar .preview-badge', 'var(--font-size-micro)'],
]);
const controlWeights = new Map([
  ['paper.css .paper-row strong', '400'],
  ['styles.css .titlebar-about-head strong', '400'],
  ['styles.css .titlebar-about-version', '400'],
  ['styles.css .field-note strong', '400'],
]);
const controlLines = new Map([
  ['styles.css .panel-fieldset .button', '1'],
]);
const nonUiSvgSizes = new Set(['paper.css .paper-guideline-label']);

function checkJsxTypography(source, report) {
  checkInlineStyles(source, sidebarInline, key => typeProp.test(key) || fontToken.test(key),
    line => report(line, '工作台字号、字重与行高由 workbench.css 统一设置'));
  function visit(node) {
    const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    if (tag) {
      const name = tag.tagName.getText(source);
      if (name !== 'text' && name !== 'tspan') {
        const style = tag.attributes.properties.find(a => a.name?.text === 'style')?.initializer;
        const expr = style && ts.isJsxExpression(style) ? style.expression : null;
        if (expr && ts.isObjectLiteralExpression(expr)) {
          for (const p of expr.properties) {
            const key = property(p.name?.text ?? '');
            if (key && (typeProp.test(key) || fontToken.test(key) || key === 'font-family')) {
              report(source.getLineAndCharacterOfPosition(p.getStart()).line + 1,
                '禁止在非 SVG <text> 元素上内联设置 ' + key + '，请使用共享样式与固定字号常量');
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

export function lintTypography(dir) {
  const errors = [], missing = new Map(required);
  for (const { file, source, css } of uiSources(dir)) {
    const report = (line, reason) => errors.push(file + ':' + line + '  ' + reason + '  见 ' + guide);
    if (!css) {
      checkJsxTypography(source, report);
      continue;
    }
    source.walkDecls(d => {
      const prop = d.prop.startsWith('--') ? d.prop : d.prop.toLowerCase();
      const val = d.value.trim();
      const line = d.source.start.line;
      const isTokenDecl = fontToken.test(prop);
      const isType = typeProp.test(prop);
      if (!isTokenDecl && !isType && !usesFontToken(val)) return;

      if (prop === 'font' && val !== 'inherit') {
        report(line, '禁止使用带字号的 font 简写（仅允许 font: inherit）');
        return;
      }
      if (prop === 'font-weight' && val !== '400' && val !== 'normal' && val !== 'inherit') {
        report(line, (d.parent.selector ?? '') + ' font-weight 须为 400（禁止加粗）');
      }

      let scope = '';
      for (let p = d.parent.parent; p; p = p.parent) if (p.selector) scope += p.selector + ' ';
      for (const selector of d.parent.selectors ?? ['']) {
        const cleanSel = selector.trim();
        const key = cleanSel + ' ' + prop;
        const fullKey = file + ' ' + cleanSel;

        // Layer A: Global fixed font-size constant check across ALL CSS files.
        if (isTokenDecl) {
          if (file !== 'workbench.css' || d.parent.parent !== source || cleanSel !== ':root' || d.important || !missing.has(key)) {
            report(line, key + ' 不允许新增、局部覆盖或重复定义字号常量');
          } else {
            missing.delete(key);
            if (val !== required.get(key)) report(line, key + ' 应为 ' + required.get(key));
          }
          continue;
        }
        if (prop === 'font-size') {
          if (nonUiSvgSizes.has(fullKey) && d.parent.parent === source && !d.important && val === '2px') continue;
          const m = val.match(allowedFontSize);
          if (!m) {
            report(line, cleanSel + ' font-size 仅允许使用固定常量 var(--font-size-micro|body|section|panel|dialog|glyph)');
            continue;
          }
          if (m[1] === 'glyph' && !glyphSelectors.has(cleanSel)) {
            report(line, cleanSel + ' 不允许使用专用单字字号 var(--font-size-glyph)');
            continue;
          }
        }

        // Layer B: Workbench / sidebar / titlebar / statusbar role ownership.
        const isRequired = required.has(key);
        const inLocked = isRequired || lockedScope(scope + cleanSel) || usesFontToken(val) && prop !== 'font-size';
        if (!inLocked) continue;

        if (d.parent.parent === source && !d.important) {
          if (prop === 'font-size' && controlSizes.get(fullKey) === val) continue;
          if (prop === 'font-weight' && controlWeights.get(fullKey) === val) continue;
          if (prop === 'line-height' && controlLines.get(fullKey) === val) continue;
        }

        if (file !== 'workbench.css' || d.parent.parent !== source || d.important || !missing.has(key)) {
          report(line, key + ' 不允许局部覆盖或重复定义');
        } else {
          missing.delete(key);
          if (val !== required.get(key)) report(line, key + ' 应为 ' + required.get(key));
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
  } else console.log('全局固定字号常量与文字层级检查通过。');
}
