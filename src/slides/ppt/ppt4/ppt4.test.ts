import { expect, test } from 'vitest';
import type { Warning } from '../../../core/document/document.ts';
import { concat } from '../../../core/ole/records.ts';
import { writeCfb } from '../../../core/package/cfb.ts';
import { plainText } from '../../../core/text/text.ts';
import { read } from '../read.ts';

// Writes numbers as Windows or as the Macintosh does, and what is packed in bits from the end where each begins.
interface Order {
  readonly isMac: boolean;
  u16(...values: readonly number[]): Uint8Array;
  u32(...values: readonly number[]): Uint8Array;
  bits(size: number, ...fields: readonly (readonly [width: number, value: number])[]): Uint8Array;
  point(x: number, y: number): Uint8Array;
}
function order(isMac: boolean): Order {
  const number = (size: number, value: number): Uint8Array => { const all = Uint8Array.from({ length: size }, (_, i) => Math.floor((value >>> 0) / 256 ** i) & 255); return isMac ? all.reverse() : all; };
  const several = (size: number) => (...values: readonly number[]): Uint8Array => concat(values.map((value) => number(size, value)));
  return {
    isMac, u16: several(2), u32: several(4), point: (x, y) => several(2)(...(isMac ? [y, x] : [x, y])),
    bits: (size, ...fields) => {
      let value = 0, at = 0;
      for (const [width, field] of fields) { value += field * 2 ** (isMac ? size * 8 - at - width : at); at += width; }
      return number(size, value);
    },
  };
}

const latin = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0));
const padded = (length: number, ...parts: readonly (readonly [at: number, data: Uint8Array])[]): Uint8Array => { const data = new Uint8Array(length); for (const [at, part] of parts) data.set(part, at); return data; };

const list = ({ u16 }: Order, size: number, items: readonly Uint8Array[]): Uint8Array => concat([padded(18, [6, u16(items.length)], [12, u16(size)]), ...items.map((item) => concat([u16(1), padded(size, [0, item])]))]);
const character = ({ u16 }: Order, size: number, style = 0, color = 1, raise = 0): Uint8Array => u16(0, size, style, color, raise, 0);
const paragraph = ({ u16, bits }: Order, level = 0, align = 0, bullet = 0): Uint8Array =>
  concat([bits(1, [2, bullet ? 1 : 0]), Uint8Array.of(255, bullet, 0), u16(0xffff, 100, 0, 0, level, align, 100, 20, 0, 0)]);

interface Text { readonly text: Uint8Array; readonly anchor?: number; readonly looks: readonly (readonly [number, Uint8Array])[]; readonly levels: readonly (readonly [number, Uint8Array])[] }
function writeText(to: Order, { text, anchor = 0, looks, levels }: Text): Uint8Array {
  const { u16, u32, bits } = to, runs = (size: number, all: readonly (readonly [number, Uint8Array])[]): Uint8Array =>
    concat([u16(size), u32(text.length), u16(size + 4), u32(all.length), ...all.flatMap(([length, look]) => [u32(length), look])]);
  const head = padded(58, [2, bits(2, [6, 0], [2, anchor])], [16, looks[0]![1]], [28, levels[0]![1]], [54, u32(text.length)]);
  return concat([head, text, new Uint8Array(text.length & 1), runs(12, looks), runs(24, levels)]);
}

interface Shape {
  readonly kind?: number; readonly fill?: number; readonly line?: number; readonly shadow?: number; readonly place?: number; readonly text?: boolean; readonly picture?: number; readonly extra?: boolean; readonly end?: boolean;
  readonly rect?: readonly [number, number, number, number]; readonly look?: readonly number[]; readonly last?: readonly [number, number];
}
const RECTANGLE = -3, LOOK = [1, 4, 0, 1, 1, 1, 0, 2]; // solid, in the scheme's color for it, with a thin black line and a gray shadow
const writeShape = ({ bits, point, u16 }: Order, { kind = 1, fill = 0, line = 0, shadow = 0, place = 0, text, picture = 0, extra, end, rect = [0, 0, 80, 40], look = [], last = [RECTANGLE, 0] }: Shape): Uint8Array => concat([
  bits(4, [3, kind], [3, fill], [4, line], [2, shadow], [3, place], [1, 0], [1, text ? 1 : 0], [1, picture ? 1 : 0], [1, extra ? 1 : 0], [1, 0], [1, end ? 1 : 0]), point(rect[0], rect[1]), point(rect[2], rect[3]),
  padded(12, [0, Uint8Array.from(LOOK, (value, i) => look[i] ?? value)]), u16(...last), u16(picture, 0),
]);
const writeGroup = ({ bits, u32 }: Order, first: number, last: number): Uint8Array => concat([bits(4, [3, 4]), new Uint8Array(20), u32(first, last)]);

interface Slide { readonly shapes: readonly Uint8Array[]; readonly onTop?: number; readonly title?: Text; readonly body?: Text; readonly others?: readonly Text[]; readonly extras?: Uint8Array; readonly points?: Uint8Array; readonly layout?: number; readonly places?: readonly [title: number, body: number] }

const COLORS = [[255, 255, 255], [0, 0, 0], [128, 128, 128], [0, 0, 128], [0, 128, 0], [1, 2, 3], [4, 5, 6], [7, 8, 9]] as const;
const color = ({ u16 }: Order, [red, green, blue]: readonly [number, number, number]): Uint8Array => u16(0, red * 257, green * 257, blue * 257);

interface Picture { readonly entry: readonly (readonly [at: number, data: Uint8Array])[]; readonly length: number; readonly data: Uint8Array }

function presentation(to: Order, slide: Slide, picture?: Picture, version = 4): Uint8Array {
  const { u16, u32, point, bits, isMac } = to, parts: Uint8Array[] = [new Uint8Array()], add = (part: Uint8Array): number => parts.push(part) - 1;
  const half = ({ shapes, onTop = shapes.length, title, body, others = [], extras = new Uint8Array(), points = new Uint8Array(), layout = 0, places = [NOWHERE, NOWHERE] }: Slide): number => {
    const own = [title, body].map((text) => text && writeText(to, text)), other = concat(others.map((text) => writeText(to, text))), from = 14 + other.length;
    const texts = concat([u32(own[0] ? from : 0, own[1] ? from + (own[0]?.length ?? 0) : 0), new Uint8Array(2), u32(from), other, ...own.flatMap((text) => text ?? [])]);
    return add(padded(38, [0, u32(add(texts), add(concat(shapes)))], [8, u16(shapes.length, onTop)], [14, u16(...places)], [18, bits(2, [1, 1], [1, 1])], [22, u16(layout)], [30, u32(add(extras), add(points))]));
  };
  const page = (slides: number, id = 0): number => add(padded(34, [8, u32(slides)], [24, u32(id)]));
  const listOf = (numbers: readonly number[]): number => add(list(to, 4, numbers.map((number) => u32(number))));
  const blank = { text: latin('Title'), anchor: 1, looks: [[5, character(to, 44, 0, 3)]], levels: [[5, paragraph(to, 0, 1)]] } as const;
  const pageNumber = page(half(slide), 256), slides = add(padded(10, [6, u32(add(concat([padded(16, [0, u16(1)]), padded(16, [12, u32(pageNumber)])])))]));
  const master = page(half({ shapes: [writeShape(to, { place: 1, text: true, rect: [-2448, -1776, 2448, -1056] })], title: blank }));
  const fonts = isMac ? listOf([add(u32(add(latin('\x05Arial'))))]) : add(list(to, 64, [padded(64, [18, latin('Arial')])]));
  const style = (size: number, align: number): Uint8Array => concat([u16(0, 0, 0), ...Array.from({ length: 5 }, () => character(to, size)), ...Array.from({ length: 5 }, (_, level) => padded(28, [0, paragraph(to, level, align)]))]);
  const pictures = picture ? [add(padded(picture.length, ...picture.entry, [20, u32(add(padded(60, [14, u16(100, 50)], [18, u32(add(picture.data))])))]))] : [];
  const document = padded(146, [8, point(-2880, -2160)], [12, point(2880, 2160)], [16, point(-2160, -2880)], [20, point(2160, 2880)],
    [34, u32(slides)], [42, u32(master)], [74, u32(add(padded(16, [0, u32(listOf([0, ...pictures]))])))], [78, u32(listOf([add(padded(26, [22, u16(576)]))]))],
    [82, u32(listOf([add(concat([new Uint8Array(version > 3 ? 54 : 30), ...COLORS.map((one) => color(to, one))]))]))],
    [86, u32(add(concat([u16(10), new Uint8Array(2), u32(add(concat([new Uint8Array(8), ...Array.from({ length: 10 }, () => color(to, [255, 0, 0]))])))])))],
    [94, u32(add(concat([new Uint8Array(12), style(44, 1), style(32, 0), style(12, 0), style(24, 0), style(24, 0)])))], [98, u32(fonts)]);
  add(document);
  let at = 24 + parts.length * 8;
  const table = parts.map((part) => { const entry = u32(part.length + 0x80000000, at); at += part.length; return entry; });
  return concat([padded(24, [0, u32(0x0baddeed, version, 24)], [12, u16(parts.length)], [22, u16(parts.length - 1)]), ...table, ...parts]);
}

const NOWHERE = 0xffff;
const file = (stream: Uint8Array): Uint8Array => writeCfb({ entries: [['PP40', stream]] });
const shapesOf = (to: Order, slide: Slide) => read(file(presentation(to, slide))).slides[0]!.shapes;
const WINDOWS = order(false), MAC = order(true);

test.each([['Windows', WINDOWS, 0xe9, 0x95], ['the Macintosh', MAC, 0x8e, 0xa5]] as const)('a slide from %s', (_, to, accented, bullet) => {
  const words = concat([latin('One\rTwo '), Uint8Array.of(accented)]);
  const body: Text = { text: words, looks: [[4, character(to, 32)], [5, character(to, 32, 1, 9)]], levels: [[4, paragraph(to)], [5, paragraph(to, 1, 2, bullet)]] };
  const { width, height, slides } = read(file(presentation(to, {
    title: { text: latin('Hello'), anchor: 1, looks: [[5, character(to, 44)]], levels: [[5, paragraph(to, 0, 1)]] }, body,
    shapes: [writeShape(to, { place: 1, text: true, rect: [-2448, -1776, 2448, -1056] }), writeShape(to, { place: 2, text: true, rect: [-2448, -912, 2448, 1680] }), writeShape(to, { fill: 1, line: 1, shadow: 1, last: [-1, 0] })],
  }))), [title, second, ellipse] = slides[0]!.shapes, text = second?.type === 'shape' ? second.text : undefined;
  expect([width, height, slides.length]).toEqual([720, 540, 1]);
  expect(title).toMatchObject({ placeholder: { type: 'title' }, frame: { x: 54, y: 48, width: 612, height: 90 }, text: { blocks: [{ content: [{ text: 'Hello' }] }] } });
  expect(second).toMatchObject({ placeholder: { type: 'body' } });
  expect(text && plainText(text)).toBe('One\nTwo é');
  expect(text?.blocks[1]).toMatchObject({ props: { level: 1, align: 'right', bullet: { text: '•' } }, content: [{ props: { bold: true, color: { rgb: 'FF0000' } } }] });
  expect(ellipse).toMatchObject({
    geometry: { preset: 'ellipse' }, frame: { x: 360, y: 270, width: 10, height: 5 }, fill: { type: 'solid', color: { theme: 'accent1' } }, line: { width: 0.75 }, effects: { outerShadow: {} },
  });
});

test.each([['Windows', WINDOWS], ['the Macintosh', MAC]] as const)('lines, groups, freeforms and arcs from %s', (_, to) => {
  const points = concat([to.u32(3), new Uint8Array(8), to.point(0, 0), to.point(160, 0), to.point(160, 80)]);
  const found = shapesOf(to, { points, onTop: 3, shapes: [
    writeGroup(to, 3, 4), writeShape(to, { kind: 2, line: 1, last: [0, 0] }), writeShape(to, { kind: 3, line: 1, rect: [0, 0, 160, 160], last: [0, 90 * 16] }),
    writeShape(to, { kind: 0, line: 5, end: true, rect: [400, 0, 0, 80] }), writeShape(to, { fill: 1, rect: [0, 80, 80, 160] }),
  ] });
  expect(found).toMatchObject([
    { type: 'group', children: [{ geometry: { preset: 'line' }, frame: { x: 360, y: 270, width: 50, height: 10, flipH: true }, line: { dash: 'dash', tail: { type: 'triangle' } } }, { frame: { x: 360, y: 280 } }] },
    { frame: { x: 360, y: 270, width: 20, height: 10 }, geometry: { custom: { paths: [{ commands: [['moveTo', 0, 0], ['lineTo', 16000, 0], ['lineTo', 16000, 8000]] }] } } }, { frame: { x: 360, y: 270, width: 20, height: 20 } },
  ]);
  expect(found).toHaveLength(3);
});

test('a shape that was turned is where it is seen, and its adjustment is that of later versions', () => {
  const arrow = 9 | (3 << 12), [down] = shapesOf(WINDOWS, { shapes: [writeShape(WINDOWS, { fill: 1, rect: [0, 0, 160, 400], last: [arrow, 10800] })] });
  expect(down).toMatchObject({ frame: { x: 345, y: 285, width: 50, height: 20, rotation: 90 } });
  expect(down?.type === 'shape' && down.geometry).toMatchObject({ preset: 'rightArrow', adjust: { adj2: 125000 } }); // half its length, by its height
});

test('shades begin with horizontal bands, and end black after seven steps', () => {
  const shade = (style: number, amount: number) => {
    const extras = padded(26, [10, WINDOWS.u16(amount)]), [found] = shapesOf(WINDOWS, { extras, shapes: [writeShape(WINDOWS, { fill: 4, extra: true, look: [style << 4, 9] })] });
    return found?.type === 'shape' ? found.fill : undefined;
  };
  expect(shade(1, -7)).toMatchObject({ type: 'gradient', angle: 90, stops: [{ color: { rgb: 'FF0000' } }, { color: { changes: [['gamma', 0], ['shade', 0], ['invGamma', 0]] } }] });
  expect(shade(2, 7)).toMatchObject({ type: 'gradient', angle: 0, stops: [{}, { color: { changes: [['gamma', 0], ['tint', 0], ['invGamma', 0]] } }] });
});

test('texts of shapes that are no places stand one after the other', () => {
  const said = (text: string): Text => ({ text: latin(text), looks: [[text.length, character(MAC, 24)]], levels: [[text.length, paragraph(MAC)]] });
  const found = shapesOf(MAC, { title: said('Title'), others: [said('one'), said('')], shapes: [writeShape(MAC, { text: true }), writeShape(MAC, { place: 1, text: true }), writeShape(MAC, { fill: 1, text: true }), writeShape(MAC, { text: true })] });
  expect(found.map((shape) => (shape.type === 'shape' && shape.text ? plainText(shape.text) : undefined))).toEqual(['one', 'Title', undefined, undefined]);
});

test('pictures, and the documents that they show', () => {
  const to = WINDOWS, data = concat([to.u16(1, 9, 0x300), to.u32(12), to.u16(0), to.u32(3), to.u16(0), to.u32(3), to.u16(0)]);
  const make = (picture: Partial<Picture>, order = to): Uint8Array => presentation(order, { shapes: [writeShape(order, { picture: 1 })] }, { length: 24, entry: [], data, ...picture });
  const plain = read(file(make({})));
  expect(plain.slides[0]!.shapes).toMatchObject([{ type: 'picture', frame: { x: 360, y: 270, width: 10, height: 5 } }]);
  expect(Object.values(plain.media)).toMatchObject([{ type: 'image/x-wmf' }]);
  const pict = concat([MAC.u16(16, 0, 0, 50, 100, 0x0011, 0x02ff, 0x00ff), new Uint8Array(4)]);
  expect(Object.values(read(file(make({ data: pict }, MAC))).media)).toMatchObject([{ type: 'image/x-pict' }]);
  const embedded = make({ length: 146, entry: [[0, to.u16(4)], [30, latin('Some.Program')], [62, latin('Thing')], [126, latin('Object1')]] }), warnings: Warning[] = [];
  const inside = writeCfb({ entries: [['PP40', embedded], ['Object1', { entries: [['CONTENTS', latin('inside')]] }]] });
  expect(read(inside).slides[0]!.shapes).toMatchObject([{ type: 'object', program: 'Some.Program', label: 'Thing' }]);
  expect(read(file(embedded), { onWarning: (warning) => warnings.push(warning) }).slides[0]!.shapes).toMatchObject([{ type: 'picture' }]);
  expect(warnings).toHaveLength(1);
});

test.each([['Windows', WINDOWS], ['the Macintosh', MAC]] as const)('PowerPoint 3 from %s has no container, and the page says which shapes are places', (_, to) => {
  const line = (text: string, size: number): Text => ({ text: latin(text), looks: [[text.length, character(to, size)]], levels: [[text.length, paragraph(to)]] });
  const old = (fill: number, dash: number, rest: Uint8Array): Uint8Array => concat([to.bits(4, [4, 1], [4, fill], [4, dash], [4, 0], [1, fill ? 0 : 1], [1, 0], [1, fill ? 1 : 0]), rest.subarray(4)]);
  const slide: Slide = {
    shapes: [old(3, 1, writeShape(to, { look: [21], rect: [0, 0, 80, 80] })), old(0, 0, writeShape(to, { rect: [-2448, -912, 2448, 1680] })), old(0, 0, writeShape(to, { rect: [-2448, -1776, 2448, -1056] }))],
    places: [2, 1], title: line('Hello', 44), body: line('World', 32),
  };
  const { slides, themes } = read(presentation(to, slide, undefined, 3)), [box, body, title] = slides[0]!.shapes;
  expect(box).toMatchObject({ fill: { type: 'pattern', preset: 'horzBrick' }, line: { width: 0.75 }, frame: { x: 360, y: 270, width: 10, height: 10 } });
  expect(title).toMatchObject({ placeholder: { type: 'title' }, text: { blocks: [{ content: [{ text: 'Hello' }] }] } });
  expect(body).toMatchObject({ placeholder: { type: 'body' }, text: { blocks: [{ content: [{ text: 'World' }] }] } });
  expect(Object.values(themes)[0]!.colors).toMatchObject({ lt1: { rgb: 'FFFFFF' }, dk1: { rgb: '000000' }, accent1: { rgb: '008000' } });
  expect(() => read(presentation(to, slide, undefined, 2))).toThrow('PowerPoint 2');
});

test('a group that holds itself, or a part that everything refers to, comes to an end', () => {
  const to = WINDOWS, shapes = [writeGroup(to, 1, 0xffffffff), writeGroup(to, 1, 2), writeGroup(to, 0, 2)];
  expect(shapesOf(to, { shapes })).toEqual([]);
});

test.each([['Windows', WINDOWS], ['the Macintosh', MAC]] as const)('any damage to a file from %s is a refusal or a warning', (_, to) => {
  const stream = presentation(to, { title: { text: latin('Hello'), looks: [[5, character(to, 44)]], levels: [[5, paragraph(to)]] }, shapes: [writeShape(to, { place: 1, text: true }), writeShape(to, { fill: 4, extra: true, line: 1 })], extras: new Uint8Array(26) });
  for (let at = 0; at < stream.length; at += 17) {
    const damaged = stream.slice();
    damaged[at] = 255 - damaged[at]!;
    try { read(file(damaged)); } catch (error) { expect((error as Error).name).toBe('DocumentError'); }
  }
  for (const length of [0, 3, 30, 200]) expect(() => read(file(stream.subarray(0, length)))).toThrow();
  const warnings: Warning[] = [];
  read(file(stream.subarray(0, stream.length - 40)), { onWarning: (warning) => warnings.push(warning) });
  expect(warnings).toEqual([{ message: 'The end of the file is missing' }]);
});
