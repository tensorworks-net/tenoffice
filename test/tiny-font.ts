// A small font made here, with one of everything, for tests.
import { writeSfnt } from '../src/core/fonts/subset.ts';

// Numbers and names as they are in the file.
export const u16 = (...values: number[]): number[] => values.flatMap((value) => [(value >> 8) & 255, value & 255]);
export const u32 = (...values: number[]): number[] => values.flatMap((value) => u16(value >>> 16, value & 0xffff));
export const tag = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));

// Glyphs: 0 missing, 1 space, 2 A (a square), 3 V (a curve), 4 f, 5 i, 6 fi, 7 Á (made of A and 8), 8 an accent
const ADVANCES = [500, 250, 700, 700, 300, 200, 480, 700, 0];
const square = (x: number, y: number, size: number): number[] => [
  ...u16(1, x, y, x + size, y + size), ...u16(3), ...u16(0), 1, 1, 1, 1, ...u16(x, size, 0, -size), ...u16(y, 0, size, 0),
];
const curve = [...u16(1, 0, 0, 100, 100), ...u16(2), ...u16(0), 1, 0, 1, ...u16(0, 50, 50), ...u16(0, 100, -100)];
const composite = [...u16(-1, 10, 0, 610, 650), ...u16(0x0023, 2, 0, 0), ...u16(0x0003, 8, 100, 600)];

export interface TinyFont {
  readonly family?: string;
  readonly wider?: number;                 // how much wider its letters are than usual
  readonly rights?: number;                // fsType
}

export const tinyFont = (options?: TinyFont): Uint8Array<ArrayBuffer> => writeSfnt(tinyTables(options));

export function tinyTables({ family: name = 'Tiny', wider = 0, rights }: TinyFont = {}): Map<string, Uint8Array> {
  const glyphs = [square(0, 0, 400), [], square(10, 0, 600), curve, square(0, 0, 100), square(0, 0, 90), square(0, 0, 80),
    composite, square(0, 0, 50)].map((glyph) =>
    (glyph.length % 4 ? [...glyph, ...new Array<number>(4 - (glyph.length % 4)).fill(0)] : glyph));
  const offsets = [0];
  for (const glyph of glyphs) offsets.push(offsets.at(-1)! + glyph.length);
  const codes = [[0x20, 1], [0x41, 2], [0x56, 3], [0x66, 4], [0x69, 5], [0xc1, 7]] as const, count = codes.length + 1;
  const cmap4 = [...u16(4, 16 + 8 * count, 0, 2 * count, 0, 0, 0), ...codes.flatMap(([code]) => u16(code)), ...u16(0xffff),
    ...u16(0), ...codes.flatMap(([code]) => u16(code)), ...u16(0xffff), ...codes.flatMap(([code, glyph]) => u16(glyph - code)),
    ...u16(1), ...u16(...new Array<number>(count).fill(0))];
  const names = [1, 4, 6].flatMap((id, i) => u16(3, 1, 0x409, id, 2 * name.length, i * 0));
  const liga = [...u32(0x00010000), ...u16(10, 30, 44), ...u16(1), ...tag('latn'), ...u16(8), ...u16(4, 0), ...u16(0, 0xffff, 1, 0),
    ...u16(1), ...tag('liga'), ...u16(8), ...u16(0, 1, 0),
    ...u16(1, 4), ...u16(4, 0, 1, 8), ...u16(1, 8, 1, 14), ...u16(1, 1, 4), ...u16(1, 4), ...u16(6, 2, 5)];
  const data: Record<string, number[]> = {
    head: [...u32(0x00010000, 0, 0, 0x5f0f3cf5), ...u16(0, 1000), ...new Array<number>(16).fill(0),
      ...u16(0, 0, 700, 700, 0, 8, 2, 1, 0)],
    hhea: [...u32(0x00010000), ...u16(750, -250, 220), ...new Array<number>(24).fill(0), ...u16(ADVANCES.length)],
    maxp: [...u32(0x00010000), ...u16(ADVANCES.length), ...new Array<number>(26).fill(0)],
    hmtx: ADVANCES.flatMap((advance, i) => u16(advance && advance + wider, i === 2 || i === 7 ? 10 : 0)),
    cmap: [...u16(0, 1, 3, 1), ...u32(12), ...cmap4],
    name: [...u16(0, 3, 6 + 36), ...names, ...[...name].flatMap((char) => u16(char.charCodeAt(0)))],
    kern: [...u16(0, 1), ...u16(0, 20, 1), ...u16(1, 6, 0, 0), ...u16(2, 3, -80)],
    GSUB: liga, glyf: glyphs.flat(), loca: u32(...offsets),
    ...(rights !== undefined && { 'OS/2': [...u16(0, 500, 400, 5, rights), ...new Array<number>(68).fill(0)] }),
  };
  return new Map(Object.entries(data).map(([key, bytes]) => [key, Uint8Array.from(bytes)]));
}
