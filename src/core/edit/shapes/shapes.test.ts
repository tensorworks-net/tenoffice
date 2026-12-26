import { expect, test } from 'vitest';
import { byType, either, ELEMENT, fitsIn, later, listOf, NEVER, objectOf, oneOf, only, recordOf, TEXT, tupleOf, whole, WORD, XML, type Shape } from './shape.ts';
import { NUMBER } from './text.ts';

interface Leaf { readonly type: 'leaf'; readonly size: number; readonly note?: string }
interface Branch { readonly type: 'branch'; readonly children: readonly Tree[]; readonly names?: Readonly<Record<string, string>> }
type Tree = Leaf | Branch;
const TREE: Shape<Tree> = later(() => byType<Tree>({
  leaf: objectOf<Omit<Leaf, 'type'>>({ size: NUMBER }, { note: TEXT }), branch: objectOf<Omit<Branch, 'type'>>({ children: listOf(TREE) }, { names: recordOf(TEXT) }),
}));
const fits = fitsIn(TREE), leaf = { type: 'leaf', size: 1 };

test('a value fits if it is whole, however deep it is', () => {
  expect(fits([], leaf)).toBe(true);
  expect(fits([], { type: 'branch', children: [leaf, { type: 'branch', children: [leaf] }] })).toBe(true);
  expect(fits([], { type: 'branch', children: [leaf, { type: 'branch', children: [{ type: 'leaf' }] }] })).toBe(false);
  expect(fits([], { type: 'twig', size: 1 })).toBe(false);
  expect(fits([], null)).toBe(false);
});

test('at a place only what belongs there fits, and what need not be there can be taken away', () => {
  const size = ['children', '*', 'size'], note = ['children', '*', 'note'];
  expect([1, 'x', undefined].map((value) => fits(size, value))).toEqual([true, false, false]);
  expect([1, 'x', undefined].map((value) => fits(note, value))).toEqual([false, true, true]);
  expect(fits(['names', 'any name'], undefined)).toBe(true);
});

test('any element of a list can be taken away, but none put there that is nothing', () => {
  expect(fits(['children', '*'], undefined)).toBe(true);
  expect(fits(['children'], [undefined])).toBe(false);
  expect(fits(['children'], undefined)).toBe(false);
});

test('what something is cannot be changed without the rest', () => {
  expect(fits(['children', '*', 'type'], 'branch')).toBe(false);
  expect(fits(['children', '*'], { type: 'branch', children: [] })).toBe(true);
  expect(fitsIn(NEVER)([], undefined)).toBe(false);
});

test('of what is one way or another one is there, and stays there', () => {
  const color = fitsIn(oneOf<{ readonly rgb: string; readonly tint?: number } | { readonly theme: string }>({ rgb: TEXT, theme: TEXT }, { tint: NUMBER }));
  expect([{ rgb: 'FF0000' }, { theme: 'accent1', tint: 1 }, {}, { tint: 1 }].map((value) => color([], value))).toEqual([true, true, false, false]);
  expect([color(['rgb'], undefined), color(['tint'], undefined)]).toEqual([false, true]);
});

test('what no table knows is let through, for it may come from a later version', () => {
  expect(fits([], { ...leaf, shade: { any: 'thing' } })).toBe(true);
  expect(fits(['children', '*', 'shade'], 5)).toBe(true);
});

test('what belongs at all other names can be said too', () => {
  const source = fitsIn(objectOf<{ readonly tag: string; readonly year?: number }>({ tag: TEXT }, { year: NUMBER }, TEXT));
  expect([{ tag: 'a', title: 'b' }, { tag: 'a', title: 5 }, { title: 'b' }].map((value) => source([], value))).toEqual([true, false, false]);
  expect([source(['title'], 5), source(['title'], undefined), source(['year'], 5)]).toEqual([false, true, true]);
});

test('a text is no object of another kind', () => {
  const text = { blocks: [] };
  expect([objectOf<{ readonly note?: string }>({}, { note: TEXT }), recordOf(TEXT)].map((shape) => shape.is(text))).toEqual([false, false]);
});

test('names that every object knows are not mistaken for its own', () => {
  expect(fits([], JSON.parse('{"type":"constructor"}'))).toBe(false);
  expect(fits(['children', '*', 'constructor'], 5)).toBe(true);
  expect(fits([], JSON.parse('{"type":"leaf","__proto__":{"size":1}}'))).toBe(false);
});

test('a point is one value: it is put elsewhere as a whole', () => {
  const points = fitsIn(listOf(tupleOf(NUMBER, NUMBER)));
  expect([[[1, 2]], [[1]], [[1, 2, 3]], [[1, 'x']]].map((value) => points([], value))).toEqual([true, false, false, false]);
  expect([points(['*'], [3, 4]), points(['*'], undefined), points(['*', '*'], 5), points(['*', '*'], undefined)]).toEqual([true, true, false, false]);
});

test('what is counted is a whole number', () => {
  expect([0, 3, 0.5, -1, 5, NaN, '1'].map((value) => fitsIn(whole(0, 4))([], value))).toEqual([true, true, false, false, false, false, false]);
});

test('where a word stands for something there may be a new one, but none that every object knows', () => {
  const word = fitsIn(WORD);
  expect(['solid', 'accent1', 'new', '', 'two words', '<a>', 'constructor', '__proto__', 'toString'].map((value) => word([], value))).toEqual([true, true, true, ...Array<boolean>(6).fill(false)]);
  // @ts-expect-error -- TEXT is for what people write
  objectOf<{ readonly kind: 'solid' | 'dotted' }>({ kind: TEXT }, {});
});

test('XML is whole, and all of it elements', () => {
  const xml = fitsIn(XML);
  for (const good of ['', '<a/>', '<a:b x="1" y=\'"\'><c>text &amp; &#x41;</c></a:b><d/>', '<a>\n</a>\n']) expect(xml([], good), good).toBe(true);
  expect(['<a/>', '', ' ', '<a/><a/>'].map((value) => fitsIn(ELEMENT)([], value))).toEqual([true, false, false, false]);
  for (const bad of ['<a>', '</a>', '<a></b>', 'text', '<a x=1/>', '<a>&</a>', '<a>\u0000</a>', '<a', '<a x="<"/>', '<!-- -->', '<?a?>']) expect(xml([], bad), bad).toBe(false);
});

test('a choice takes any of its kinds, and nothing between them', () => {
  const at = fitsIn(either(NUMBER, only('indefinite')));
  expect([5, 'indefinite', 'never', Infinity, undefined].map((value) => at([], value))).toEqual([true, true, false, false, false]);
});
