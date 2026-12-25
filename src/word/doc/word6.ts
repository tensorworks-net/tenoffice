// Word 6 and 95 say the same things as Word 97 in fewer bytes: codes of one byte, colors by number, characters of one
// byte. Their formatting is turned into Word 97's, so that everything after this knows only one kind.
import type { Dialect } from './characters.ts';
import type { Prl } from './sprm.ts';

type Upgrade = (value: Uint8Array) => readonly Prl[];

// How long the value is: a number of bytes, or `counted` if the first says so. Or the first two do: `word`, or `word + 1` if
// they say one more than there is. Then what it is in Word 97, nothing if it says nothing that we know what to do with.
type Size = number | 'counted' | 'word' | 'word + 1';
export type Entry = readonly [size: Size, ...codes: readonly number[]] | readonly [size: Size, upgrade: Upgrade];

export const prl = (code: number, ...value: readonly number[]): Prl => ({ code, value: Uint8Array.from(value) });
const word = (value: Uint8Array, at = 0): number => (value[at] ?? 0) | ((value[at + 1] ?? 0) << 8);
export const wide = (value: number): readonly [number, number] => [value & 255, (value >> 8) & 255];

// BRC: the width in 3 bits (6 and 7 are dots and dashes), the kind in 2, shadow, color in 5, space in 5.
export function upgradeBorder(bits: number): readonly [number, number, number, number] {
  const width = bits & 7, kind = (bits >> 3) & 3, isLine = width < 6;
  if (!width || !kind) return [0, 0, 0, 0];
  return [isLine ? width * 6 : 6, isLine ? kind : width === 6 ? 6 : 7, (bits >> 6) & 31, ((bits >> 11) & 31) | (bits & 0x20)];
}
const border = (code: number): Entry => [2, (value) => [{ code, value: Uint8Array.from(upgradeBorder(word(value))) }]];

// TDefTable: the edges, and then ten bytes for a cell where there are twenty now.
const CELL = 10;
export function defineTable(value: Uint8Array): readonly Prl[] {
  const count = value[0] ?? 0, from = 1 + 2 * (count + 1);
  if (value.length < from) return [];
  const result = new Uint8Array(from + count * 20);
  result.set(value.subarray(0, from));
  for (let i = 0; i < count; i++) {
    const cell = value.subarray(from + i * CELL, from + (i + 1) * CELL), to = from + i * 20;
    if (cell.length < CELL) return [{ code: 0xd608, value: result.subarray(0, to) }];
    // The first two bits: first of the merged cells, merged with the one before. Now they are one number, 2 and 1.
    result.set(wide(cell[0]! & 1 ? 2 : cell[0]! & 2 ? 1 : 0), to);
    for (let side = 0; side < 4; side++) result.set(upgradeBorder(word(cell, 2 + side * 2)), to + 4 + side * 4);
  }
  return [{ code: 0xd608, value: result }];
}

// A bit for each header and footer that a section has. In Word 97 they are all in the list, some empty.
export const HEADERS_THERE = 0x3014;

export const WORD_6: ReadonlyMap<number, Entry> = new Map<number, Entry>([
  // Paragraphs
  [2, [2, 0x4600]], [4, [1, 0x2602]], [5, [1, 0x2403]], [7, [1, 0x2405]], [8, [1, 0x2406]], [9, [1, 0x2407]],
  [12, ['counted', 0xc63e]], [13, [1, 0x2460]], [14, [1, 0x240c]], [15, ['counted', 0xc60d]], [16, [2, 0x840e]], [17, [2, 0x840f]], [18, [2, 0x4610]], [19, [2, 0x8411]],
  [20, [4, 0x6412]], [21, [2, 0xa413]], [22, [2, 0xa414]], [23, ['counted', 0xc615]], [24, [1, 0x2416]], [25, [1, 0x2417]], [26, [2, 0x8418]], [27, [2, 0x8419]], [28, [2, 0x841a]], [29, [1, 0x261b]],
  [37, [1, 0x2423]], [38, border(0x6424)], [39, border(0x6425)], [40, border(0x6426)], [41, border(0x6427)], [42, border(0x6428)], [43, border(0x6629)],
  [44, [1, 0x242a]], [45, [2, 0x442b]], [46, [2, 0x442c]], [47, [2, 0x442d]], [48, [2, 0x842e]], [49, [2, 0x842f]], [50, [1, 0x2430]], [51, [1, 0x2431]],
  // Characters
  [65, [1, 0x0800]], [66, [1, 0x0801]], [67, [1, 0x0802]], [68, ['counted', (value) => [prl(0x6a03, value[0] ?? 0, value[1] ?? 0, value[2] ?? 0, value[3] ?? 0)]]], [69, [2, 0x4804]], [70, [4, 0x6805]], [71, [1, 0x0806]],
  [74, ['counted', (value) => (value.length < 3 ? [] : [prl(0x6a09, value[0]!, value[1]!, value[2]!, 0xf0)])]], [75, [1, 0x080a]],
  [80, [2, 0x4a30]], [82, [0, 0x2a32]], [83, [0, 0x2a33]], [85, [1, 0x0835]], [86, [1, 0x0836]], [87, [1, 0x0837]], [88, [1, 0x0838]], [89, [1, 0x0839]], [90, [1, 0x083a]], [91, [1, 0x083b]], [92, [1, 0x083c]],
  [93, [2, 0x4a4f, 0x4a51]], [94, [1, 0x2a3e]], [96, [2, 0x8840]], [97, [2, 0x486d]], [98, [1, 0x2a42]], [99, [2, 0x4a43]],
  [101, [1, (value) => [prl(0x4845, ...wide((value[0]! << 24) >> 24))]]], [104, [1, 0x2a48]], [107, [2, 0x484b]], [117, [1, 0x0855]], [118, [1, 0x0856]],
  // The borders of pictures
  [121, border(0x6c02)], [122, border(0x6c03)], [123, border(0x6c04)], [124, border(0x6c05)],
  // Sections
  [131, [1, 0x3000]], [132, [1, 0x3001]], [136, [3, 0xf203]], [137, [3, 0xf204]], [138, [1, 0x3005]], [139, [1, 0x3006]], [140, [2, 0x5007]], [141, [2, 0x5008]], [142, [1, 0x3009]], [143, [1, 0x300a]],
  [144, [2, 0x500b]], [145, [2, 0x900c]], [146, [1, 0x300d]], [147, [1, 0x300e]], [148, [2, 0xb00f]], [149, [2, 0xb010]], [150, [1, 0x3011]], [151, [1, 0x3012]], [152, [1, 0x3013]], [153, [1, HEADERS_THERE]],
  [154, [2, 0x5015]], [155, [2, 0x9016]], [156, [2, 0xb017]], [157, [2, 0xb018]], [158, [1, 0x3019]], [159, [1, 0x301a]], [160, [2, 0x501b]], [161, [2, 0x501c]], [162, [1, 0x301d]],
  [164, [2, 0xb01f]], [165, [2, 0xb020]], [166, [2, 0xb021]], [167, [2, 0xb022]], [168, [2, 0x9023]], [169, [2, 0x9024]], [170, [2, 0xb025]], [171, [2, 0x5026]],
  // Tables
  [182, [2, 0x5400]], [183, [2, 0x9601]], [184, [2, 0x9602]], [185, [1, 0x3403]], [186, [1, 0x3404]],
  [187, [12, (value) => [prl(0xd605, ...[0, 1, 2, 3, 4, 5].flatMap((side) => upgradeBorder(word(value, side * 2))))]]],
  [189, [2, 0x9407]], [190, ['word + 1', defineTable]], [191, ['counted', 0xd609]],
  [193, [5, (value) => [prl(0xd620, value[0]!, value[1]!, value[2]!, ...upgradeBorder(word(value, 3)))]]],
  [194, [4, 0x7621]], [195, [2, 0x5622]], [196, [4, 0x7623]], [197, [2, 0x5624]], [198, [2, 0x5625]],
  // Nothing
  [3, ['counted']], [30, [2]], [31, [2]], [32, [2]], [33, [2]], [34, [2]], [35, [2]], [36, [2]], [52, ['counted']], [72, [2]], [73, [3]], [81, ['counted']], [95, [3]],
  [103, ['counted']], [105, ['counted']], [106, ['counted']], [108, ['counted']], [109, [2]], [111, [2]], [112, [2]], [113, [2]], [114, [2]], [115, [2]], [116, [2]],
  [120, ['counted']], [133, ['counted']], [188, ['word + 1']], [192, [4]], [199, [5]], [200, [4]],
  ...[6, 10, 11, 100, 102, 110, 119, 163].map((code): [number, Entry] => [code, [1]]),
]);
const CHANGE_TABS = 23;

export function upgradePrls(data: Uint8Array, codes = WORD_6): Prl[] {
  const prls: Prl[] = [];
  let at = 0;
  while (at < data.length) {
    const code = data[at++]!, entry = codes.get(code);
    if (!entry) break;                     // the rest cannot be made sense of
    const [kind, ...targets] = entry;
    let size: number;
    if (typeof kind === 'number') size = kind;
    else if (kind !== 'counted') {
      size = word(data, at) - (kind === 'word' ? 0 : 1);
      at += 2;
    } else {
      size = data[at++] ?? 0;
      if (code === CHANGE_TABS && size === 255) {
        const deleted = data[at] ?? 0;
        size = 2 + deleted * 4 + (data[at + 1 + deleted * 4] ?? 0) * 3;
      }
    }
    if (size < 0 || at + size > data.length) break;
    const value = data.subarray(at, at + size);
    at += size;
    for (const target of targets) prls.push(...(typeof target === 'function' ? target(value) : [{ code: target, value }]));
  }
  return prls;
}

export const WORD_95: Dialect = { prls: upgradePrls, characterPrls: upgradePrls, pageNumberSize: 2, heightSize: 6, paragraphHead: 2, sectionSize: 12, sectionHead: 2, rawText: true };
