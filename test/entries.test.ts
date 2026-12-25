// Names out of files are not looked up in a record as if it had nothing but its entries: see src/core/entries.ts.
import { relative, resolve } from 'node:path';
import { type Node, type Expression, type ElementAccessExpression, type BinaryExpression, type CallExpression, type PropertyAccessExpression, type SpreadElement, SyntaxKind } from 'typescript/ast';
import { API, type Checker, IndexKind, type Type, TypeFlags } from 'typescript/sync';
import { expect, test } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const isLookUp = (node: Node): node is ElementAccessExpression => node.kind === SyntaxKind.ElementAccessExpression;
const isIn = (node: Node): node is BinaryExpression => node.kind === SyntaxKind.BinaryExpression && (node as BinaryExpression).operatorToken.kind === SyntaxKind.InKeyword;
const LITERALS = new Set<SyntaxKind>([SyntaxKind.StringLiteral, SyntaxKind.NumericLiteral]);

// `Object.assign` sets entries like any other assignment. `{ ...one, ...other }` makes them, whatever they are called. Where all
// entries are strings, as attributes are, nothing can happen: a string is nobody's ancestor.
const isAssign = (node: Node): node is CallExpression => {
  if (node.kind !== SyntaxKind.CallExpression || (node as CallExpression).expression.kind !== SyntaxKind.PropertyAccessExpression) return false;
  const { expression, name } = (node as CallExpression).expression as PropertyAccessExpression;
  return 'text' in name && name.text === 'assign' && 'text' in expression && expression.text === 'Object';
};
function assigned(calls: readonly CallExpression[], checker: Checker): Node[] {
  const hasNames = (type: Type | undefined): boolean => {
    const found = type && checker.getIndexInfoOfType(checker.getNonNullableType(type), IndexKind.String);
    return found !== undefined && !(found.valueType.flags & TypeFlags.StringLike);
  };
  return calls.filter((call) => call.arguments.slice(1).some((one) => {
    if (one.kind !== SyntaxKind.SpreadElement) return hasNames(checker.getTypeAtLocation(one));
    const list = checker.getTypeAtLocation((one as SpreadElement).expression);
    return hasNames(list && checker.getIndexInfoOfType(list, IndexKind.Number)?.valueType);
  }));
}

// The places in a file where the key may be any string.
function unsafe(file: Node, checker: Checker): Node[] {
  const lookUps: { node: Node; record: Expression; key: Expression }[] = [], calls: CallExpression[] = [];
  const visit = (node: Node): void => {
    if (isLookUp(node) && node.parent.kind !== SyntaxKind.DeleteExpression) lookUps.push({ node, record: node.expression, key: node.argumentExpression });
    else if (isIn(node) && node.right.kind !== SyntaxKind.ObjectLiteralExpression) lookUps.push({ node, record: node.right, key: node.left });
    else if (isAssign(node)) calls.push(node);
    node.forEachChild(visit);
  };
  visit(file);
  const wide = assigned(calls, checker), open = lookUps.filter(({ key }) => !LITERALS.has(key.kind));
  if (!open.length) return wide;
  const keys = checker.getTypeAtLocation(open.map(({ key }) => key)), named = open.filter((_, i) => keys[i]!.flags & TypeFlags.String);
  if (!named.length) return wide;
  const records = checker.getTypeAtLocation(named.map(({ record }) => record));
  return wide.concat(named.filter(({ node }, i) => isIn(node) || checker.getIndexInfoOfType(checker.getNonNullableType(records[i]!), IndexKind.String)).map(({ node }) => node));
}

test('entries are looked up by strings with entryOf, setEntry and Object.hasOwn only', { timeout: 600_000 }, () => { // it needs the types of the whole library: seconds, or minutes while the machine is busy
  const api = new API({ cwd: root });
  try {
    const { program, checker } = api.createSnapshot({ openProjects: [`${root}/tsconfig.json`] }).getProjects()[0]!, found: string[] = [];
    for (const name of program.getSourceFileNames()) {
      const path = relative(root, name);
      if (!path.startsWith('src/') || /\.test\.ts$|testing\.ts$/.test(path) || path === 'src/core/entries.ts') continue;
      const file = program.getSourceFile(name)!;
      for (const { pos, end } of unsafe(file, checker)) found.push(`${path}:${file.text.slice(0, end).split('\n').length} ${file.text.slice(pos, end).trim()}`);
    }
    expect(found).toEqual([]);
  } finally { api.close(); }
});
