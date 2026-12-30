import { pathToFileURL } from 'node:url';
import { ts, uiSources } from './ui-sources.mjs';
import { buttons, buttonGroups, components, controls, checkboxes, surfaces, styleScopes } from './control-catalog.mjs';

const guide = 'docs/contracts/前端UI一致性规范.md#控件选用表';
const reuse = '按用途复用 WorkbenchAction、.button、Toggle 或 DraftNumberInput';
const words = text => text?.trim().split(/\s+/).filter(Boolean) ?? [];
const key = text => words(text).sort().join(' ');
const owners = new Map(Object.entries(components).flatMap(([owner, names]) => words(names).map(name => [name, owner])));
const controlWord = /(?:^|[-_])(?:button|btn|toggle|switch|select|input|checkbox|radio|slider|dropdown|combobox|chip|picker|tabs?|stepper|textarea|trigger|control|link|action|field|badge|pill|menu|progress|switcher|range|check|segmented|knob|cta|accordion|popover|tooltip|dialog|counter|spinner)(?:$|[-_])/i;
const classNames = new Set([buttons, controls, buttonGroups, surfaces, styleScopes]
  .flatMap(group => Object.values(group).flatMap(names => [names].flat().join(' ').split(/[ .]/))));
const native = /^(button|input|select|option|textarea|label|fieldset|form|details|summary|dialog|progress)$/;
const activation = /^(?:on(?:Click|AuxClick|DoubleClick|ContextMenu|Key|Mouse(?:Down|Up)|Pointer(?:Down|Up)|Touch|Change|Input|Submit)|tabIndex|contentEditable|aria-(?:checked|pressed|selected|expanded))/;
const passiveRoles = new Set(['', 'group', 'img', 'dialog', 'alert', 'status', 'tooltip']);
const buttonRoles = { menuitem: 'context-menu', tab: 'ink-mode-tabs', option: 'ink-import-queue' };
const containerRoles = { menu: 'context-menu', tablist: 'ink-mode-tabs', listbox: 'ink-import-queue', progressbar: 'ink-track' };
const looksLikeControl = name => controlWord.test(name.replace(/([a-z])([A-Z])/g, '$1-$2'));

function checkCss(source, report) {
  source.walkRules(rule => {
    const pointer = rule.nodes.some(n => n.prop === 'cursor' && n.value === 'pointer');
    for (const selector of rule.selectors) {
      const names = [...selector.matchAll(/\.([\w-]+)/g)].map(m => m[1]);
      const targetsControl = pointer || names.some(looksLikeControl) ||
        /(?:^|[\s>+~(])(?:button|input|select|textarea|option|summary|details|progress|dialog)(?![\w-])/.test(selector);
      const unknown = names.filter(c => !classNames.has(c));
      if ((targetsControl && unknown.length) || /\[role\s*=|\[type\s*=\s*['"]?(?:radio|color|file|date)\b/i.test(selector)) {
        report(rule.source.start.line, '未登记的控件样式 ' + selector, '复用共享类及其已有变体，不在局部重定义控件');
      }
    }
  });
}

// 逐个检查条件表达式及模板串的所有分支。无法静态确认的控件样式不默认通过。
function values(node, depth = 0) {
  if (!node || depth > 12) return ['?'];
  const next = expr => values(expr, depth + 1);
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isJsxExpression(node) || ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return next(node.expression);
  if (ts.isConditionalExpression(node)) return [...next(node.whenTrue), ...next(node.whenFalse)];
  if (ts.isTemplateExpression(node)) {
    let variants = [node.head.text];
    for (const span of node.templateSpans) {
      const choices = next(span.expression);
      if (variants.length * choices.length > 64) return ['?'];
      variants = variants.flatMap(prefix => choices.map(c => prefix + c + span.literal.text));
    }
    return variants;
  }
  if (ts.isIdentifier(node)) {
    if (node.text === 'undefined') return [''];
    const block = ts.findAncestor(node, ts.isBlock);
    for (const stmt of block?.statements ?? []) {
      if (stmt.pos >= node.pos) break;
      if (!ts.isVariableStatement(stmt) || !(stmt.declarationList.flags & ts.NodeFlags.Const)) continue;
      const declaration = stmt.declarationList.declarations.find(d => d.name.text === node.text);
      if (declaration) return next(declaration.initializer);
    }
  }
  return ['?'];
}

const attr = (node, name) => node.attributes.properties.find(p => p.name?.text === name)?.initializer;
const variants = (node, name) => attr(node, name) ? values(attr(node, name)) : [''];
const matches = (classes, allowed) => classes.every(c => allowed.some(a => key(c) === key(a)));

function checkSource(file, source, report) {
  const owner = file.replace(/\.tsx$/, '');
  const icons = new Set();
  const remaining = { ...checkboxes[owner] };
  const line = node => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  function checkTag(node, parents) {
    const tag = node.tagName.getText(source);
    const attrs = node.attributes.properties;
    const has = name => attrs.some(p => p.name?.text === name);
    const classes = variants(node, 'className');
    const names = classes.flatMap(words);
    const inGroup = name => parents.includes(name);
    const type = variants(node, 'type').join('|').toLowerCase();
    const fail = (problem, fix = reuse) => report(line(node), problem, fix);
    const surface = words(surfaces[owner]).some(s => s === tag || classes.every(c => words(c).some(n => s === tag + '.' + n)));
    const interactive = attrs.some(p => activation.test(p.name?.text));
    const icon = icons.has(tag) || (tag === 'Icon' && owner === 'InkGlyphEditor');
    const spread = attrs.filter(ts.isJsxSpreadAttribute).map(p => p.expression.getText(source)).join(',');
    const draft = tag === 'input' && owner === 'DraftNumberInput' && !type && spread === 'props';
    const slider = tag === 'input' && type === 'range' && owner === 'FontRulesPanel' && inGroup('dual-slider');
    if (spread && !draft && !(owner === 'App' && names.includes('paper-scroll') && spread === 'pan.bind') &&
        !(owner === 'InkFontManager' && tag === 'VariantPage' && spread === 'actions')) {
      fail('展开属性可能覆盖 <' + tag + '> 的类型、交互或样式', '显式传递所需属性');
    }
    if (has('style') && (native.test(tag) || owners.has(tag)) && !(slider && /^\{\{\s*zIndex:[^,{}]+\}\}$/.test(attr(node, 'style')?.getText()))) {
      fail('控件 <' + tag + '> 使用内联样式', '移除 style 并使用共享样式');
    }
    for (const role of variants(node, 'role')) {
      if (passiveRoles.has(role)) continue;
      if (role === 'button' && surface && (tag === 'g' || names.includes('ink-page-card')) &&
          has('tabIndex') && has('onKeyDown')) continue;
      if (role === 'separator' && owner === 'WorkbenchSash' && surface && tag === 'div' &&
          names.includes('workbench-sash') && has('aria-orientation') && has('tabIndex') && has('onKeyDown')) continue;
      if (tag === 'button' && inGroup(buttonRoles[role])) continue;
      if (tag === 'div' && names.includes(containerRoles[role])) continue;
      fail('未登记的交互角色 role=' + role);
    }
    if (tag === 'button') {
      const group = words(buttonGroups[owner]).some(inGroup);
      const allowed = [...buttons.shared, ...(buttons[owner] ?? [])];
      if (group) allowed.push('', 'active');
      if (!matches(classes, allowed)) fail('按钮类组合未登记或缺少共享样式 ' + classes.join(' / '));
      if (names.includes('toggle-row') && !has('aria-pressed')) fail('开关缺少 aria-pressed', '保留 Toggle 的键盘与按下状态');
      return;
    }
    if (tag === 'input') {
      if (draft) return;
      if (type === 'checkbox') {
        const group = Object.keys(remaining).find(inGroup);
        if (!group || remaining[group]-- <= 0 || has('className') || !has('checked')) {
          fail('新增裸 checkbox 或超出现有多选用途', '设置开关请使用 Toggle');
        }
        return;
      }
      if (type === 'number') return fail('裸 input type="number"', '使用 DraftNumberInput 保留输入草稿');
      if (type === 'range') {
        const threshold = owner === 'App' && inGroup('threshold-row') && !has('className');
        if (!threshold && !(slider && matches(classes, ['dual-slider-thumb', 'dual-slider-thumb dual-slider-high', 'dual-slider-thumb dual-slider-low']))) {
          fail('未登记的原生滑块', '复用现有 SingleRangeSlider 或 DualRangeSlider');
        }
        return;
      }
      if (type && type !== 'text') return fail('未登记的 input 类型 ' + type);
      if (!has('className') && inGroup('path-input') && ['App', 'InkFontImport'].includes(owner)) return;
    }
    if (interactive && !surface && !['input', 'textarea', 'select', 'summary', 'form'].includes(tag) &&
        (!owners.has(tag) || icon)) {
      fail('非控件 <' + tag + '> 承担交互', '使用原生 button 配合 .button 或 .icon-button');
    }
    if (Object.hasOwn(controls, tag)) {
      if (tag === 'DraftNumberInput' && type && type !== 'number') fail('数值输入类型被改写', '使用 type="number"');
      if (!matches(classes, controls[tag])) fail('<' + tag + '> 样式未登记 ' + classes.join(' / '),
        ['input', 'textarea', 'select', 'DraftNumberInput'].includes(tag) ? '使用 .text-input 或已有表单布局' : reuse);
      return;
    }
    if (owners.has(tag) && !icon) {
      if (has('className')) fail('禁止覆盖共享组件 <' + tag + '> 的样式');
      return;
    }
    if (/^[A-Z]|[-.]/.test(tag) && !icon && !['DocumentEditLock.Provider', 'React.StrictMode'].includes(tag)) {
      return fail('未登记的自定义组件 <' + tag + '>');
    }
    if (/^(a|area|audio|video|iframe|embed|object|meter|datalist)$/.test(tag)) fail('未登记的原生控件 <' + tag + '>');
    for (const name of new Set(names)) {
      if ((looksLikeControl(name) && !classNames.has(name)) ||
          ['button', 'icon-button', 'text-button', 'text-input', 'toggle-row', 'workbench-action'].includes(name) ||
          (name === 'switch' && owner !== 'Toggle')) fail('在 <' + tag + '> 上使用未登记的控件类 .' + name);
    }
  }

  function visit(node, parents) {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = ts.isJsxElement(node) ? node.openingElement : node;
      checkTag(tag, parents);
      const classes = variants(tag, 'className').map(words);
      parents = [...parents, ...classes[0].filter(c => classes.every(group => group.includes(c)))];
    }
    if (ts.isImportDeclaration(node)) {
      const path = node.moduleSpecifier.text;
      const bindings = node.importClause?.namedBindings;
      const imported = bindings && ts.isNamedImports(bindings)
        ? bindings.elements.filter(e => !e.isTypeOnly).map(e => e.name) : [bindings?.name];
      const names = [node.importClause?.name, ...imported].filter(Boolean);
      if (path === 'lucide-react') names.forEach(n => icons.add(n.text));
      else if (path.startsWith('.')) {
        for (const n of names) if (owners.has(n.text) && path !== './' + owners.get(n.text)) {
          report(line(n), '共享组件 ' + n.text + ' 来自未登记的模块', '从 ./' + owners.get(n.text) + ' 引入');
        }
      } else if (!node.importClause?.isTypeOnly && !['react', 'react-dom', 'react-dom/client', '@tauri-apps/api/core'].includes(path) &&
          (names.some(n => /^[A-Z]/.test(n.text)) || path.endsWith('.css'))) {
        report(line(node), '未登记的第三方 UI 模块 ' + path, reuse);
      }
    }
    if ((ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && node.name && ts.isIdentifier(node.name)) {
      const name = node.name.text;
      if ((owners.has(name) && owners.get(name) !== owner) ||
          (/^[A-Z].*(?:Button|Toggle|Switch|Slider|Input|Picker|Dropdown|Select|Checkbox|Control)$/.test(name) && !owners.has(name))) {
        report(line(node), '自定义控件 ' + name + ' 未登记', reuse);
      }
    }
    if (ts.isCallExpression(node) && /^(?:React\.)?createElement$/.test(node.expression.getText(source))) {
      report(line(node), '动态创建控件会绕过 JSX 检查', '使用 JSX 和已登记组件');
    }
    ts.forEachChild(node, child => visit(child, parents));
  }
  visit(source, []);
}

export function lintControls(dir) {
  const errors = [];
  for (const { file, source, css } of uiSources(dir)) {
    const report = (line, problem, fix) => errors.push(file + ':' + line + '  ' + problem + '。建议' + fix + '。' + guide);
    if (css) checkCss(source, report);
    else checkSource(file, source, report);
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = lintControls();
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else console.log('控件种类、交互角色和样式检查通过。');
}
