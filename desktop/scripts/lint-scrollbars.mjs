import { pathToFileURL } from 'node:url';
import { property, ts, uiSources } from './ui-sources.mjs';

const shared = 'scrollbars.css';
const local = /::-webkit-scrollbar\b|\bscrollbar-(?:width|color)\s*:/i;
const prop = /^scrollbar-(?:width|color)$/i;
const reference = /\bscrollbars\.css\b/i;

function checkInline(source, report) {
  function visit(node) {
    const key = node.name?.text ?? '';
    const text = ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) ? node.text : '';
    if (((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) ||
          ts.isJsxAttribute(node) || ts.isPropertyAccessExpression(node)) && prop.test(property(key))) ||
        (text && (local.test(text) || prop.test(property(text)) || reference.test(text)))) {
      report(source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

// Compare visible sRGB colors, including alpha. Different spelling is not a new state.
function color(value = '', vars) {
  for (let i = 0; i < vars.size && value.startsWith('var('); i++) {
    value = vars.get(value.slice(4, -1).trim()) ?? '';
  }
  if (/^#[\da-f]{3,4}$/i.test(value)) value = value.replace(/[\da-f]/gi, c => c + c);
  if (/^#[\da-f]{6}([\da-f]{2})?$/i.test(value)) {
    const hex = value.length === 7 ? value + 'ff' : value;
    return hex.endsWith('00') ? undefined : hex.toLowerCase();
  }
  const rgb = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([.\d]+))?\s*\)$/i);
  if (!rgb) return;
  const channels = [...rgb.slice(1, 4).map(Number), Math.round(Number(rgb[4] ?? 1) * 255)];
  if (channels[3] && channels.every(n => n <= 255)) {
    return '#' + channels.map(n => n.toString(16).padStart(2, '0')).join('');
  }
}

export function lintScrollbars(dir) {
  const errors = [], rules = new Map(), vars = new Map();
  let imports = 0;
  for (const { file, source, css } of uiSources(dir)) {
    const report = line => errors.push(file + ':' + line + '  滚动条样式只允许在 scrollbars.css 中全局定义');
    if (!css) {
      checkInline(source, report);
      continue;
    }
    source.walkAtRules('import', rule => {
      if (!reference.test(rule.params)) return;
      if (file === 'styles.css' && rule === source.nodes.find(node => node.type !== 'comment') &&
          /^(['"])\.\/scrollbars\.css\1$/.test(rule.params)) imports++;
      else report(rule.source.start.line);
    });
    const global = node => node === source ||
      (node.parent === source && node.name === 'media' && /^\(forced-colors:\s*none\)$/.test(node.params));
    const fallback = rule => file === shared && rule.selector === '*' && rule.parent.name === 'supports' &&
      rule.parent.params === 'not selector(::-webkit-scrollbar)' && global(rule.parent.parent);
    source.walkDecls(decl => {
      if (decl.parent.selector === ':root' && decl.prop.startsWith('--')) vars.set(decl.prop, decl.value.trim());
      // Only the global non-WebKit fallback can set standard scrollbar properties.
      if (prop.test(decl.prop) !== fallback(decl.parent)) report(decl.source.start.line);
    });
    source.walkRules(rule => {
      if (file !== shared) {
        if (local.test(rule.selector)) report(rule.source.start.line);
        return;
      }
      if (fallback(rule)) return;
      for (const selector of rule.selectors) {
        const match = selector.match(/^\*?::-webkit-scrollbar(-thumb(?::enabled|:hover|:active)?|-track|-corner|-button)?$/);
        const part = match?.[1] ?? '';
        if (!match || rules.has(part) || !global(rule.parent)) {
          errors.push(file + ':' + rule.source.start.line + '  滚动条选择器必须全局且唯一 ' + selector);
          continue;
        }
        const props = new Map();
        rule.walkDecls(decl => {
          const key = decl.prop.toLowerCase();
          // A background shorthand in a state would reset the inherited padding-box clip.
          if ((part.startsWith('-thumb:') && key !== 'background-color') || decl.important) {
            errors.push(file + ':' + decl.source.start.line + '  滑块状态只改 background-color，禁止 !important');
          }
          props.set(key, decl.value);
        });
        rules.set(part, props);
      }
    });
  }
  if (imports !== 1) errors.push("styles.css 顶部须引入 @import './scrollbars.css'");
  const bar = rules.get(''), thumb = rules.get('-thumb');
  if (bar?.get('width') !== '10px' || bar?.get('height') !== '10px') {
    errors.push('scrollbars.css  横纵滚动条尺寸均须为 10px');
  }
  if (!/^2px\s+solid\s+transparent$/.test(thumb?.get('border')) || thumb?.get('background-clip') !== 'padding-box') {
    errors.push('scrollbars.css  滑块须有 2px 透明边框并按 padding-box 裁剪背景');
  }
  const states = [rules.has('-thumb:enabled') ? '-thumb:enabled' : '-thumb', '-thumb:hover', '-thumb:active'];
  const colors = states.map(state => {
    const props = rules.get(state);
    return color(props?.get('background-color') ?? props?.get('background'), vars);
  });
  if (colors.includes(undefined) || new Set(colors).size !== 3) {
    errors.push('scrollbars.css  滑块常态、悬停、按下须分别使用不同的可见颜色');
  } else if ([...rules.keys()].filter(key => states.includes(key)).join() !== states.join()) {
    errors.push('scrollbars.css  滑块须按常态、悬停、按下的顺序声明，防止相同优先级的状态互相覆盖');
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = lintScrollbars();
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else console.log('UI 滚动条共用全局样式。');
}
