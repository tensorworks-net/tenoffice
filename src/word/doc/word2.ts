// Word 2 has Word 6's codes for paragraphs, the same with other numbers for sections and tables, and none for characters:
// of them the file has the structure that Word itself used, as much of its beginning as says something. There is no
// public description of either; this is what the files of the corpus show.
import { Reader } from '../../core/image/reader.ts';
import { decodeText } from '../../core/package/codepage.ts';
import { Bytes } from './bytes.ts';
import type { Dialect } from './characters.ts';
import type { Prl } from './sprm.ts';
import { NORMAL, STYLE_NAMES } from './style-names.ts';
import { styleId, type Head, type StyleHeads } from './styles.ts';
import { defineTable, prl, upgradePrls, wide, WORD_6, type Entry } from './word6.ts';

const LAST_OF_PARAGRAPHS = 51, SECTIONS = [142, 170, 25] as const, TABLES = [182, 198, 36] as const;
const moved = ([from, to, by]: readonly [number, number, number]): [number, Entry][] =>
  [...WORD_6].flatMap(([code, entry]) => (code >= from && code <= to ? [[code - by, entry] as [number, Entry]] : []));

const CODES: ReadonlyMap<number, Entry> = new Map<number, Entry>([
  ...moved([0, LAST_OF_PARAGRAPHS, 0]), ...moved(SECTIONS), ...moved(TABLES),
  [12, [1]],                               // numbers of a kind that nothing is known of
  [20, [2, (value) => [prl(0x6412, value[0]!, value[1]!, 0, 0)]]], // lines are always in points, not in lines
  [154, ['word', defineTable]], // the length is that of the value, not one more
]);

// The bits of the first two bytes.
const FLAGS: Readonly<Record<number, readonly [code: number, value: number]>> = {
  0: [0x0835, 0x81], 1: [0x0836, 0x81], 2: [0x0800, 1], 3: [0x0838, 0x81], 4: [0x0802, 1], 5: [0x083a, 0x81], 6: [0x083b, 0x81], 7: [0x083c, 0x81],
  8: [0x0801, 1], 9: [0x0855, 1], 10: [0x0837, 0x81],
};
// The bits of the next two say which of what follows are set.
const signed = (value: number, bits: number): number => (value << (32 - bits)) >> (32 - bits);
const VALUES: readonly ((at: (index: number) => number) => readonly Prl[])[] = [
  (at) => [prl(0x2a42, at(9) & 31)],
  (at) => [0x4a4f, 0x4a51].map((code) => prl(code, at(4), at(5))),
  (at) => [prl(0x4a43, at(6), at(7))],
  (at) => [prl(0x2a3e, at(9) >> 5)],
  (at) => [prl(0x4845, ...wide(signed(at(10), 8)))],
  (at) => [prl(0x8840, ...wide(signed(at(8) & 63, 6) * 5))], // in quarters of a point
  (at) => [prl(0x486d, at(12), at(13))],
];

export function characterPrls(data: Uint8Array): readonly Prl[] {
  const at = (index: number): number => data[index] ?? 0, isSet = (byte: number, bit: number): boolean => ((at(byte + (bit >> 3)) >> (bit & 7)) & 1) !== 0;
  return [
    ...Object.entries(FLAGS).flatMap(([bit, [code, value]]) => (isSet(0, Number(bit)) ? [prl(code, value)] : [])),
    ...VALUES.flatMap((prls, bit) => (isSet(2, bit) ? prls(at) : [])),
  ];
}

// Before the modifications of a paragraph are its style and six bytes about its height.
const HEAD = 7;
export const WORD_2: Dialect = { prls: (data) => upgradePrls(data, CODES), characterPrls, pageNumberSize: 2, heightSize: 0, paragraphHead: HEAD, sectionSize: 6, sectionHead: 1, rawText: true };

// ---- styles ----

// The numbers of the built-in styles go down from 255, in this order; 222 means none. Those of others go up from 1.
const NONE = 222, BUILT_IN = [
  'Normal Indent', ...Array.from({ length: 9 }, (_, i) => `heading ${i + 1}`), 'footnote text', 'footnote reference', 'header', 'footer', 'index heading', 'line number',
  ...Array.from({ length: 7 }, (_, i) => `index ${i + 1}`), ...Array.from({ length: 8 }, (_, i) => `toc ${i + 1}`), 'annotation text', 'annotation reference',
].map((name) => STYLE_NAMES.indexOf(name));
const UNUSED = 0xff;

// Four lists with an entry for each style: names, characters, paragraphs, and which comes next and which is below.
export function readStyles2(data: Uint8Array | undefined, codepage: number): StyleHeads {
  const heads: (Head | undefined)[] = [];
  if (!data || data.length < 4) return { heads, fonts: [] };
  const reader = new Reader(data), builtIn = reader.u16(), used = new Set<string>();
  const list = (): (Uint8Array | undefined)[] => {
    const entries: (Uint8Array | undefined)[] = [], size = reader.left > 1 ? reader.u16() : 0, own = reader.sub(Math.min(reader.left, Math.max(0, size - 2)));
    while (own.left) {
      const length = own.u8();
      entries.push(length === UNUSED ? undefined : own.bytes(Math.min(length, own.left)));
    }
    return entries;
  };
  const names = list(), characters = list(), paragraphs = list();
  if (reader.left > 1) reader.skip(2);
  names.forEach((written, i) => {
    const index = (i - builtIn) & 0xff, next = reader.left ? reader.u8() : 0, base = reader.left ? reader.u8() : 0;
    if (!written) return;
    const number = index ? BUILT_IN[UNUSED - index] ?? -1 : NORMAL, name = STYLE_NAMES[number] ?? (decodeText(written, codepage) || `Style ${index}`), id = styleId(name, used);
    used.add(id);
    heads[index] = {
      id, number, base: base === NONE || (!index && !base) ? NO_BASE : base, next, link: 0,
      formatting: [(paragraphs[i] ?? new Uint8Array(HEAD)).subarray(HEAD - 2), characters[i] ?? new Uint8Array()],
      style: { type: 'paragraph', name, ...(number === NORMAL && { default: true }), ...(number < 0 && { custom: true }) },
    };
  });
  return { heads: Array.from(heads), fonts: [] };
}
const NO_BASE = 0xfff;

// ---- fonts ----

// The table as Word 6 has it, with a weight and the place of a second name.
export function upgradeFonts(data: Uint8Array): Uint8Array {
  const reader = new Reader(data).skip(Math.min(2, data.length)), to = new Bytes();
  to.u16(0);
  while (reader.left > 3) {
    const entry = reader.sub(Math.min(reader.u8(), reader.left)), family = entry.left ? entry.u8() : 0, charset = entry.left ? entry.u8() : 0;
    to.u8(entry.left + 5);
    to.u8(family);
    to.u16(400);
    to.u8(charset, 0);
    to.bytes(entry.bytes(entry.left));
  }
  return to.take();
}
