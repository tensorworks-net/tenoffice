// The layers of docs/architecture.md: which part may import which.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const source = resolve(import.meta.dirname, '../src');
const files = readdirSync(source, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'));

const LAYERS = [
  ['core/package'],
  ['core/text', 'core/fonts', 'core/paint', 'core/document', 'core/drawing', 'core/chart', 'core/math', 'core/image', 'core/html', 'core/markdown', 'core/access'],
  ['core/odf', 'core/ole', 'core/iwa', 'core/edit'],
  ['word', 'sheets', 'slides', 'visio'],
  ['worker', 'collab'],
  ['ui'],
];
const partOf = (file: string) => (file.startsWith('core/') ? (file.split('/').length > 2 ? file.split('/').slice(0, 2).join('/') : 'core') : file.split('/')[0]!);
const layerOf = (part: string) => (part === 'core' ? 0 : LAYERS.findIndex((layer) => layer.includes(part)));

const imports = files.flatMap((file) =>
  [...readFileSync(join(source, file), 'utf8').matchAll(/^(?:import|export)\s(type\s)?[^;]*?from '([^']+)'|import\('([^']+)'\)/gm)].map((match) => ({
    file,
    typeOnly: match[1] !== undefined,
    target: match[2] ?? match[3]!,
  })));

test('only relative imports: there are no dependencies', () => {
  expect(imports.filter(({ target }) => !target.startsWith('.'))).toEqual([]);
});

test('no part imports a later layer, and no application another', () => {
  const wrong = imports.filter(({ file, target, typeOnly }) => {
    if (typeOnly || !target.startsWith('.')) return false;
    const from = partOf(file), to = partOf(relative(source, resolve(source, dirname(file), target)));
    if (!file.includes('/') || from === to) return false;
    return LAYERS[3]!.includes(to) && from !== 'worker' && from !== 'ui' ? true : layerOf(to) > layerOf(from);
  });
  expect(wrong).toEqual([]);
});

test('the interface of an application leads to no other one, and what they share to none', () => {
  const wrong = imports.filter(({ file, target, typeOnly }) => {
    const [first, part] = file.split('/'), to = relative(source, resolve(source, dirname(file), target)).split('/'), application = to[0] === 'ui' ? to[1]! : to[0]!;
    return first === 'ui' && file.split('/').length > 2 && !typeOnly && LAYERS[3]!.includes(application) && application !== part;
  });
  expect(wrong).toEqual([]);
});

test('no application needs its interface', () => {
  expect(imports.filter(({ file, target }) => !file.startsWith('ui/') && relative(source, resolve(source, dirname(file), target)).startsWith('ui/'))).toEqual([]);
});

// Files that an application gets, by whatever way: helpers for tests lie among them, but nothing may lead there.
test('what can be reached from the entry points runs in a browser', () => {
  const reached = new Set(files.filter((file) => file.endsWith('index.ts')));
  for (const file of reached) for (const { target } of imports.filter((entry) => entry.file === file && !entry.typeOnly)) {
    if (target.startsWith('.')) reached.add(relative(source, resolve(source, dirname(file), target)));
  }
  const ofNode = /\bprocess\s*\.\s*(?:env|std|argv|cwd|platform|version|exit|hrtime|memoryUsage|nextTick)|\bBuffer\s*\.\s*(?:from|alloc|concat)|\brequire\(|\b__dirname\b|\bimport\.meta\.(?:dirname|filename)|\bsetImmediate\(/;
  const wrong = [...reached].filter((file) => ofNode.test(readFileSync(join(source, file), 'utf8').replace(/\/\/.*|\/\*[^]*?\*\//g, '')));
  expect(wrong).toEqual([]);
  expect(reached.size).toBeGreaterThan(400);
});
