import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ts } from '../scripts/ui-sources.mjs';

const guide = '请复用 WorkbenchAction，详见 docs/contracts/前端UI一致性规范.md#控件选用表';
const roles = {
  App: ['connect', 'disconnect', 'insertText', 'insertFile', 'start', 'pause', 'resume', 'calibrate'],
  RegistrationPanel: ['toSecond', 'toThird', 'finishSecond', 'finishThird'],
};

function read(name) {
  const file = new URL('../ui/src/' + name + '.tsx', import.meta.url);
  return ts.createSourceFile(file.pathname, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function names(expr) {
  if (expr && ts.isStringLiteral(expr)) return [expr.text];
  if (expr && ts.isConditionalExpression(expr)) return [...names(expr.whenTrue), ...names(expr.whenFalse)];
  return ['<未登记的动作>'];
}

test('所有工作台主操作都有唯一入口，' + guide, () => {
  const source = read('WorkbenchAction');
  const table = source.statements.filter(ts.isVariableStatement)
    .flatMap(s => [...s.declarationList.declarations]).find(d => d.name.getText() === 'actions')?.initializer;
  assert.ok(table && ts.isObjectLiteralExpression(table), guide);
  assert.deepEqual(table.properties.map(p => p.name?.getText()).sort(), Object.values(roles).flat().sort(), guide);

  for (const [file, expected] of Object.entries(roles)) {
    const actions = [];
    function visit(node) {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText() === 'WorkbenchAction') {
        const attr = node.attributes.properties.find(p => p.name?.text === 'action')?.initializer;
        actions.push(...names(attr && ts.isJsxExpression(attr) ? attr.expression : attr));
      }
      ts.forEachChild(node, visit);
    }
    visit(read(file));
    assert.deepEqual(actions.sort(), [...expected].sort(), file + '.tsx  ' + guide);
  }
});
