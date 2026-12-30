// Radius scale adapted from unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.
// https://heydamir.design/unslop
import { pathToFileURL } from 'node:url';
import { buttons, controls } from './control-catalog.mjs';
import { property, ts, uiSources } from './ui-sources.mjs';

const corner = /^(?:-webkit-)?border-(?:(?:(?:top|bottom)-(?:left|right)|(?:start|end)-(?:start|end))-)?radius$/;
const guide = 'docs/contracts/前端UI一致性规范.md#控件选用表';
const small = [4, 6], row = [8, 10], card = [12, 16], panel = [14, 20];
const scale = [small, row, card, panel];
const square = [0, 0], control = [4, 4];
// One rule for native controls, composite fields and non-native buttons.
// Only shared, unconditional rules may supply these defaults.
const baseControls = [
  'button', 'input:not([type="checkbox"]):not([type="range"])', 'select', 'textarea',
  '.number-input', '.inline-number', '.path-input', '.edit-numeric', '.segmented',
  '.ink-page-card', '.ink-page-check', '.workspace-menu > summary', '.recent-projects > summary',
];
// Window commands reach the window edge. Tab underlines join a straight rail.
const flatControls = new Set([
  '.native-titlebar .window-controls .icon-button', '.workspace-tabs button', '.ink-mode-tabs button',
]);
const circular = new Set(['.switch i', '.dual-slider-thumb::-webkit-slider-thumb', '.dual-slider-thumb::-moz-range-thumb']);
const formTag = /^(?:button|input|select|textarea|summary|DraftNumberInput|Toggle|WorkbenchAction)$/;
// A class-only selector such as .ink-stroke-chip can override the shared
// button rule. Use the same control inventory as lint:controls.
const controlClasses = new Set([
  ...Object.values(buttons).flat(),
  ...Object.entries(controls).filter(([name]) => formTag.test(name)).flatMap(([, names]) => names),
  'ink-page-check', 'ink-page-card', 'edit-numeric', 'inline-number', 'segmented',
].flatMap(name => name.split(/\s+/)).filter(Boolean));
const cardGroups = new Map([
  ['.ink-character-grid', 8], ['.ink-page-thumbnails', 8],
  ['.ink-variant-list', 12], ['.settings-panels', 12],
  ['.ink-character-body', 16], ['.variant-grid', 16],
]);
const gapProperty = /^(?:grid-)?(?:(row|column)-)?gap$/i;
const cardGroup = selector => selector.split(/[\s>+~]+/).at(-1).match(/\.[\w-]+/g)?.find(name => cardGroups.has(name));
// These surfaces share an edge with their neighbours. A floating panel
// still uses the panel scale, and controls inside a dock keep their own role.
const docked = new Set([
  'activity-rail', 'editor-grid', 'panel', 'left-panel', 'right-panel', 'canvas-panel',
  'sidebar-heading', 'workspace-tabs', 'canvas-toolbar', 'canvas-bottom', 'statusbar',
  'left-action', 'right-action', 'task-fixed', 'selection-inspector', 'position-card',
  'sub-fold', 'registration-coordinate-details', 'ink-packages', 'ink-side-panel',
  'ink-strokes', 'ink-properties', 'ink-canvas-panel', 'font-rules-list',
  'font-rules-settings', 'font-rules-preview',
]);

function role(selector) {
  // A button inside a panel keeps the control radius, even if its class is
  // named "card". A marker drawn by a pseudo-element has its own geometry.
  if (/::?before$|::?after$/.test(selector)) return small;
  if (circular.has(selector)) return;
  const plain = selector
    .replace(/\[role\s*=\s*["']?(?:button|menuitem|option|textbox|combobox)["']?\]/gi, '.button')
    .replace(/:(?:is|where)\(([^()]*)\)/g, (_, list) => '.' + list.replace(/\s*,\s*/g, '.'))
    .replace(/:(?:not|has)\([^)]*\)|\[.*?\]|::?[\w-]+(?:\([^)]*\))?/g, '');
  if (flatControls.has(plain)) return square;
  if (/^\.switch(?:\.on)?$/.test(plain)) return [10, 10];
  const names = plain.split(/[\s>+~]+/).at(-1).split(/[.#]/);
  const has = re => names.some(name => re.test(name));
  if (has(formTag) || names.some(name => controlClasses.has(name)) ||
      has(/(?:^|-)(?:button|btn|input|select|textarea|picker|nav-item|menu-item|menuitem)(?:-(?:sm|small))?$/)) return control;
  if (names.includes('workbench-pane')) return [8, 8];
  if (names.some(name => docked.has(name))) return square;
  if (selector === '.workspace-menu > div' ||
      has(/(?:^|-)(?:panel|window|modal|dialog|popover|context-menu|ink-characters|ink-variants|ink-preview)$/)) return panel;
  if (has(/(?:^|-)(?:card|ink-variant)$/)) return card;
  if (has(/(?:^|-)(?:keycap|kbd|badge|tag|pill)$/)) return small;
  if (has(/(?:^|-)row$/)) return row;
}

const px = value => value === '0' ? 0 : /^(?:\d*\.)?\d+px$/i.test(value) ? Number(value.slice(0, -2)) : NaN;
function resolve(value, vars) {
  // Resolve aliases, including fallback lengths. Cycles stay invalid.
  for (let i = 0; i <= vars.size && value.includes('var('); i++) {
    const next = value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+))?\)/g,
      (raw, name, fallback) => vars.get(name) ?? fallback ?? raw);
    if (next === value || next.length > 1024) break;
    value = next;
  }
  return value.trim();
}

function check(selector, value, props, styles, range) {
  if (range === control) return value.split(/[\s/]+/).every(v => px(v) === 4) ? undefined : '4px（var(--radius-sm)）';
  if (range === square) return value.split(/[\s/]+/).every(v => px(v) === 0) ? undefined : '0px（停靠区域）';
  // Selection marks touch the left edge. Round only the two exposed corners.
  if (/\.(?:rail-button|font-rule-nav-item)\b.*::?before$/.test(selector)) {
    const [tl, tr, br, bl, extra] = value.split(/[\s/]+/).map(px);
    return tl === 0 && bl === 0 && tr === 4 && br === tr &&
      extra === undefined ? undefined : '0 4px 4px 0（左侧贴边标记）';
  }
  // A circle requires equal, explicit dimensions. No pills for controls.
  if (!range && value === '50%' && px(props.get('width')) > 0 &&
      props.get('width') === props.get('height')) return;
  if (circular.has(selector)) return '50%（等宽高圆形滑钮）';
  const parent = selector.match(/^(.+?)\s*>\s*[^>]+$/)?.[1];
  const outer = styles.get(parent);
  const radius = px(outer?.get('border-radius')), padding = px(outer?.get('padding'));
  const nested = radius > 0 ? Math.max(4, radius - padding) : NaN;
  const ranges = Number.isFinite(nested) ? [[nested, nested]] : range ? [range] : scale;
  if (value.split(/[\s/]+/).every(v => ranges.some(([lo, hi]) => px(v) >= lo && px(v) <= hi))) return;
  return ranges.map(([lo, hi]) => (lo === hi ? lo : lo + '–' + hi) + 'px').join(' / ');
}

function inlineStyles(source, emit, reportGap, reportToken) {
  function values(node) {
    if (!node) return ['?'];
    if (ts.isJsxExpression(node) || ts.isParenthesizedExpression(node)) return values(node.expression);
    if (ts.isConditionalExpression(node)) return [...values(node.whenTrue), ...values(node.whenFalse)];
    if (ts.isNumericLiteral(node)) return [node.text + 'px'];
    if (ts.isStringLiteralLike(node)) return [node.text];
    return ['?'];
  }
  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const attr = ts.isJsxExpression(node.parent) ? node.parent.parent : undefined;
      const attrs = attr && ts.isJsxAttribute(attr) && attr.name.text === 'style' ? attr.parent : undefined;
      const className = attrs?.properties.find(p => p.name?.text === 'className')?.initializer;
      const roleName = attrs?.properties.find(p => p.name?.text === 'role')?.initializer?.text;
      const tag = roleName === 'button' ? 'button' : attrs?.parent.tagName.getText() ?? 'style';
      for (const entry of node.properties) {
        const name = property(entry.name?.text ?? entry.name?.expression?.text ?? '');
        if (name === '--radius-sm') reportToken(source.getLineAndCharacterOfPosition(entry.getStart()).line + 1);
        if (!corner.test(name) && !gapProperty.test(name)) continue;
        const line = source.getLineAndCharacterOfPosition(entry.getStart()).line + 1;
        for (const cls of values(className)) {
          const selector = cls === '?' ? tag : tag + '.' + cls.trim().replace(/\s+/g, '.');
          if (gapProperty.test(name)) {
            if (cardGroup(selector)) reportGap(selector, line);
            continue;
          }
          for (const value of values(entry.initializer)) emit(selector, value, line);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

export function lintRadii(dir) {
  const styles = new Map(), entries = [], groups = new Map(), overrides = new Map(), errors = [];
  const defaults = new Map();
  for (const { file, source, css } of uiSources(dir)) {
    const reportToken = line => errors.push(file + ':' + line + '  --radius-sm 只能在 :root 定义为 4px');
    if (!css) {
      inlineStyles(source, (selector, value, line) => entries.push({ file, selector, value, line }),
        (selector, line) => errors.push(file + ':' + line + '  ' + selector + '  卡片间距由共享样式设置'), reportToken);
      continue;
    }
    // A nested declaration or a reset can erase the shared rule without
    // exposing a standalone control selector to the checker.
    source.walkDecls(d => {
      const prop = d.prop.toLowerCase();
      if ((prop === 'all' && d.parent.selectors?.some(s => role(s) === control)) ||
          ((corner.test(prop) || d.prop === '--radius-sm') &&
            (d.parent.type !== 'rule' || d.parent.parent?.type === 'rule'))) {
        errors.push(file + ':' + d.source.start.line + '  将圆角写在独立选择器中，禁止使用 all 重置控件');
      }
    });
    source.walkRules(rule => {
      for (const selector of rule.selectors) {
        const props = styles.get(selector) ?? new Map();
        const group = cardGroup(selector);
        if (group) {
          if (!groups.has(group)) groups.set(group, []);
          groups.get(group).push({ file, selector, rule });
        }
        styles.set(selector, props);
        for (const decl of rule.nodes) {
          if (decl.type !== 'decl') continue;
          // Card spacing tokens must be stable. A scoped override could otherwise
          // replace the default silently in the flattened property map.
          if (decl.prop.startsWith('--') && (rule.parent.type !== 'root' ||
              (selector !== ':root' && selector !== group) || props.has(decl.prop))) overrides.set(decl.prop, '?');
          if (decl.prop === '--radius-sm' && (rule.selector !== ':root' || rule.parent !== source ||
              decl.value.trim() !== '4px' || decl.important || props.has(decl.prop))) reportToken(decl.source.start.line);
          if (decl.prop === 'border-radius' && rule.parent === source) defaults.set(selector, decl.value.trim());
          props.set(decl.prop, decl.value);
          if (corner.test(decl.prop.toLowerCase())) {
            entries.push({ file, selector, value: decl.value, line: decl.source.start.line });
          }
        }
      }
    });
  }
  const application = styles.has('.editor-grid');
  if (application) {
    for (const selector of baseControls) {
      if (defaults.get(selector) !== 'var(--radius-sm)') errors.push(selector + '  缺少共享 4px 圆角 var(--radius-sm)');
    }
    for (const selector of flatControls) {
      if (defaults.get(selector) !== '0') errors.push(selector + '  贴边控件需要直角');
    }
    if (defaults.get('.switch') !== '10px') errors.push('.switch  开关轨道需要 10px 圆角');
    for (const selector of circular) {
      if (defaults.get(selector) !== '50%') errors.push(selector + '  需要保留圆形滑钮');
    }
  }
  const globals = styles.get(':root') ?? new Map();
  for (const props of styles.values()) {
    const vars = new Map([...globals, ...props]);
    for (const key of ['border-radius', 'padding', 'width', 'height']) {
      if (props.has(key)) props.set(key, resolve(props.get(key), vars));
    }
  }
  for (const [group, rules] of groups) {
    const vars = new Map([...globals, ...(styles.get(group) ?? []), ...overrides]);
    const responsive = group === '.ink-character-body';
    const base = new Set(['row', 'column']), narrow = new Set(responsive ? base : []);
    for (const { file, selector, rule } of rules) {
      const root = rule.parent.type === 'root';
      const media = rule.parent.name === 'media' && rule.parent.parent.type === 'root' &&
        rule.parent.params.match(/^\(max-width:\s*(\d+)px\)$/);
      const width = media ? Number(media[1]) : Infinity;
      const expected = responsive && width <= 1100 ? 12 : cardGroups.get(group);
      for (const decl of rule.nodes) {
        const match = decl.type === 'decl' && decl.prop.match(gapProperty);
        if (!match) continue;
        const values = resolve(decl.value, vars).split(/\s+/);
        const axis = match[1]?.toLowerCase();
        // Neither a breakpoint nor a single longhand can supply a missing default.
        const missing = root ? base : width === 1100 ? narrow : null;
        if (selector === group && missing) {
          if (axis) missing.delete(axis);
          else missing.clear();
        }
        if (responsive && width > 1100 && (!root || selector !== group || narrow.size < 2)) {
          errors.push(file + ':' + decl.source.start.line + '  ' + group + '  默认间距不得覆盖窄屏间距');
        } else if (decl.important || values.length > (axis ? 1 : 2) || values.some(v => px(v) !== expected)) {
          errors.push(file + ':' + decl.source.start.line + '  ' + selector + '  ' + decl.prop + ' 应为 ' + expected + 'px');
        }
      }
    }
    if (base.size) errors.push(group + '  缺少默认双轴卡片间距 ' + cardGroups.get(group) + 'px');
    if (narrow.size) errors.push(group + '  缺少 1100px 断点的双轴卡片间距 12px');
  }
  for (const { file, selector, value, line } of entries) {
    const props = styles.get(selector) ?? new Map();
    const resolved = resolve(value, new Map([...globals, ...props]));
    const range = role(selector);
    const expected = range === control && application && value.trim() !== 'var(--radius-sm)'
      ? 'var(--radius-sm)（4px）'
      : check(selector, resolved, props, styles, range);
    if (expected) errors.push(file + ':' + line + '  ' + selector + '  圆角 ' + resolved + '，应为 ' + expected);
  }
  return errors.map(error => error + '  请参阅 ' + guide);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = lintRadii();
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('UI 圆角和卡片间距检查通过。');
  }
}
