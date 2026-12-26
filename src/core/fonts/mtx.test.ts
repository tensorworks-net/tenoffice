import { describe, expect, test } from 'vitest';
import { tinyTables, u16, u32 } from '../../../test/tiny-font.ts';
import { bytes, concat } from '../package/bytes.ts';
import { readFonts } from './files/index.ts';
import { unpackMtx } from './mtx.ts';
import { writeSfnt } from './sfnt.ts';

// ---- the other direction, as plainly as it can be written ----

interface Node { weight: number; symbol?: number; children?: [Node, Node] }

// All nodes in a row, the heaviest first; the first is the root.
class Tree {
  readonly nodes: Node[];
  constructor(count: number) {
    this.nodes = Array.from({ length: 2 * count - 1 }, (_, i): Node => ({ weight: 1, ...(i >= count - 1 && { symbol: i - count + 1 }) }));
    for (let i = count - 2; i >= 0; i--) {
      const [a, b] = [this.nodes[2 * i + 1]!, this.nodes[2 * i + 2]!];
      Object.assign(this.nodes[i]!, { children: [a, b], weight: a.weight + b.weight });
    }
  }
  count(symbol: number): void {
    let node: Node | undefined = this.nodes.find((one) => one.symbol === symbol)!;
    while (node) {
      const one: Node = node, first = this.nodes.findIndex(({ weight }) => weight === one.weight), at = this.nodes.indexOf(one);
      if (first < at) {
        const other = this.nodes[first]!, [of, ofOther] = [this.parent(one)!, this.parent(other)!];
        const [i, k] = [of.children!.indexOf(one), ofOther.children!.indexOf(other)];
        of.children![i] = other;
        ofOther.children![k] = one;
        [this.nodes[first], this.nodes[at]] = [one, other];
      }
      one.weight++;
      node = this.parent(one);
    }
  }
  parent(node: Node): Node | undefined { return this.nodes.find(({ children }) => children?.includes(node)); }
  code(symbol: number): string {
    let code = '', node = this.nodes.find((one) => one.symbol === symbol)!;
    for (let up = this.parent(node); up; up = this.parent(node)) { code = up.children!.indexOf(node) + code; node = up; }
    this.count(symbol);
    return code;
  }
}

type Item = number | 'back2' | { readonly length: number; readonly distance: number };
const binary = (value: number, digits: number): string => value.toString(2).padStart(digits, '0');

function pack(items: readonly Item[], size: number, runs = false): Uint8Array {
  let ranges = 1;
  while (8 ** ranges < size) ranges++;
  const near = 256 + 8 * ranges, symbols = new Tree(near + 3), lengths = new Tree(8), distances = new Tree(8);
  for (const tree of [lengths, distances]) for (let i = 0; i < 16; i++) tree.count(i % 8);
  for (const symbol of [256, 257, ...Array<number>(12).fill(near), ...Array<number>(6).fill(near + 1)]) symbols.count(symbol);
  let bits = (runs ? '1' : '0') + binary(size, 24);
  for (const item of items) {
    if (typeof item === 'number') { bits += symbols.code(item); continue; }
    if (item === 'back2') { bits += symbols.code(near); continue; }
    const steps = (item.length - (item.distance >= 512 ? 3 : 2)).toString(4), digits = (item.distance - 1).toString(8);
    for (const [i, digit] of [...steps].entries()) {
      const step = Number(digit) + (i < steps.length - 1 ? 4 : 0);
      bits += i ? lengths.code(step) : symbols.code(256 + 8 * (digits.length - 1) + step);
    }
    for (const digit of digits) bits += distances.code(Number(digit));
  }
  const data = Uint8Array.from(bits.match(/.{1,8}/g)!, (byte) => Number.parseInt(byte.padEnd(8, '0'), 2)), end = 10 + data.length;
  return concat([Uint8Array.of(3, 0, 0, 0, ...u32(end).slice(1), ...u32(end).slice(1)), data]);
}

// A font whose glyphs are 0: a triangle, 1: nothing, 2: one with a box that is larger than it is, 3: made of glyph 0.
const GLYPHS = [
  ...u16(1), 2, 0x00 | 1, 0x00 | 11, 0x80 | 124, 10, 20, ...u16(300, 1000), 3, 4, // (0, 10), (20, 10), off the curve (-280, -990)
  ...u16(0),
  ...u16(0x7fff, 1, -5, -6, 70, 80), 253, ...u16(1), 23, 87, 0x12, 0x34, 0x56, 0, 0,
  ...u16(-1, 1, 2, 3, 4, 0x0103, 0, 7, 8), 255, 1, 254, 2, 0,
];
function font(): Uint8Array {
  const tables = tinyTables(), maxp = tables.get('maxp')!;
  maxp.set(u16(4), 4);
  return writeSfnt(new Map([...tables, ['maxp', maxp], ['glyf', Uint8Array.from(GLYPHS)], ['loca', new Uint8Array()], ['fpgm', new Uint8Array(4)]]));
}

describe('MicroType Express', () => {
  const check = (packed: Uint8Array): void => {
    const tables = unpackMtx(packed), view = new DataView(tables.get('glyf')!.buffer), loca = new DataView(tables.get('loca')!.buffer);
    const box = (glyph: number): number[] => [0, 1, 2, 3, 4].map((i) => view.getInt16(loca.getUint32(4 * glyph) + 2 * i));
    expect([box(0), box(2), box(3)]).toEqual([[1, -280, -990, 20, 10], [1, -5, -6, 70, 80], [-1, 1, 2, 3, 4]]);
    expect(loca.getUint32(4)).toBe(loca.getUint32(8));
    expect([tables.has('fpgm'), tables.has('cmap')]).toEqual([false, true]);
    // moved to where 'hmtx' has them begin
    const [file] = readFonts(writeSfnt(tables)), points = (glyph: number) => file!.outline(glyph).flat().filter((one) => typeof one === 'number');
    expect(points(0)).toEqual(expect.arrayContaining([280, 10, 300, -990]));
    expect(points(3)).toEqual(expect.arrayContaining([6, 26, 18, -274, -982]));
  };
  test('byte for byte', () => { const data = font(); check(pack([...data], data.length)); });

  // Copies from near and far, of what there is before the beginning as well, and bytes that are two back.
  test('with copies', () => {
    const data = [...font()], items: Item[] = [];
    for (let at = 0; at < data.length;) {
      let best: Item | undefined, longest = 1;
      for (let from = at - 1; from >= 0; from--) {
        let length = 0;
        while (length < at - from && at + length < data.length && data[from + length] === data[at + length]) length++;
        const distance = at - from - length + 1;
        if (length > 1 && length >= longest && length >= (distance >= 512 ? 3 : 2)) { best = { length, distance }; longest = length; }
      }
      if (at % 5 === 0 && data[at - 2] === data[at]) { best = undefined; longest = 1; }
      if (best) items.push(best); else items.push(at > 1 && data[at - 2] === data[at] ? 'back2' : data[at]!);
      at += best ? longest : 1;
    }
    expect(items.some((item) => typeof item === 'object' && item.distance >= 512) && items.includes('back2')).toBe(true);
    check(pack(items, data.length));
  });
  test('with runs of a byte', () => {
    const data = font(), mark = 0xe7, out = [mark];
    for (let at = 0; at < data.length;) {
      let times = 1;
      while (times < 255 && data[at + times] === data[at]) times++;
      if (times > 3) out.push(mark, times, data[at]!); else for (let i = 0; i < times; i++) out.push(...(data[at] === mark ? [mark, 0] : [data[at]!]));
      at += times;
    }
    check(pack(out, out.length, true));
  });
  test('a glyph that says it has a program and has none', () => { // glyph 1249 of Ubuntu Mono
    const tables = tinyTables(), maxp = concat([tables.get('maxp')!.subarray(0, 6), new Uint8Array(26)]), triangle = GLYPHS.slice(0, GLYPHS.indexOf(3, 12) + 2);
    maxp.set(u16(3, 0, 2), 4);
    const glyphs = [...triangle, ...u16(-1, 1, 2, 3, 4, 0x0103, 0, 7, 8), ...triangle];
    const data = writeSfnt(new Map([...tables, ['maxp', maxp], ['glyf', Uint8Array.from(glyphs)], ['loca', new Uint8Array()]]));
    const unpacked = unpackMtx(pack([...data], data.length)), loca = new DataView(unpacked.get('loca')!.buffer), glyf = unpacked.get('glyf')!;
    const at = (glyph: number): number[] => [...glyf.subarray(loca.getUint32(4 * glyph), loca.getUint32(4 * glyph + 4))];
    expect(at(2)).toEqual(at(0));
    expect(at(0).length).toBeGreaterThan(20);
  });
  test('outlines of the other kind stay as they are', () => {
    const cff = Uint8Array.of(1, 0, 4, 1), file = writeSfnt(new Map([['CFF ', cff], ['head', new Uint8Array(54)]]), 0x4f54544f);
    expect([...unpackMtx(pack([...file], file.length)).get('CFF ')!]).toEqual([...cff]);
  });
  test('damaged ones are refused', () => {
    const data = font(), good = pack([...data], data.length);
    for (const bad of [good.subarray(0, 40), good.subarray(0, 9), pack([{ length: 9000, distance: 9 }], 9000), pack([1, 2, 3], 3),
      concat([bytes('u1', 3, 0, 0, 0, 255, 255, 255, 0, 0, 0), good])]) expect(() => unpackMtx(bad)).toThrow(RangeError);
  });
});
