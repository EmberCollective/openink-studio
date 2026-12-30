// Freeze the combinations in PR #11 independently of branch history or checkout depth.
// One entry per CSS rule / style object / JSX element. Preserve paint roles and
// alpha, but ignore selectors, declaration order and unrelated layout changes.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { postcss, property, ts, uiSources } from './ui-sources.mjs';

const baseline = new URL('./color-combinations.txt', import.meta.url);

const paint = /^(?:[\w-]*color|background(?:-image)?|border(?:-(?:block|inline|top|right|bottom|left|start|end))*|outline|(?:box|text)-shadow|fill|stroke|(?:fill-|stroke-|stop-)?opacity|filter|text-decoration|column-rule)$/;
const literal = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color(?:-mix)?|light-dark|device-cmyk)\(/i;
function normalize(prop, raw) {
  let value = raw.trim().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ',').replace(/\( | \)/g, m => m.trim())
    .replace(/#([\da-f]{3,4})\b/gi, (_, hex) => '#' + hex.replace(/./g, '$&$&'))
    .replace(/#[\da-f]{6,8}\b/gi, match => match.toLowerCase())
    .replace(/^white$/i, '#ffffff').replace(/^black$/i, '#000000');
  if (prop.startsWith('border') || prop === 'outline' || prop.endsWith('-shadow')) {
    // Width, style and shadow offsets don't change the paint.
    value = value.replace(/(^|\),)(?:(?:-?[.\d]+(?:px|rem|em)?|solid|dashed|dotted|double|inset)(?: |$))+/g, '$1');
  }
  if (prop === 'text-decoration' && /^(underline|line-through|overline)$/.test(value)) return;
  if (value === '' || /^(none|inherit|initial|unset|revert)$/.test(value)) return;
  if (prop.endsWith('opacity') && Number.isFinite(Number(value))) value = String(Number(value));
  if (/^border(?:-|$)/.test(prop) && paint.test(prop)) prop = 'border';
  if (prop === 'background-color') prop = 'background';
  return prop + '=' + value;
}

function combinations({ file, source, css }) {
  const entries = [];
  function record(line, paints) {
    const key = paints.filter(Boolean).sort().join('; ');
    if (key) entries.push({ file, line, key });
  }
  if (css) {
    const selectors = new Map();
    source.walkRules(rule => {
      const paints = [];
      for (const decl of rule.nodes) {
        if (decl.type !== 'decl') continue;
        const { prop, value } = decl;
        if (prop.startsWith('--')) {
          // Keep token assignments separate, including references to other tokens.
          if (literal.test(value) || /^(?:[a-z]+|var\(.+\))$/i.test(value)) {
            record(decl.source.start.line, [normalize(prop, value)]);
          }
        } else if (paint.test(prop.toLowerCase()) || literal.test(value)) {
          paints.push(normalize(prop.toLowerCase(), value));
        }
      }
      const line = rule.source.start.line;
      record(line, paints);
      // Two individually allowed declarations can form an unapproved pair
      // if split between rules for the same selector in the same scope.
      for (const selector of rule.selectors) {
        if (!paints.some(Boolean)) continue;
        const scope = selectors.get(rule.parent) ?? new Map();
        selectors.set(rule.parent, scope);
        const previous = scope.get(selector);
        const combined = previous ?? new Map();
        for (const paint of paints.filter(Boolean)) combined.set(paint.split('=', 1)[0], paint);
        scope.set(selector, combined);
        if (previous && combined.size > paints.length) record(line, [...combined.values()]);
      }
    });
    return entries;
  }

  const line = node => source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const styled = new Set();
  function values(node) {
    if (!node) return [];
    if (ts.isJsxExpression(node) || ts.isParenthesizedExpression(node)) return values(node.expression);
    if (ts.isConditionalExpression(node)) return [...values(node.whenTrue), ...values(node.whenFalse)];
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      return [...values(node.left), ...values(node.right)];
    }
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) {
      styled.add(node);
      return [node.text];
    }
    // Unknown computed colors must not silently bypass the list.
    return ['dynamic(' + node.getText().replace(/\s+/g, '') + ')'];
  }
  function declarations(node, inStyle) {
    const paints = [];
    for (const item of node.properties) {
      if (!ts.isPropertyAssignment(item) && !ts.isJsxAttribute(item)) continue;
      const prop = property(item.name.text || '');
      const value = item.initializer;
      if (!value) continue;
      if (prop === 'style' && ts.isJsxExpression(value) && value.expression && ts.isObjectLiteralExpression(value.expression)) {
        paints.push(...declarations(value.expression, true));
      } else if (prop === 'style' && ts.isStringLiteral(value)) {
        styled.add(value);
        postcss.parse(value.text).walkDecls(({ prop, value }) => {
          if (paint.test(prop) || literal.test(value)) paints.push(normalize(prop, value));
        });
      } else if (paint.test(prop) || prop.startsWith('--')) {
        // Plain data objects can have unrelated numeric color IDs and page backgrounds.
        if (!inStyle && !ts.isStringLiteralLike(value) &&
            !(ts.isConditionalExpression(value) && ts.isStringLiteralLike(value.whenTrue))) continue;
        for (const variant of values(value)) paints.push(normalize(prop, variant));
      }
    }
    return paints;
  }
  function visit(node) {
    if (ts.isJsxAttributes(node)) {
      record(line(node), declarations(node, true));
    } else if (ts.isObjectLiteralExpression(node) && !ts.isJsxExpression(node.parent)) {
      record(line(node), declarations(node, false));
    } else if (ts.isArrayLiteralExpression(node) && ts.isVariableDeclaration(node.parent) &&
               /(?:colors|palette)$/i.test(node.parent.name.text)) {
      record(line(node), node.elements.flatMap(values).map(v => normalize('palette', v)));
    } else if (ts.isStringLiteralLike(node) && literal.test(node.text) && !styled.has(node)) {
      // Include constants such as the batch palette and canvas helper arguments.
      record(line(node), [normalize('literal', node.text)]);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return entries;
}

export function lintColors(dir) {
  const allowed = new Set(readFileSync(baseline, 'utf8').split(/\r?\n/));
  const errors = [];
  for (const entry of uiSources(dir)) {
    for (const { file, line, key } of combinations(entry)) {
      if (!allowed.has(key)) errors.push(file + ':' + line + '  未批准的配色组合  ' + key);
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = lintColors();
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('UI 配色符合 PR #11 的现有组合。');
  }
}
