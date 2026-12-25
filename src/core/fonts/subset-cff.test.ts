import { expect, test } from 'vitest';
import { u16, u32 } from '../../../test/tiny-font.ts';
import { readCff, readIndex, TOP } from './cff.ts';
import { subsetCff } from './subset-cff.ts';

const list = (items: readonly (readonly number[])[]): number[] =>
  (items.length ? [...u16(items.length), 2, ...u16(...items.reduce<number[]>((ends, item) => [...ends, ends.at(-1)! + item.length], [1])), ...items.flat()] : u16(0));
const push = (value: number): number[] => [28, ...u16(value)], long = (value: number): number[] => [29, ...u32(value)];
const LOCAL = 10, GLOBAL = 29, RETURN = 11, END = 14, FEW = 107, MANY = 1131;
const lines = (length: number): number[] => [...push(length), 6, ...push(length), 7]; // across, and up

// Seven glyphs. The fifth calls the second subroutine, and that one the 1251st of those that all fonts share.
const MOVE = [...push(100), ...push(50), 21], globals = Array.from({ length: 1300 }, (_, i) => [...lines(i), RETURN]);
const locals = [[...lines(1), RETURN], [...push(1250 - MANY), GLOBAL, RETURN], [...lines(2), RETURN]];
const glyphs = Array.from(
  { length: 7 }, (_, i) => (i === 0 ? [END] : [...MOVE, ...(i === 5 ? push(1 - FEW) : push(2 - FEW)), LOCAL, END]),
);
function whole(): Uint8Array {
  const own = [...push(500), 20, ...push(8), 19], start = (at: number): number[] =>
    [
      1, 0, 4, 2, ...list([[65]]), ...list([[...long(at), 17, ...long(own.length), ...long(at + list(glyphs).length), 18]]),
      ...list([]), ...list(globals),
    ];
  return Uint8Array.from([...start(start(0).length), ...list(glyphs), ...own, ...list(locals)]);
}

test('a part of a font has only what its glyphs call, and draws the same', () => {
  const cff = readCff(whole()), part = readCff(subsetCff(cff, new Set([0, 5])));
  expect(part.charStrings).toHaveLength(2);
  expect(part.outline(1)).toEqual(cff.outline(5));
  expect(part.outline(1)).toEqual([['M', 100, 50], ['L', 1350, 50], ['L', 1350, 1300], ['Z']]);
  const used = (items: readonly Uint8Array[]): number[] => items.flatMap(({ length }, i) => (length ? [i] : []));
  expect([used(part.globals.items), part.globals.items.length]).toEqual([[1250], 1251]); // under the numbers they had
  const { length } = subsetCff(cff, new Set([0, 5]));
  expect(length).toBeLessThan(whole().length / 5);
});

test('the charset says which numbers the glyphs had', () => {
  const part = readCff(subsetCff(readCff(whole()), new Set([6, 0, 5])));
  const at = part.top.get(TOP.charset)![0]!;
  expect([...part.data.subarray(at, at + 5)]).toEqual([0, ...u16(5, 6)]);
  expect(part.top.get(1234)).toEqual([7]);
  expect(part.isCid).toBe(true);
});

test('new glyphs are drawn without calls', () => {
  const cff = readCff(whole()), path = [['M', 10, -20], ['C', 10, 0, 20.5, 30, 1000, 40], ['L', 0, 0], ['Z'], ['M', 5, 5], ['L', 6, 6], ['Z']] as const;
  const part = readCff(subsetCff(cff, new Set([0, 5]), new Map([[9, { advance: 512, path, like: 5 }]])));
  expect(part.outline(1)).toEqual(cff.outline(5));
  expect(part.outline(2)).toEqual(path);
  expect([...part.charStrings[2]!.subarray(0, 3)]).toEqual([28, ...u16(512)]); // its width comes first
  expect(part.top.get(1234)).toEqual([10]);
});

test('without calls there are no subroutines at all', () => {
  const part = readCff(subsetCff(readCff(whole()), new Set([0])));
  expect(part.globals.items).toEqual([]);
  expect(readIndex(part.data, part.top.get(TOP.fdArray)![0]!).items).toHaveLength(1);
});
