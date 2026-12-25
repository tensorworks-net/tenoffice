// Names out of files are not looked up in a record as if it had nothing but its entries: see src/core/entries.ts.
import { relative, resolve } from 'node:path';
import { type Node, type Expression, type ElementAccessExpression, type BinaryExpression, SyntaxKind } from 'typescript/ast';
import { API, type Checker, IndexKind, TypeFlags } from 'typescript/sync';
import { expect, test } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const isLookUp = (node: Node): node is ElementAccessExpression => node.kind === SyntaxKind.ElementAccessExpression;
const isIn = (node: Node): node is BinaryExpression => node.kind === SyntaxKind.BinaryExpression && (node as BinaryExpression).operatorToken.kind === SyntaxKind.InKeyword;
const LITERALS = new Set<SyntaxKind>([SyntaxKind.StringLiteral, SyntaxKind.NumericLiteral]);

// The places in a file where the key may be any string.
function unsafe(file: Node, checker: Checker): Node[] {
  const lookUps: { node: Node; record: Expression; key: Expression }[] = [];
  const visit = (node: Node): void => {
    if (isLookUp(node) && node.parent.kind !== SyntaxKind.DeleteExpression) lookUps.push({ node, record: node.expression, key: node.argumentExpression });
    else if (isIn(node)) lookUps.push({ node, record: node.right, key: node.left });
    node.forEachChild(visit);
  };
  visit(file);
  const open = lookUps.filter(({ key }) => !LITERALS.has(key.kind));
  if (!open.length) return [];
  const keys = checker.getTypeAtLocation(open.map(({ key }) => key)), named = open.filter((_, i) => keys[i]!.flags & TypeFlags.String);
  if (!named.length) return [];
  const records = checker.getTypeAtLocation(named.map(({ record }) => record));
  return named.filter(({ node }, i) => isIn(node) || checker.getIndexInfoOfType(checker.getNonNullableType(records[i]!), IndexKind.String)).map(({ node }) => node);
}

test('entries are looked up by strings with entryOf, setEntry and Object.hasOwn only', { timeout: 60_000 }, () => {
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
