import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { tinyFont } from '../../../../test/tiny-font.ts';
import { fromBase64 } from '../../base64.ts';
import type { Rgba } from '../../color.ts';
import { fileFonts, readFonts } from '../../fonts/files/index.ts';
import { decodePng, readPng } from '../../image/png.ts';
import { type Item, type Page, type Scene, rectPath, solid, type TextItem } from '../scene.ts';
import { around, only, pictureOf, type PictureOptions, svgOf } from './index.ts';
import { replaced } from './replaced.ts';

const RED: Rgba = [255, 0, 0, 1], BLACK: Rgba = [0, 0, 0, 1];
const newCanvas = (width: number, height: number): OffscreenCanvas => createCanvas(width, height) as unknown as OffscreenCanvas;
const box = (x: number, source?: unknown): Item => ({ type: 'path', path: rectPath({ x, y: 10, width: 10, height: 10 }), fill: solid(RED), source });
const page = (scene: Scene, width = 72, height = 36): Page => ({ width, height, scene });
const said = (text: string, more: Partial<TextItem> = {}): TextItem => ({ type: 'text', x: 5, y: 20, text, width: 0, font: { family: 'Tiny', size: 10 }, fill: solid(BLACK), ...more });
const fonts = fileFonts(readFonts(tinyFont()));
const pixels = async (options: PictureOptions, scene: Scene = [box(0)]) => { const png = await pictureOf(page(scene), { createCanvas: newCanvas, ...options }), { width, height, data } = decodePng(png); return { png, width, height, at: (x: number, y: number) => [...data.subarray(4 * (y * width + x), 4 * (y * width + x) + 4)] }; };

test('a picture is as large as somebody wants it, and says how large it is on paper', async () => {
  const sizes = async (options: PictureOptions) => { const { width, height } = await pixels(options); return [width, height]; };
  expect(await sizes({})).toEqual([192, 96]);
  expect(await sizes({ density: 300 })).toEqual([300, 150]);
  expect(await sizes({ width: 100 })).toEqual([100, 50]);
  expect(await sizes({ width: 100, height: 20 })).toEqual([40, 20]);
  const { png } = await pixels({ density: 300 });
  expect(Buffer.from(png).toString('latin1')).toContain('pHYs\0\0\x2e\x23\0\0\x2e\x23\x01'); // 11811 to the meter
  expect(() => readPng(png)).not.toThrow();
});

test('there is paper behind it, or nothing', async () => {
  const { at } = await pixels({ density: 72 }), { at: bare } = await pixels({ density: 72, paper: false }), { at: gold } = await pixels({ density: 72, paper: [250, 190, 30, 1] });
  expect([at(40, 2), bare(40, 2), gold(40, 2), bare(5, 15)]).toEqual([[255, 255, 255, 255], [0, 0, 0, 0], [250, 190, 30, 255], [255, 0, 0, 255]]);
});

test('a JPEG has always paper, and notes its density', async () => {
  const data = await pictureOf(page([box(0)]), { type: 'jpeg', paper: false, density: 144, createCanvas: newCanvas });
  expect([...data.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xe0]);
  expect([...data.subarray(13, 18)]).toEqual([1, 0, 144, 0, 144]);
});

test('a picture wider than a single canvas keeps the pixels on both sides of a join', async () => {
  const wide = page([box(16_380), box(19_990)], 20_000, 24);
  const createCanvas = (width: number, height: number) => {
    expect(Math.max(width, height)).toBeLessThanOrEqual(16_384);
    return newCanvas(width, height);
  };
  const { width, height, data } = decodePng(await pictureOf(wide, { density: 72, createCanvas, paper: false }));
  expect([width, height]).toEqual([20_000, 24]);
  const at = (x: number, y: number) => [...data.subarray(4 * (y * width + x), 4 * (y * width + x + 1))];
  for (const x of [16_383, 16_384, 19_999]) {
    expect(at(x, 9)).toEqual([0, 0, 0, 0]);
    expect(at(x, 10)).toEqual([255, 0, 0, 255]);
  }
  const jpeg = await pictureOf(wide, { type: 'jpeg', density: 72, createCanvas });
  expect([...jpeg.subarray(0, 2)]).toEqual([0xff, 0xd8]);
});

test('what no canvas can write is refused', async () => {
  const poor = (width: number, height: number) => { const canvas = createCanvas(width, height); return { width, height, getContext: () => canvas.getContext('2d') } as unknown as OffscreenCanvas; };
  await expect(pictureOf(page([box(0)]), { type: 'webp', createCanvas: poor })).rejects.toThrow('WebP cannot be written here');
  expect(decodePng(await pictureOf(page([box(0)]), { density: 72, createCanvas: poor }))).toMatchObject({ width: 72, height: 36 });
  expect([...(await pictureOf(page([box(0)]), { type: 'jpeg', createCanvas: poor })).subarray(0, 2)]).toEqual([0xff, 0xd8]);
  await expect(pictureOf(page([box(0)]), { density: 1e6, createCanvas: newCanvas })).rejects.toThrow('too large');
});

test('some of what is on a page, where it is, with no more around it than it needs', () => {
  const scene: Scene = [box(0, 'a'), { type: 'group', items: [box(5, 'b'), box(30, 'c')], transform: [2, 0, 0, 2, 0, 0] }];
  const found = only(scene, (source) => source === 'b' || source === 'c')!;
  expect([found.width, found.height]).toEqual([70, 20]);
  expect(found.scene).toMatchObject([{ transform: [1, 0, 0, 1, -10, -20], items: [{ transform: [2, 0, 0, 2, 0, 0], items: [{ source: 'b' }, { source: 'c' }] }] }]);
  expect(only(scene, () => false)).toBeUndefined();
  expect(around([])).toBeUndefined();
});

// ---- SVG ----

const fontIn = (svg: string) => readFonts(fromBase64(/data:font\/woff;base64,([^)]*)/.exec(svg)![1]!))[0]!;

test('an SVG has the glyphs in it that it shows, under the numbers they had', () => {
  const svg = svgOf(page([said('AA', { font: { family: 'Tiny', size: 10, bold: true } })]), { fonts }), font = fontIn(svg), [whole] = readFonts(tinyFont());
  const name = /@font-face \{ font-family: (\w+); font-weight: normal; font-style: normal/.exec(svg)![1]!;
  expect(svg).toContain(`font-family="${name}, Tiny"`);
  expect(svg).toContain('>AA</text>');
  expect([font.glyphCount, font.glyph(0x41), font.glyph(0x42)]).toEqual([whole!.glyphCount, whole!.glyph(0x41), 0]);
  expect(font.outline(font.glyph(0x41))).toEqual(whole!.outline(whole!.glyph(0x41)));
  expect(font.advance(font.glyph(0x41))).toBe(whole!.advance(whole!.glyph(0x41)));
});

test('or its letters are shapes, with a line around them where the font has no bold', () => {
  const shaped = (bold: boolean) => svgOf(page([said('AA', { font: { family: 'Tiny', size: 10, bold } })]), { fonts, letters: 'shapes', paper: false });
  expect(shaped(false)).not.toMatch(/<text|font-face|stroke-width/);
  expect(shaped(false)).toContain('<path');
  expect(shaped(true)).toContain('stroke-width');
});

test('which fonts could not come along is told', () => {
  const told = (options: PictureOptions): string[] => { const all: string[] = []; svgOf(page([said('A')]), { ...options, onWarning: ({ message }) => { all.push(message); } }); return all; };
  expect(told({ fonts })).toEqual([]);
  expect(told({})).toEqual(['Fonts that are not in the picture: Tiny']);
  expect(told({ letters: 'names' })).toEqual([]);
});

test('text in patterns and in metafiles is changed, too, and pictures with one color for another are drawn', () => {
  const tile = { type: 'pattern', tile: [said('A')], width: 5, height: 5 } as const, media = { type: '', data: new Uint8Array() };
  const source = createCanvas(1, 1) as unknown as OffscreenCanvas, images = new Map([['m', { width: 10, height: 10, media, scene: [said('A')] }], ['p', { width: 1, height: 1, media, source }]]);
  const scene: Scene = [{ type: 'path', path: rectPath({ x: 0, y: 0, width: 9, height: 9 }), fill: tile }, { type: 'image', image: 'm', bounds: { x: 0, y: 0, width: 9, height: 9 } }, { type: 'image', image: 'p', bounds: { x: 0, y: 0, width: 9, height: 9 }, filters: [{ type: 'recolor', from: RED, to: BLACK }] }];
  const svg = svgOf(page(scene), { fonts, images, letters: 'shapes', createCanvas: newCanvas });
  expect(svg).not.toContain('<text');
  expect(svg).toContain('data:image/png;base64,');
});

test('SVG filters a stored image once for all sizes and crops and keeps their placement', () => {
  const source = createCanvas(5, 5), context = source.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, 5, 5);
  context.fillStyle = 'black';
  context.fillRect(2, 2, 1, 1);
  const original = { width: 5, height: 5, media: { type: 'image/png', data: source.toBuffer('image/png') }, source: source as unknown as OffscreenCanvas };
  const images = new Map([['drawn 1', original]]);
  const item = { type: 'image', image: 'drawn 1', bounds: { x: 0, y: 0, width: 900, height: 900 }, filters: [{ type: 'median' }] } as const;
  const crop = { x: 0.25, y: 0.5, width: 0.25, height: 0.5 };
  const pages = [page([item, { ...item, bounds: { x: 7, y: 5, width: 9, height: 9 }, crop, opacity: 0.5 }])];
  for (const createCanvas of [newCanvas, undefined]) {
    const shown = replaced({ pages, images, createCanvas }, (text) => [text]);
    expect(shown.images.size).toBe(2);
    expect(shown.pages[0]!.scene).toMatchObject([{ image: 'drawn 2' }, { image: 'drawn 2', crop, opacity: 0.5 }]);
    const filtered = decodePng(shown.images.get('drawn 2')!.media.data);
    expect([filtered.width, filtered.height, filtered.data.every((v) => v === 255)]).toEqual([5, 5, true]);
  }
});
