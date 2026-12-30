import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ui = createRequire(new URL('../ui/package.json', import.meta.url));
export const ts = ui('typescript');
export const postcss = ui('postcss');
export const property = name => name.startsWith('--') ? name : name.replace(/[A-Z]/g, c => '-' + c.toLowerCase());

export function* uiSources(dir = fileURLToPath(new URL('../ui/src/', import.meta.url))) {
  for (const name of readdirSync(dir, { recursive: true }).sort()) {
    if (!/\.(?:css|svg|[cm]?[jt]sx?)$/.test(name) || /\.(?:test|spec|d)\.[cm]?[jt]sx?$/.test(name)) continue;
    const file = name.replaceAll('\\', '/');
    const text = readFileSync(join(dir, name), 'utf8');
    const css = file.endsWith('.css');
    const source = css ? postcss.parse(text, { from: file }) : ts.createSourceFile(file, text,
      ts.ScriptTarget.Latest, true, file.endsWith('.svg') ? ts.ScriptKind.TSX : undefined);
    yield { file, source, css };
  }
}

export const dialog = /\.(?:modal|inkfont-dialog|ink-param-section|font-rules-dialog|font-rule-line-fold|settings-panel)(?![\w-])/;

export function checkInlineStyles(source, inScope, forbidden, report) {
  function visit(node, inside) {
    const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    if (tag) {
      const attr = key => tag.attributes.properties.find(a => a.name?.text === key)?.initializer;
      const names = attr('className')?.getText(source).match(/[\w-]+/g) ?? [];
      const inWorkbench = names.some(c => inScope('.' + c));
      inside = (inside || inWorkbench) && tag.tagName.getText(source) !== 'dialog' && !names.some(c => dialog.test('.' + c));
      const style = attr('style');
      if (inside && style) {
        const expr = ts.isJsxExpression(style) && style.expression;
        if (!expr || !ts.isObjectLiteralExpression(expr) || expr.properties.some(p => {
          const key = property(p.name?.text ?? '');
          return !key || forbidden(key);
        })) report(source.getLineAndCharacterOfPosition(style.getStart()).line + 1);
      }
    }
    ts.forEachChild(node, child => visit(child, inside));
  }
  visit(source, false);
}
