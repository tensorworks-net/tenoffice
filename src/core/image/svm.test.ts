import { expect, test } from 'vitest';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import { zlib } from '../package/deflate.ts';
import type { GradientPaint, ImageItem, Item, PathItem, TextItem } from '../paint/scene.ts';
import type { RawPicture } from './recorder.ts';
import { sniff } from './sniff.ts';
import { playSvm } from './svm.ts';
import { dib, drawn, flat, little, u16, u32, u8, wide, type Part } from './testing.ts';

// What has a version and a length.
const versioned = (version: number, ...parts: Part[]): Uint8Array => {
  const data = little(...parts);
  return little(u16(version), u32(data.length), data);
};
type Instruction = readonly [type: number, version: number, ...parts: Part[]];
const POINT = 8, RELATIVE = 13;
const mapping = (unit: number, x = 0, y = 0, scale = 1): Part => versioned(1, u16(unit), u32(x, y, scale, 1, scale, 1), u8(x || y || scale !== 1 ? 0 : 1));
// A file of 100 by 100 points, which are its units.
const svm = (...records: Instruction[]): Uint8Array =>
  little('VCLMTF', versioned(1, u32(0), mapping(POINT), u32(100, 100, records.length)), ...records.map(([type, version, ...parts]) => little(u16(type), versioned(version, ...parts))));
const play = (...records: Instruction[]): RawPicture => playSvm(svm(...records), fixedFonts());
const items = (...records: Instruction[]): Item[] => flat(play(...records).scene);

const RED = 0xff0000, BLUE = 0x0000ff;
const lineColor = (color: number | undefined): Instruction => [132, 1, u32(color ?? 0), u8(color === undefined ? 0 : 1)];
const fillColor = (color: number | undefined): Instruction => [133, 1, u32(color ?? 0), u8(color === undefined ? 0 : 1)];
const rect: Instruction = [103, 1, u32(10, 20, 30, 40)];
const text = (value: string): Part => little(u16(value.length), value);
const font = (height: number, { angle = 0, weight = 5, width = 0, charset = 1 } = {}): Instruction =>
  [138, 1, versioned(1, text('Arial'), text(''), u32(width, height), u16(charset, 0, 0, weight, 0, 0, 0, 0, 0, angle), u8(0, 0, 0, 0))];

test('its size is in units of its own', () => {
  const file = little('VCLMTF', versioned(1, u32(0), mapping(0), u32(2540, 1270, 0)));
  expect(playSvm(file, fixedFonts())).toMatchObject({ width: 72, height: 36, scene: [] });
  expect(sniff(file)).toMatchObject({ type: 'image/x-svm', width: 96, height: 48 });
});

test('an origin of the whole is where its corner is, one inside moves the zero point', () => {
  const file = little('VCLMTF', versioned(1, u32(0), mapping(POINT, 10, 20), u32(100, 100, 3)), u16(103), versioned(1, u32(10, 20, 30, 40)),
    u16(137), versioned(1, mapping(POINT, 10, 20)), u16(103), versioned(1, u32(10, 20, 30, 40)));
  expect(flat(playSvm(file, fixedFonts()).scene).map(drawn)).toEqual(['M0 0 L20 0 L20 20 L0 20 Z', 'M20 40 L40 40 L40 60 L20 60 Z']);
});

test('shapes have an outline as thin as can be, and what was saved comes back', () => {
  const [first, second, third] = items(lineColor(RED), fillColor(BLUE), rect, [139, 1, u16(2)], fillColor(undefined), lineColor(undefined), lineColor(BLUE), rect, [140, 1], rect) as PathItem[];
  expect(drawn(first)).toBe('M10 20 L30 20 L30 40 L10 40 Z');
  expect(first).toMatchObject({ fill: { color: [0, 0, 255, 1] }, stroke: { width: 0, paint: { color: [255, 0, 0, 1] } } });
  expect(second).toMatchObject({ stroke: { paint: { color: [0, 0, 255, 1] } } });
  expect(second!.fill).toBeUndefined();
  expect(third).toMatchObject({ fill: { color: [0, 0, 255, 1] }, stroke: { paint: { color: [0, 0, 255, 1] } } }); // only the fill was saved
});

test('curves replace the straight lines before them', () => {
  const straight = u16(3), points = u32(0, 0, 9, 0, 9, 9), curve = versioned(1, u16(4), u32(0, 0, 5, 0, 9, 4, 9, 9), u8(1, 0, 2, 2, 0));
  expect(items([110, 2, straight, points, u8(1), curve], [111, 2, u16(1), straight, points, u16(1, 0), curve]).map(drawn)).toEqual(['M0 0 C5 0 9 4 9 9 Z', 'M0 0 C5 0 9 4 9 9 Z']);
});

test('lines with a width and dashes', () => {
  const SOLID = 1, DASHED = 2, line = (style: number) => versioned(4, u16(style), u32(3), u16(1), u32(8), u16(2), u32(1, 2), u16(2, 1));
  const path = [u16(2), u32(0, 0, 50, 0)];
  const [solid, dashed] = items([109, 2, ...path, line(SOLID)], [109, 2, ...path, line(DASHED)], [109, 2, ...path, line(0)]) as PathItem[];
  expect(solid!.stroke).toMatchObject({ width: 3, join: 'miter', cap: 'round' });
  expect(solid!.stroke!.dash).toBeUndefined();
  expect(dashed!.stroke!.dash).toEqual([8, 2, 1, 2, 1, 2]);
});

test('text is a part of a string, in Unicode where there is one, with the place where each character ends', () => {
  const [plain, spread] = items(font(10), [136, 1, u16(1)], [112, 2, u32(5, 50), text('?ab?'), u16(1, 2), u16(4), wide('xäby')],
    [113, 1, u32(5, 60), text('ab'), u16(0, 2), u32(2, 30, 40)], [134, 1, u32(RED)]) as TextItem[];
  expect(plain).toMatchObject({ text: 'äb', x: 5, y: 50, font: { family: 'Arial', size: 10 } });
  expect([spread!.x, (spread as TextItem).text]).toEqual([5, 'ab']);
  expect(spread!.width).toBeGreaterThan(plain!.width * 2);
});

test('text in the character set of a file that calls it Unicode', () => {
  expect(items(font(10, { charset: 0xffff }), [112, 1, u32(5, 50), u32(2), wide('жю'), u16(0, 2)])).toMatchObject([{ text: 'жю' }]);
});

test('text that is turned, and hangs from its place', () => {
  const [group] = play(font(10, { angle: 900, weight: 8 }), [112, 1, u32(50, 60), text('ab'), u16(0, 2)]).scene as [Item & { type: 'group' }];
  expect(group.transform!.map(Math.round)).toEqual([0, -1, 1, 0, 50, 60]);
  expect(group.items[0]).toMatchObject({ x: 0, y: 8, font: { bold: true } });
});

test('the width of letters: of the average one in files from Windows, to the height in others', () => {
  const scaleOf = (width: number, charset: number) => (items(font(10, { width, charset }), [112, 1, u32(5, 50), ...(charset === 1 ? [text('ab')] : [u32(2), wide('ab')]), u16(0, 2)])[0] as TextItem).scale ?? 1;
  expect(scaleOf(10, 1)).toBe(1);
  expect(scaleOf(5, 0xffff)).toBe(0.5);
  expect(scaleOf(8, 0xffff)).toBe(0.8);
  expect((items(font(0, { width: 5, charset: 0xffff }), [112, 1, u32(5, 50), u32(2), wide('ab'), u16(0, 2)])[0] as TextItem).scale).toBeLessThan(1); // no height to compare with
});

test('a mapping that counts from the one before', () => {
  expect(items([137, 1, mapping(RELATIVE, 5, 5, 2)], [137, 1, mapping(RELATIVE, 1, 0)], rect).map(drawn)).toEqual(['M32 50 L72 50 L72 90 L32 90 Z']);
});

test('clips are narrowed and moved', () => {
  const band = versioned(1, u16(1, 3, 0), u32(0, 50), u16(1), u32(0, 20), u16(1), u32(60, 80), u16(2));
  const { scene } = play([128, 1, band, u8(1)], rect, [131, 1, u32(1, 2)], [129, 1, u32(0, 0, 70, 70)], rect, [128, 1, band, u8(0)], rect);
  const clip = (item: Item) => (item.type === 'group' && item.clip ? drawn({ type: 'path', path: item.clip }) : '');
  expect(scene.map(clip)).toEqual(['M0 0 L20 0 L20 50 L0 50 Z M60 0 L80 0 L80 50 L60 50 Z', 'M1 2 L21 2 L21 52 L1 52 Z M61 2 L81 2 L81 52 L61 52 Z', '']);
  expect(clip((scene[1] as Item & { type: 'group' }).items[0]!)).toBe('M0 0 L70 0 L70 70 L0 70 Z');
});

const pixelsOf = ({ media, scene }: RawPicture): number[] => [...media[(flat(scene)[0] as ImageItem).image]!.data];

test('bitmaps whose pixels are compressed, with a second one for the holes', () => {
  const file = (depth: number, palette: number[], bits: number[]): Part => {
    const plain = little('BM', u32(0, 0, 54 + palette.length * 4), dib(2, 1, depth, palette, bits)), header = plain.slice(0, 54), body = plain.slice(54), packed = zlib(body);
    header.set(little(u32(0x01004453)), 30);
    return little(header, u32(packed.length, body.length, 0), packed);
  };
  const picture = play([120, 1, file(24, [], [1, 2, 3, 4, 5, 6, 0, 0]), u32(0x25091962, 0xacb20201), u8(2), file(8, [0, 0xffffff], [0, 1, 0, 0]), u32(10, 20, 30, 40)]);
  expect(flat(picture.scene)).toMatchObject([{ type: 'image', bounds: { x: 10, y: 20, width: 30, height: 40 } }]);
  expect(pixelsOf(picture)).toEqual([3, 2, 1, 255, 6, 5, 4, 0]);
});

test('a bitmap that is not compressed ends where its header says, and a part of it is shown', () => {
  const file = little('BM', u32(0, 0, 54), dib(2, 1, 24, [], [1, 2, 3, 4, 5, 6, 0, 0]));
  expect(items([118, 1, file, u32(0, 0, 50, 50), u32(1, 0, 1, 1)])).toMatchObject([{ bounds: { width: 50, height: 50 }, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } }]);
});

// From red, by its parts, to red, by its number, but only half as bright.
const gradient = (style: number, angle = 0, border = 0): Part => versioned(1, u16(style, 0x8000, 0xffff, 0, 0, 12, angle, border, 50, 50, 100, 50, 0));
const box = u32(0, 0, 100, 100);

test('gradients run down, or from the outside to the middle', () => {
  const [linear, axial, radial] = items([125, 1, box, gradient(0, 900, 20)], [125, 1, box, gradient(1)], [125, 1, box, gradient(2)]) as PathItem[];
  const RED = [255, 0, 0, 1], DARK = [127.5, 0, 0, 1];
  expect(linear!.fill).toMatchObject({ type: 'linear', stops: [{ at: 0.2, color: RED }, { at: 1, color: DARK }] });
  expect((linear!.fill as GradientPaint & { type: 'linear' }).from.map(Math.round)).toEqual([0, 50]); // turned counterclockwise: to the right
  expect(axial!.fill).toMatchObject({ stops: [{ color: DARK }, { at: 0.5, color: RED }, { color: DARK }] });
  expect(radial!.fill).toMatchObject({ type: 'radial', center: [50, 50], stops: [{ at: 0, color: DARK }, { at: 1, color: RED }] });
});

test('a gradient that is drawn a second time, in steps, is drawn once', () => {
  const comment = (value: string): Instruction => [512, 1, text(value), u32(0, 0)];
  const found = items(comment('XGRAD_SEQ_BEGIN'), [148, 1, u16(1, 3), u32(0, 0, 9, 0, 9, 9), gradient(0)], rect, rect, comment('XGRAD_SEQ_END'), rect);
  expect(found.map(drawn)).toEqual(['M0 0 L9 0 L9 9 Z', 'M10 20 L30 20 L30 40 L10 40 Z']);
});

test('what is half transparent, and a file inside of the file that fades', () => {
  const inner = svm(fillColor(BLUE), rect), fade = versioned(1, u16(0, 0x8000, 0x8000, 0x8000, 0x8000, 0x8000, 0x8000, 0x8000, 0x8000, 0, 0, 50, 50, 100, 100, 0));
  const { scene } = play(lineColor(undefined), fillColor(RED), [142, 1, u16(1, 3), u32(0, 0, 9, 0, 9, 9), u16(25)], [147, 1, inner, u32(50, 0, 50, 50), fade]);
  expect(scene[0]).toMatchObject({ fill: { color: [255, 0, 0, 0.75] } });
  expect(scene[1]).toMatchObject({ transform: [0.5, 0, 0, 0.5, 50, 0], items: [{ fill: { color: [0, 0, 255, 1] } }] });
  expect((scene[1] as Item & { type: 'group' }).opacity).toBeCloseTo(0.5, 2);
});

test('an EPS file is shown by the drawing that comes with it', () => {
  const link = versioned(1, u16(0), u32(4, 0));
  expect(play([143, 1, link, '%!PS', u32(10, 0, 50, 50), svm(rect)]).scene).toMatchObject([{ transform: [0.5, 0, 0, 0.5, 10, 0] }]);
});

test('a record that is damaged or not known is passed over', () => {
  expect(items([110, 1, u16(500), u32(1, 2)], [999, 1, u32(1)], rect).map(drawn)).toEqual(['M10 20 L30 20 L30 40 L10 40 Z']);
});
