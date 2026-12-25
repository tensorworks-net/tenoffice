// Every reader, with files that were damaged in many ways: they may give nothing, but have to come to an end.
import { expect, test } from 'vitest';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import type { Scene } from '../paint/scene.ts';
import { toDisplayable } from './displayable.ts';
import type { Picture } from './recorder.ts';
import { big, dib, emf, emfPlus, f32, little, u16, u32, u8, wmf } from './testing.ts';

const SAMPLES: Readonly<Record<string, Uint8Array>> = {
  emf: emf([43, u32(0, 0, 9, 9)], [3, u32(0, 0, 9, 9, 3, 0, 0, 5, 5, 9, 9)], [59], [27, u32(0, 0)], [54, u32(9, 9)], [60], [62, u32(0, 0, 9, 9)],
    [81, u32(0, 0, 9, 9, 0, 0, 0, 0, 1, 1, 80, 40, 120, 4, 0, 0xcc0020, 9, 9), dib(1, 1, 24, [], [1, 2, 3, 0])]),
  plus: emfPlus([8, 0x100, u32(0xdbc01002, 0, 0xffff0000)], [8, 0x302, u32(0xdbc01002, 3, 0x4000), u16(0, 0, 9, 9, 5, 5), u8(0, 1, 0x81)], [0x14, 2, u32(0)], [0x0a, 0x8000, u32(0xffff0000, 1), f32(0, 0, 9, 9)],
    [0x32, 0, f32(0, 0, 9, 9)], [0x25, 0, u32(0)], [0x26, 0, u32(0)]),
  wmf: wmf([0x2fc, u16(0), u32(255), u16(0)], [0x12d, u16(0)], [0x41b, u16(9, 9, 0, 0)], [0x324, u16(3, 0, 0, 9, 9, 0, 9)], [0x521, u16(2), 'ab', u16(5, 5)], [0xf43, u32(0xcc0020), u16(0, 1, 1, 0, 0, 9, 9, 0, 0), dib(1, 1, 24, [], [1, 2, 3, 0])]),
  pict: big(u16(0, 0, 0, 100, 100, 0x0011, 0x02ff, 0x0c00), new Uint8Array(24), u16(0x31, 0, 0, 9, 9, 0x71, 22, 0, 0, 9, 9, 0, 0, 0, 9, 9, 9, 0x90, 2, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 9, 9, 0, 0x4000, 0xff)),
  svm: little('VCLMTF', u16(1), u32(56), u32(0), u16(1), u32(27), u16(0), u32(0, 0, 1, 1, 1, 1), u8(1), u32(999, 999, 4), u16(110, 2), u32(27), u16(3), u32(0, 0, 9, 0, 9, 9), u8(0),
    u16(125, 1), u32(46), u32(0, 0, 9, 9), u16(1), u32(24), u16(2, 1, 2, 3, 4, 50, 50, 100, 100, 0, 0, 0), u16(128, 1), u32(37), u16(1), u32(30), u16(1, 3, 0), u32(0, 50), u16(1), u32(0, 20), u16(2, 0, 0, 0), u8(1),
    u16(117, 1), u32(74), 'BM', u32(0, 0, 54), dib(1, 1, 24, [], [1, 2, 3, 0]), u32(0, 0, 9, 9)),
  tiff: little('II', u16(42), u32(8), u16(7), u16(256, 3), u32(1, 9), u16(257, 3), u32(1, 9), u16(258, 3), u32(1, 1), u16(259, 3), u32(1, 4), u16(262, 3), u32(1, 1), u16(273, 4), u32(1, 98), u16(279, 4), u32(1, 9), u32(0), u8(0x26, 0xa0, 0x55, 9, 8, 7, 6, 5, 4)),
  pcx: little(u8(10, 5, 1, 8), u16(0, 0, 8, 8, 72, 72), new Uint8Array(48), u8(0, 3), u16(10), new Uint8Array(60), u8(0xc5, 1, 0xff, 2, 3, 4)),
  tga: little(u8(0, 0, 10), new Uint8Array(5), u16(0, 0, 9, 9), u8(24, 0), u8(0x88, 1, 2, 3, 3, 1, 2, 3, 4, 5, 6, 7, 8, 9)),
  bmp: little('BM', u32(0, 0, 54), dib(9, 9, 8, [], [9, 1, 0, 2, 1, 1, 0, 5, 1, 2, 3, 4, 5, 0, 0, 1], 1)),
};

// Always the same numbers, so that what fails fails again.
function* random(seed: number): Generator<number> {
  for (;;) yield (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8;
}

// A second or two on a computer that has nothing else to do.
const LIMIT = { timeout: 60_000 };

test.for(Object.keys(SAMPLES))('%s', LIMIT, async (kind) => {
  const sample = SAMPLES[kind]!, numbers = random(1), next = () => numbers.next().value as number, fonts = fixedFonts();
  expect(await toDisplayable({ type: '', data: sample }, fonts)).toBeDefined();
  for (let i = 0; i < 150; i++) {
    const data = Uint8Array.from(sample);
    for (let count = 1 + (next() % 4); count; count--) data[next() % data.length] = [0, 0xff, 0x7f, 0x80, next()][next() % 5]!;
    await toDisplayable({ type: '', data: next() % 4 ? data : data.subarray(0, next() % data.length) }, fonts);
  }
});

// Something large that short records ask for again and again. All are some hundred kilobytes.
const many = <T>(count: number, make: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => make(i));
const zigzag = many(60_000, (i) => i % 100);
const AGAIN: Readonly<Record<string, () => Uint8Array>> = {
  'a path': () => emfPlus([8, 0x300, u32(0xdbc01002, 30_000, 0x4000), u16(...zigzag), new Uint8Array(30_000).fill(1)], ...many(10_000, () => [0x14, 0x8000, u32(0xffff0000)] as const)),
  'a region': () => wmf([0x6ff, u16(0, 6, 0, 0, 0, 1, 0, 0, 0, 99, 99, 60_000, 0, 9), u16(...zigzag), u16(60_000)], ...many(10_000, () => [0x12c, u16(0)] as const)),
  'an inverted region': () => wmf([0x6ff, u16(0, 6, 0, 0, 0, 1, 0, 0, 0, 99, 99, 60_000, 0, 9), u16(...zigzag), u16(60_000)], ...many(10_000, () => [0x12a, u16(0)] as const)),
  'a clip that grows': () => emf(...many(10_000, (i) => [29, u32(i, i, i + 5, i + 7)] as const)),
  'a polygon': () => big(u16(0, 0, 0, 100, 100, 0x0011, 0x02ff, 0x0c00), new Uint8Array(24), u16(0x71, 60_010, 0, 0, 99, 99, ...zigzag.slice(0, 30_000)), u16(...many(50_000, () => 0x79)), u16(0xff)),
  'a bitmap': () => emf([81, u32(0, 0, 9, 9, 0, 0, 0, 0, 2048, 1024, 80, 40, 120, 262_144, 0, 0x660046, 9, 9), dib(2048, 1024, 1, [0, 0xffffff], many(262_144, (i) => i & 255))],
    ...many(5000, () => [76, u32(0, 0, 9, 9, 0, 0, 9, 9, 0x5a0049), new Uint8Array(60)] as const)),
  'a text': () => emf([96, u32(0, 0, 0, 0, 1, 0, 0, 5000), ...many(5000, () => u32(0, 0, 50_000, 200_032 + 8, 0, 0, 0, 0, 0, 0)), new Uint8Array(50_000).fill(65)]),
  'a metafile': () => {
    const inner = emf(...many(5000, () => [43, u32(0, 0, 9, 9)] as const));
    return emfPlus([8, 0x500, u32(0xdbc01002, 2, 3, inner.length), inner], ...many(10_000, () => [0x1a, 0, u32(0, 2), f32(0, 0, 100, 100, 0, 0, 100, 100)] as const));
  },
};

const commands = (scene: Scene): number => scene.reduce((sum, item) => sum + (item.type === 'group' ? commands(item.items) : item.type === 'path' ? item.path.length : 1), 0);

test.for(Object.keys(AGAIN))('%s used again', LIMIT, async (what) => {
  const data = AGAIN[what]!(), shown = await toDisplayable({ type: '', data }, fixedFonts()) as Picture;
  expect(commands(shown.scene)).toBeLessThan(2 * ((1 << 20) + data.length));
});
