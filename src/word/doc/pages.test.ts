import { expect, it } from 'vitest';
import { Bytes } from './bytes.ts';
import { Characters, WORD_97 } from './characters.ts';
import type { Fib } from './fib.ts';
import { LONGEST_CHARACTER, LONGEST_PARAGRAPH, writePages, type Formatted } from './pages.ts';
import { writePlc } from './plc.ts';

const TEXT = 1024;

// Reads what was written: `length` characters of two bytes from TEXT on.
function readBack(characters: readonly Formatted[], paragraphs: readonly Formatted[], length: number): Characters {
  const main = new Bytes().zeros(TEXT).text('x'.repeat(length)).align(512), table = new Bytes(), parts = new Map<string, readonly [number, number]>();
  for (const [name, stretches] of [['characters', characters], ['paragraphs', paragraphs]] as const) {
    const { pages, borders } = writePages(stretches, TEXT, name === 'paragraphs'), first = main.length / 512;
    main.bytes(pages);
    const plc = writePlc(borders, borders.slice(1).map((_, i) => new Bytes().u32(first + i).take()));
    parts.set(name, [table.length, plc.length]);
    table.bytes(plc);
  }
  const fib = { isWord97: true, isWide: false, textStart: TEXT, textEnd: TEXT + length * 2, lengths: { main: length }, parts } as unknown as Fib;
  return new Characters({ main: main.take(), table: table.take(), data: new Uint8Array() }, { ...fib, isWide: true } as Fib, WORD_97, () => {});
}
const bold = Uint8Array.of(0x35, 0x08, 1), none = new Uint8Array();
const size = (value: number): Uint8Array => Uint8Array.of(0x43, 0x4a, value & 255, value >> 8);
const at = (character: number): number => TEXT + character * 2;

it('gives back the runs of characters', () => {
  const read = readBack([{ end: at(3), data: none }, { end: at(5), data: bold }, { end: at(9), data: none }], [{ end: at(9), data: Uint8Array.of(0, 0) }], 9);
  expect([...read.runs(0, 9)].map(({ start, end, prls }) => [start, end, prls.map(({ code }) => code)])).toEqual([[0, 3, []], [3, 5, [0x0835]], [5, 9, []]]);
});
it('goes on in further pages, however different the runs are', () => {
  const count = 700, runs = Array.from({ length: count }, (_, i) => ({ end: at(i + 1), data: size(i + 2) }));
  const read = readBack(runs, [{ end: at(count), data: Uint8Array.of(0, 0) }], count);
  expect([...read.runs(0, count)].map(({ prls }) => prls[0]!.value[0]! | (prls[0]!.value[1]! << 8))).toEqual(runs.map((_, i) => i + 2));
});
it('gives back paragraphs whose modifications have an even or an odd length, up to the longest', () => {
  const long = new Uint8Array(LONGEST_PARAGRAPH);
  long.set([7, 0, 0x0d, 0xc6, LONGEST_PARAGRAPH - 5]);
  const read = readBack([{ end: at(6), data: none }], [{ end: at(2), data: Uint8Array.of(3, 0, 0x05, 0x24, 1) }, { end: at(4), data: Uint8Array.of(4, 0) }, { end: at(6), data: long }], 6);
  expect([1, 3, 5].map((position) => read.paragraph(position).style)).toEqual([3, 4, 7]);
  expect(read.paragraph(0).prls).toMatchObject([{ code: 0x2405 }]);
});
it('takes the longest modifications of characters', () => {
  const long = new Uint8Array(LONGEST_CHARACTER);
  long.set([0x35, 0x08, 1]);
  expect([...readBack([{ end: at(2), data: long }], [{ end: at(2), data: Uint8Array.of(0, 0) }], 2).runs(0, 2)][0]!.prls[0]).toMatchObject({ code: 0x0835 });
});
