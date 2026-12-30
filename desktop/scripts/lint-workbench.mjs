import { pathToFileURL } from 'node:url';
import { ts, uiSources } from './ui-sources.mjs';

const line = '1px solid var(--border)';
const stops = 'transparent var(--space-1), var(--border) var(--space-1) calc(100% - var(--space-1)), transparent 0';
const horizontal = 'linear-gradient(to right, ' + stops + ') 1 0';
const panes = ['workbench-start', 'canvas-panel', 'right-panel'];
const inset = 'max(var(--space-1), var(--space-4) + 100% - 100cqi)';
const adjusted = {
  '.panel-scroll .section:not(.section-collapsible)': { 'padding-inline-end': inset },
  '.panel-scroll .section-summary': { 'padding-inline-end': inset },
  '.panel-scroll .section-body': { 'padding-inline-end': inset },
};
const actionRow = {
  height: 'var(--action-bar-height)', 'align-items': 'center', 'border-top': line, 'border-image': horizontal, padding: '0 var(--space-4)',
};
const shared = {
  '.activity-rail button': { padding: '0', height: 'var(--control-h-lg)', width: 'var(--control-h-lg)', 'align-items': 'center' },
  '.activity-rail .activity-settings': { 'margin-top': 'auto' },
  '.button.workbench-action': {
    'min-height': 'var(--control-h-lg)', height: 'var(--control-h-lg)', margin: '0',
    'font-size': 'var(--font-size-section)', 'letter-spacing': '0.5px',
  },
  ...adjusted,
  '.panel-scroll': { overflow: 'auto' },
  '.workspace-tab-content > :is(.section, fieldset):not([hidden]) ~ .section': { 'border-top': line },
  '.workspace-tab-content > :is(.section, fieldset):not([hidden]) ~ fieldset > .section': { 'border-top': line },
  '.panel-scroll .section': { 'border-image': horizontal },
  '.panel .section': { padding: 'var(--space-4)', gap: 'var(--space-3)' },
  '.panel .section-collapsible': { padding: '0' },
  '.section-collapsible > .section-summary': { padding: '6px var(--space-4)' },
  '.section-collapsible > .section-body': { padding: 'var(--space-3) var(--space-4) var(--space-4)', gap: 'var(--space-3)' },
  '.task-fixed .section': { padding: 'var(--space-2) var(--space-4)', gap: 'var(--space-2)' },
  '.sidebar-heading': { 'border-bottom': line, 'border-image': horizontal, padding: '0 var(--space-4)' },
  '.canvas-toolbar': { 'border-bottom': line, 'border-image': horizontal },
  '.workspace-tabs': { 'border-bottom': line, 'border-image': horizontal },
  '.left-action': actionRow,
  '.task-fixed': { 'border-top': line, 'border-image': horizontal },
  '.right-action': actionRow,
};
const frame = new Set(['studio', 'native-titlebar', 'topbar', 'recovery-lock', 'editor-grid',
  'workbench-pane', 'workbench-sash', ...panes, ...Object.keys(shared).filter(s => !s.includes(' ')).map(s => s.slice(1)),
  'panel', 'selection-properties', 'selection-empty', 'activity-rail', 'activity-settings', 'left-panel', 'statusbar', 'workspace-tab-content']);

// Exactly one owner per shared edge. Independent panes use the same complete
// outline with a gap. A local shorthand or a single-corner override breaks it.
const required = {
  ...shared,
  ':root': {
    '--workbench-gap': '2px', '--radius-sm': '4px', '--radius-lg': '8px', '--action-bar-height': '48px', '--control-h-lg': '36px',
    '--space-1': '4px', '--space-2': '8px', '--space-3': '12px', '--space-4': '16px',
  },
  '.panel': { 'container-type': 'inline-size' },
  '.activity-rail': { padding: 'var(--space-2) 0 calc((var(--action-bar-height) - 1px - var(--control-h-lg)) / 2)' },
  '.recovery-lock': { border: '0' },
  '.editor-grid': { display: 'flex', gap: 'var(--workbench-gap)', padding: 'var(--workbench-gap)' },
  '.workbench-pane': { border: line, 'border-radius': 'var(--radius-lg)', overflow: 'hidden' },
  '.workbench-sash::after': { 'border-radius': 'var(--radius-sm)' },
  '.workbench-sash:focus-visible': { outline: '2px solid var(--accent-ring)', 'outline-offset': '1px' },
  '.left-panel': { 'border-inline-start': line },
};

function classes(node) {
  if (!node || !ts.isJsxElement(node)) return [];
  const attr = node.openingElement.attributes.properties.find(p => p.name?.text === 'className');
  return attr?.initializer?.text?.split(/\s+/) ?? [];
}

function checkMarkup(source, errors) {
  let found = false;
  function visit(node) {
    if (ts.isJsxElement(node)) {
      const names = classes(node);
      const elements = node.children.filter(ts.isJsxElement);
      const children = elements.map(classes);
      const first = elements[0]?.openingElement.tagName.getText(source);
      if ((names.includes('left-panel') && (first !== 'h2' || !children[0].includes('sidebar-heading'))) ||
          (names.includes('right-panel') && (first !== 'nav' || !children[0].includes('workspace-tabs'))) ||
          (names.includes('section-heading') && first !== 'span')) {
        errors.push('App.tsx  侧栏主标题与分组标题须复用对应结构，见 docs/contracts/前端UI一致性规范.md#文字层级与字体规范');
      }
      if (names.includes('editor-grid')) {
        found = true;
        const direct = node.children.filter(c => ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c));
        const tagOf = c => (ts.isJsxElement(c) ? c.openingElement : c).tagName.getText(source);
        const ok = direct.length === 5 &&
          classes(direct[0]).includes('workbench-start') && classes(direct[0]).includes('workbench-pane') &&
          tagOf(direct[1]) === 'WorkbenchSash' &&
          classes(direct[2]).includes('canvas-panel') && classes(direct[2]).includes('workbench-pane') &&
          tagOf(direct[3]) === 'WorkbenchSash' &&
          classes(direct[4]).includes('right-panel') && classes(direct[4]).includes('workbench-pane');
        if (!ok) {
          errors.push('App.tsx  左侧组合、画布、右侧面板须按顺序共用 workbench-pane 并以 WorkbenchSash 分隔');
        }
      }
      if (names.includes('workbench-start') &&
          (children.length !== 2 || !children[0].includes('activity-rail') || !children[1].includes('left-panel'))) {
        errors.push('App.tsx  活动栏与素材栏须在同一外框内');
      }
      if (names.some(n => frame.has(n) || n.startsWith('section-')) &&
          node.openingElement.attributes.properties.some(p => p.name?.text === 'style')) {
        errors.push('App.tsx  工作台容器使用共享样式，不能以内联样式覆盖');
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (!found) errors.push('App.tsx  缺少 editor-grid');
}

export function lintWorkbench(dir) {
  const errors = [], seen = new Set();
  let imports = 0, app;
  for (const { file, source, css } of uiSources(dir)) {
    if (file === 'App.tsx') app = source;
    if (!css) continue;
    source.walkAtRules('import', rule => {
      if (!rule.params.includes('workbench.css')) return;
      if (file === 'styles.css' && /^['"]\.\/workbench\.css['"]$/.test(rule.params) &&
          rule.parent === source && source.nodes.slice(0, source.index(rule)).every(n =>
            n.type === 'comment' || (n.type === 'atrule' && n.name === 'import'))) imports++;
      else errors.push(file + '  工作台样式须由 styles.css 统一引入');
    });
    source.walkRules(rule => {
      for (const selector of rule.selectors) {
        const target = selector.replace(/\[[^\]]*\]|:not\([^)]*\)/g, '').split(/[\s>+~]+/).at(-1);
        const names = [...target.matchAll(/\.([\w-]+)/g)].map(m => m[1]);
        const container = names.some(n => frame.has(n));
        const insidePanel = /\.(?:(?:left-|right-)?panel|panel-scroll|workspace-tab-content|task-fixed)\b/.test(selector);
        const section = names.some(n => ['section-body', 'section-summary', 'section-collapsible'].includes(n)) ||
          (insidePanel && names.includes('section'));
        const footer = names.some(n => ['left-action', 'right-action', 'activity-settings'].includes(n)) ||
          (/\.(?:activity-rail|left-action|right-action)\s/.test(selector) &&
            (/^button\b/.test(target) || names.includes('button') || names.includes('workbench-action')));
        const action = names.includes('workbench-action') || /\[data-action\b/.test(selector);
        const gutter = names.some(n => ['panel-scroll', 'workspace-tab-content', 'sidebar-heading', 'activity-rail',
          'left-action', 'right-action', 'left-panel', 'right-panel', 'panel'].includes(n));
        for (const d of rule.nodes) {
          if (d.type !== 'decl') continue;
          const prop = d.prop.startsWith('--') ? d.prop : d.prop.toLowerCase();
          const token = Object.hasOwn(required[':root'], prop);
          const edge = /^(?:border(?:-|$)|box-shadow$|outline(?:-|$)|clip-path$)/.test(prop);
          const overlay = file === 'workbench.css' && selector === '.editor-grid > .canvas-panel' &&
            rule.parent.name === 'media' && rule.parent.params === '(max-width: 850px)' &&
            prop === 'margin-left' && d.value === 'calc(46px + var(--workbench-gap))' && !d.important;
          const overlap = prop.startsWith('margin') && !overlay &&
            (names.some(n => panes.includes(n) || n === 'workbench-pane') || /(?:^|\s)-/.test(d.value));
          const spacing = (footer && /^(?:padding|margin|(?:min-|max-)?height|width|align-items|transform|translate)/.test(prop)) ||
            ((gutter || section) && /^(?:padding|scrollbar-gutter|container(?:-type)?$)/.test(prop)) ||
            (section && /^(?:row-|column-)?gap$/.test(prop)) ||
            (names.includes('panel-scroll') && prop.startsWith('overflow'));
          const layout = names.includes('editor-grid') && /^(?:display|(?:row-|column-)?gap|padding.*)$/.test(prop);
          const clip = names.includes('workbench-pane') && prop.startsWith('overflow');
          // Tab roots can also be sections. A generic border would draw a
          // stray line even when the remaining tabs are hidden.
          const divider = names.includes('section') && edge && !/\.(?:modal|inkfont-dialog|ink-empty)\b/.test(selector);
          if (!action && !divider && !token && !spacing && !layout && !clip && !(container && (edge || overlap))) continue;
          const key = selector + ' ' + prop;
          const owner = token || Object.hasOwn(shared, selector) ? 'styles.css' : 'workbench.css';
          const scope = Object.hasOwn(adjusted, selector)
            ? rule.parent.name === 'supports' && rule.parent.params === '(width: 1cqi)' && rule.parent.parent === source
            : rule.parent === source;
          if (file !== owner || !scope ||
              required[selector]?.[prop] !== d.value.trim() || d.important || seen.has(key)) {
            errors.push(file + ':' + d.source.start.line + '  禁止覆盖工作台边框、圆角或间距 ' + key);
          } else seen.add(key);
        }
      }
    });
  }
  if (app) checkMarkup(app, errors);
  else errors.push('缺少 App.tsx');
  if (imports !== 1) errors.push('styles.css 须在顶部引入一次 workbench.css');
  for (const [selector, rules] of Object.entries(required)) {
    for (const [prop, value] of Object.entries(rules)) {
      if (!seen.has(selector + ' ' + prop)) errors.push(selector + '  缺少 ' + prop + ' ' + value);
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = lintWorkbench();
  if (errors.length) {
    console.error(errors.join('\n'), '\n详见 docs/contracts/前端UI一致性规范.md#控件选用表');
    process.exitCode = 1;
  } else console.log('工作台双侧圆角、间距与分隔线检查通过。');
}
