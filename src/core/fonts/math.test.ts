import { expect, test } from 'vitest';
import { mathForm, readMathTable } from './math.ts';

// Numbers of two bytes, and lists of them that others point to: an offset counts from the list that it stands in.
type Words = readonly (number | Words)[];
function table(root: Words): Uint8Array {
  const lists: { readonly words: Words; readonly at: number }[] = [], places = new Map<Words, number>();
  let length = 0;
  const place = (words: Words): void => {
    places.set(words, length);
    lists.push({ words, at: length });
    length += words.length * 2;
    for (const word of words) if (typeof word !== 'number') place(word);
  };
  place(root);
  const view = new DataView(new ArrayBuffer(length));
  for (const { words, at } of lists) words.forEach((word, i) => view.setUint16(at + 2 * i, (typeof word === 'number' ? word : places.get(word)! - at) & 0xffff));
  return new Uint8Array(view.buffer);
}

const covers = (...glyphs: number[]): Words => [1, glyphs.length, ...glyphs];
// Lengths stand with a table of adjustments for the screen, which nobody needs.
const lengths = (count: number): number[] => Array.from({ length: count }, (_, i) => [(i + 1) * 10, 0]).flat();
const constants: Words = [70, 50, 1500, 1200, ...lengths(51), 60];
const glyphs: Words = [
  [covers(3, 5), 2, 100, 0, -50, 0],       // how far they lean out
  [covers(3), 1, 250, 0],                  // where accents go
  covers(5),                               // as high as boxes
  [covers(3), 1, [1, 400, 0, 20, 0, -30, 0], 0, 0, 0],
];
const forms: Words = [
  30, covers(7), covers(8), 1, 1,
  [[0, 0, 2, 20, 0, 100, 600, 0, 21, 100, 0, 400, 1], 2, 7, 1000, 9, 1800],
  [0, 1, 8, 500],
];
const math = readMathTable(table([1, 0, constants, glyphs, forms]), 1000);

test('constants are in ems', () => {
  expect(math.constants).toMatchObject({ scriptScale: 0.7, scriptScriptScale: 0.5, displayOperatorMinHeight: 1.2, mathLeading: 0.01, axisHeight: 0.02,
    radicalKernAfterDegree: 0.51, radicalDegreeBottomRaise: 0.6 });
  expect(math.minConnectorOverlap).toBe(0.03);
});
test('what is known of single glyphs', () => {
  expect([3, 5, 6].map((glyph) => math.italicCorrection(glyph))).toEqual([0.1, -0.05, 0]);
  expect([3, 5].map((glyph) => math.accentAttachment(glyph))).toEqual([0.25, undefined]);
  expect([3, 5].map((glyph) => math.isExtended(glyph))).toEqual([false, true]);
});
test('the kern of a corner depends on the height', () => {
  expect([0.1, 0.4, 0.9].map((height) => math.kern(3, 'topRight', height))).toEqual([0.02, -0.03, -0.03]);
  expect(math.kern(3, 'topLeft', 0.1)).toBe(0);
});
test('larger forms, and the parts of those of any size', () => {
  expect(math.stretching(7, true)).toEqual({
    variants: [{ glyph: 7, size: 1 }, { glyph: 9, size: 1.8 }],
    parts: [{ glyph: 20, start: 0, end: 0.1, size: 0.6, extender: false }, { glyph: 21, start: 0.1, end: 0, size: 0.4, extender: true }],
  });
  expect(math.stretching(8, false)).toEqual({ variants: [{ glyph: 8, size: 0.5 }] });
  expect(math.stretching(8, true)).toBeUndefined();
});
test('forms of a letter by feature: one, or a choice', () => {
  const one = table([2, covers(3), 1, 30]), several = table([1, covers(3), 1, [2, 40, 41]]);
  const form = (data: Uint8Array, type: number, glyph: number, which?: number): number => {
    const features = new Map([['ssty', [0]]]), view = new DataView(data.buffer);
    return mathForm({ substitution: { table: { view, featuresFor: () => ({ features }), lookup: () => ({ type, subtables: [0] }) } } } as never, glyph, 'ssty', which);
  };
  expect([form(one, 1, 3), form(one, 1, 4)]).toEqual([30, 4]);
  expect([form(several, 3, 3), form(several, 3, 3, 1), form(several, 3, 3, 2)]).toEqual([40, 41, 41]);
});
test('a damaged table gives what it can', () => {
  const data = table([1, 0, constants, glyphs, forms]).slice(0, 240), cut = readMathTable(data, 1000);
  expect(cut.constants.axisHeight).toBe(0.02);
  expect(() => [cut.italicCorrection(5), cut.kern(3, 'topRight', 0), cut.stretching(7, true)]).not.toThrow();
  expect(() => readMathTable(data.slice(0, 40), 1000)).toThrow(RangeError);
});
