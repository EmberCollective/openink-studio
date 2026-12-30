// Supplement tsc's local checks: a module imported exclusively by its own
// tests should not silently survive removal of its last production consumer.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

const ts = createRequire(new URL('../ui/package.json', import.meta.url))('typescript');
const root = fileURLToPath(new URL('../', import.meta.url));
const ui = join(root, 'ui');
const config = ts.readConfigFile(join(ui, 'tsconfig.json'), ts.sys.readFile);
const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, ui);
const src = join(ui, 'src');
const files = dir => ts.sys.readDirectory(dir, ['.ts', '.tsx', '.mjs', '.js', '.jsx']);
const production = ts.createProgram([join(src, 'main.tsx')], { ...options, allowJs: true });
const filesInApp = new Set();
for (const file of files(src)) {
  if (/\.(?:test|spec|d)\.m?[jt]sx?$/.test(file)) continue;
  const source = production.getSourceFile(file);
  if (source) { filesInApp.add(source); continue; }
  console.error(relative(root, file) + ' 未被应用入口引用');
  process.exitCode = 1;
}

// noUnusedLocals skips exports. Count references from the application graph
// (including local uses) so a test alone cannot keep a retired feature alive.
const checker = production.getTypeChecker();
const references = new Set();
const exportsByFile = new Map();
function visit(node) {
  if (ts.isIdentifier(node)) {
    const symbol = checker.getSymbolAtLocation(node);
    if (symbol && !symbol.declarations?.some(decl => decl.name === node)) {
      references.add(symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
    }
  }
  ts.forEachChild(node, visit);
}
for (const source of production.getSourceFiles()) {
  if (source.isDeclarationFile || !filesInApp.has(source)) continue;
  const module = checker.getSymbolAtLocation(source);
  if (module) exportsByFile.set(source, checker.getExportsOfModule(module));
  visit(source);
}
for (const [source, symbols] of exportsByFile) {
  for (const symbol of symbols) {
    if (references.has(symbol)) continue;
    console.error(relative(root, source.fileName), symbol.name, '未被应用使用');
    process.exitCode = 1;
  }
}

// Test doubles and build scripts are not part of the app's type-check project.
// Check only unused declarations and unreachable code in these files.
const extras = [...files(join(root, 'scripts')), ...files(join(root, 'tests')),
  ...files(src).filter(f => /\.(test|spec)\./.test(f))];
const program = ts.createProgram(extras, {
  ...options, allowJs: true, checkJs: true, noUnusedLocals: true, noUnusedParameters: true,
  allowUnreachableCode: false, allowUnusedLabels: false,
});
const unused = new Set([6133, 6138, 6192, 6196, 6198, 6199, 7027, 7028]);
for (const file of extras) {
  const source = program.getSourceFile(file);
  for (const diagnostic of program.getSemanticDiagnostics(source)) {
    if (!unused.has(diagnostic.code)) continue;
    const { line } = source.getLineAndCharacterOfPosition(diagnostic.start);
    console.error(relative(root, file) + ':' + (line + 1), ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    process.exitCode = 1;
  }
}
