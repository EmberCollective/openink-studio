import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lintColors } from '../scripts/lint-colors.mjs';

function check(file, source) {
  const dir = mkdtempSync(join(tmpdir(), 'openink-colors-'));
  try {
    writeFileSync(join(dir, file), source);
    return lintColors(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('existing palette combinations survive formatting, layout and declaration reordering', () => {
  assert.deepEqual(check('button.css', `
    /* color: #abcdef */
    .other { color: #FFF; display: flex; border: 2px dashed var(--accent); background-color: var(--accent) }
  `), []);
  assert.deepEqual(check('icon.tsx', '<rect stroke={"#2B579A"} style={{ fill: "#fff" }} />'), []);
  assert.deepEqual(check('icon.svg', '<svg><path fill="white" stroke="#2b579a" /></svg>'), []);
});

test('known colors cannot be recombined arbitrarily in CSS, inline styles or SVG', () => {
  const errors = check('mix.css', '.ok { color:var(--danger); background:var(--danger-bg) }\n.mix { color:var(--danger); background:var(--accent-soft) }');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /mix.css:2 .*background=var\(--accent-soft\); color=var\(--danger\)/);
  assert.equal(check('split.css', '.mix {color:var(--danger)} .mix {background:var(--accent-soft)}').length, 1);
  assert.equal(check('mix.tsx', '<div style={{color:"var(--danger)",backgroundColor:"var(--accent-soft)"}} />').length, 1);
  assert.equal(check('icon.tsx', '<rect fill="#dc2626" stroke="#16a34a" />').length, 1);
});

test('flags token redefinitions, new literal colors, functions and alpha changes', () => {
  for (const decl of [
    '--accent: #ffffff', 'color: #abc', 'color: #23477f80', 'background: coral',
    'border: 1px solid hsl(30 50% 50%)', 'background: color-mix(in srgb,white,black)',
    'background: linear-gradient(red,blue)', 'opacity: .373', 'box-shadow: 0 1px 2px rgba(0,0,0,.99)',
  ]) {
    assert.equal(check('token.css', ':root {' + decl + '}').length, 1, decl);
  }
  assert.equal(check('palette.ts', 'const colors = ["#171717", "#aabbcc"];').length, 1);
  assert.equal(check('palette.ts', 'const batchColors = ["hotpink"];').length, 1);
  assert.equal(check('icon.svg', '<svg><rect style="fill: orange"/></svg>').length, 1);
  assert.equal(check('icon.tsx', '<rect stroke={danger ? "#dc2626" : "#abc"} />').length, 1);
  assert.equal(check('card.tsx', '<div style={{ color: getCustomColor() }} />').length, 1);
});
