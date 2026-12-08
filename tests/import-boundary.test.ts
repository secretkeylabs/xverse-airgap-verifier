import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const root = resolve('.');
const source = resolve(root, 'src');
const vendor = resolve(root, 'vendor');
const edges: Record<string, readonly string[]> = {
  'entry.ts': ['main.ts', 'style.css'],
  'main.ts': ['camera.ts', 'copy.ts', 'dom.ts', 'verification.ts', '../package.json'],
  'verification.ts': ['airgap.ts', 'copy.ts', 'dom.ts', 'icons.ts', 'readout/index.ts'],
  'icons.ts': ['icons/eth.svg', 'icons/strk.svg', 'icons/usdc.svg', 'icons/usdt.svg', 'tokens.ts'],
  'readout/index.ts': ['airgap.ts', 'tokens.ts', 'copy.ts'],
  'tokens.ts': ['airgap.ts'],
  'camera.ts': ['jsqr'],
  'airgap.ts': [],
  'dom.ts': [],
  'copy.ts': [],
};

function normalizePath(path: string) {
  return path.replaceAll('\\', '/');
}

function checkUnsafeSinks(file: string, text: string) {
  const errors: string[] = [];
  const syntax = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function name(expression: ts.Expression): string | undefined {
    if (ts.isParenthesizedExpression(expression)) return name(expression.expression);
    if (ts.isIdentifier(expression)) return expression.text;
    if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
    if (ts.isElementAccessExpression(expression) && ts.isStringLiteralLike(expression.argumentExpression)) {
      return expression.argumentExpression.text;
    }
  }
  function visit(node: ts.Node) {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const property = name(node);
      if (property === 'innerHTML' || property === 'outerHTML' || property === 'insertAdjacentHTML'
        || ((property === 'write' || property === 'writeln') && name(node.expression) === 'document')) {
        errors.push(`${file}: unsafe sink ${property}`);
      }
    } else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = name(node.expression);
      if (callee === 'eval' || callee === 'Function') errors.push(`${file}: unsafe sink ${callee}`);
    }
    ts.forEachChild(node, visit);
  }
  visit(syntax);
  return errors;
}

function checkImports(file: string, text: string) {
  file = normalizePath(file);
  const path = resolve(source, file);
  const errors: string[] = [];
  const syntax = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  function dependency(specifier: ts.Node | undefined) {
    if (!specifier || !ts.isStringLiteralLike(specifier)) {
      errors.push(`${file}: nonliteral import`);
      return;
    }
    const name = specifier.text;
    let target: string;
    if (name.startsWith('.') || name.startsWith('/')) {
      const absolute = name.startsWith('/') ? resolve(root, name.slice(1)) : resolve(dirname(path), name);
      if (absolute === vendor || absolute.startsWith(`${vendor}${sep}`)) {
        if (file !== 'airgap.ts') errors.push(`${file}: vendor bypass ${name}`);
        return;
      }
      target = normalizePath(relative(source, absolute));
      if (!/\.[^/]+$/.test(target)) target += target === 'readout' ? '/index.ts' : '.ts';
    } else target = name;
    if (!edges[file]?.includes(target)) errors.push(`${file}: forbidden dependency ${name}`);
  }
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) dependency(node.moduleSpecifier);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      dependency(node.arguments[0]);
    } else if (ts.isImportTypeNode(node)) {
      dependency(ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined);
    } else if (ts.isExternalModuleReference(node)) dependency(node.expression);
    ts.forEachChild(node, visit);
  }
  visit(syntax);
  return errors;
}

function assertAcyclic(graph: Record<string, readonly string[]>) {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(file: string) {
    if (visiting.has(file)) throw new Error(`Import cycle at ${file}`);
    if (visited.has(file)) return;
    visiting.add(file);
    for (const dependency of graph[file] ?? []) {
      if (Object.hasOwn(graph, dependency)) visit(dependency);
    }
    visiting.delete(file);
    visited.add(file);
  }
  for (const file of Object.keys(graph)) visit(file);
}

it('keeps production imports in the one-way graph with one vendor adapter', () => {
  const files = readdirSync(source, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && /\.[cm]?[jt]sx?$/.test(file.name))
    .map((file) => normalizePath(relative(source, resolve(file.parentPath, file.name))))
    .sort();
  expect(files).toEqual(Object.keys(edges).sort());
  const violations = files.flatMap((file) => checkImports(file, readFileSync(resolve(source, file), 'utf8')));
  expect(violations).toEqual([]);
  expect(() => assertAcyclic(edges)).not.toThrow();
});

it('rejects a cycle introduced into the permitted graph', () => {
  expect(() => assertAcyclic({ ...edges, 'dom.ts': ['verification.ts'] })).toThrow('Import cycle');
});

it('keeps production TypeScript free of unsafe HTML and code sinks', () => {
  const files = readdirSync(source, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && file.name.endsWith('.ts'))
    .map((file) => resolve(file.parentPath, file.name));
  expect(files.flatMap((file) => checkUnsafeSinks(relative(source, file), readFileSync(file, 'utf8')))).toEqual([]);
});

it.each([
  'node.innerHTML = x',
  'node["innerHTML"] = x',
  'node.outerHTML = x',
  'node.insertAdjacentHTML("beforeend", x)',
  'node["insertAdjacentHTML"]("beforeend", x)',
  'document.write(x)',
  'document["writeln"](x)',
  'window.document.write(x)',
  'eval(x)',
  'window["eval"](x)',
  '(eval)(x)',
  'new Function(x)',
  'new window["Function"](x)',
  'Function(x)',
])('rejects an unsafe sink: %s', (code) => {
  expect(checkUnsafeSinks('unsafe.ts', code)).toHaveLength(1);
});

it('allows plain text rendering, ordinary writes and sink names in inert text', () => {
  expect(checkUnsafeSinks('safe.ts', `
    node.textContent = x;
    document.createTextNode(x);
    writer.write(x);
    const example = 'node.innerHTML = x';
    // eval(x); new Function(x); document.write(x);
  `)).toEqual([]);
});

it('normalizes Windows separators before checking module ownership', () => {
  expect(normalizePath('readout\\index.ts')).toBe('readout/index.ts');
  expect(checkImports('readout\\index.ts', "import { COPY } from '../copy';")).toEqual([]);
  expect(checkImports('readout\\index.ts', "import '../main';")).toHaveLength(1);
});

it.each([
  ['main.ts', "import type { CameraState } from './camera';"],
  ['main.ts', "type State = import('./camera').CameraState;"],
  ['verification.ts', "export { verifyScannedText } from './readout';"],
  ['main.ts', "const module = import('/src/camera.ts');"],
  ['main.ts', "const module = import(`./camera`);"],
  ['airgap.ts', "export * from '/vendor/core/airgap';"],
  ['entry.ts', "import './style.css';"],
])('accepts a permitted literal edge in %s: %s', (file, code) => {
  expect(checkImports(file, code)).toEqual([]);
});

it.each([
  ['main.ts', "import '../vendor/core/airgap';"],
  ['main.ts', "export * from '/vendor/core/airgap';"],
  ['main.ts', "const module = import('/vendor/core/airgap');"],
  ['readout/index.ts', "import type { ResultRenderer } from '../main';"],
  ['dom.ts', "export * from './verification';"],
  ['dom.ts', "type Renderer = import('./main').ResultRenderer;"],
  ['camera.ts', "import './main';"],
  ['main.ts', 'const module = import(path);'],
  ['airgap.ts', 'const module = import(`../vendor/${name}`);'],
  ['main.ts', "import arbitrary from 'unapproved-package';"],
])('rejects upward edges and bypasses in %s: %s', (file, code) => {
  expect(checkImports(file, code).length).toBeGreaterThan(0);
});
