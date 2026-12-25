// Scenes that no layout should make, but a damaged document might get it to: with numbers that are none, or far too large,
// matrices that lead nowhere, paths that begin in the middle. No backend may throw, or write what others cannot read.
import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { random } from '../edit/testing.ts';
import type { Rgba } from '../color.ts';
import { encodePng } from '../image/png.ts';
import { paintScene } from './canvas.ts';
import type { Images, LoadedImage } from './images.ts';
import { toPdf } from './pdf.ts';
import { readable } from './pdf/testing.ts';
import type { Effect, GroupItem, ImageFilter, Item, Matrix, Paint, PathData, Rect, Scene, Stroke, TextItem } from './scene.ts';
import { toSvg } from './svg.ts';

const RUNS = Number(process.env['FUZZ'] ?? 100), FIRST = Number(process.env['SEED'] ?? 1);

const newCanvas = (width: number, height: number): OffscreenCanvas => createCanvas(width, height) as unknown as OffscreenCanvas;
const source = newCanvas(4, 3);
const picture: LoadedImage = { width: 4, height: 3, source, media: { type: 'image/png', data: encodePng({ width: 4, height: 3, data: new Uint8Array(48).fill(200) }) } };
const images: Images = new Map([['photo', picture], ['drawing', { width: 10, height: 10, media: { type: 'image/x-emf', data: new Uint8Array() }, scene: [{ type: 'path', path: [['M', 0, 0], ['L', 9, 9]], stroke: { paint: { type: 'solid', color: [0, 0, 0, 1] }, width: 1 } }] }]]);

const TEXTS = ['Hello', '', ' ', 'שלום', 'e\u0301', '😀', '\ud800', '\0<&>"', '漢字', 'a\tb\nc'];
const ODD = [0, -0, -5, 1e-9, 1e9, -1e9, 1e20, NaN, Infinity, -Infinity], ODD_PARTS = [-1, 2, NaN];

function scenes(dice: () => number): Scene {
  const pick = <T>(of: readonly T[]): T => of[Math.floor(dice() * of.length)]!;
  const some = <T>(most: number, make: () => T): T[] => Array.from({ length: Math.floor(dice() * (most + 1)) }, make);
  const maybe = <T>(make: () => T): T | undefined => (dice() < 0.4 ? make() : undefined);
  const size = (scale = 1): number => (dice() < 0.1 ? pick(ODD) : (dice() * 200 - 20) * scale), part = (): number => (dice() < 0.1 ? pick(ODD_PARTS) : dice());
  const point = (): [number, number] => [size(), size()], color = (): Rgba => [dice() * 255, dice() * 255, size(), maybe(part) ?? 1];
  const rect = (): Rect => ({ x: size(), y: size(), width: size(), height: size() });
  const matrix = (): Matrix => pick<Matrix>([[1, 0, 0, 1, size(), size()], [size(0.02), 0, 0, size(0.02), size(), size()], [0, 0, 0, 0, 0, 0], [1, 1, 1, 1, 0, 0], [0.7, 0.7, -0.7, 0.7, 50, 50]]);
  const path = (): PathData => some(8, () => pick<() => PathData[number]>([
    () => ['M', ...point()], () => ['L', ...point()], () => ['C', ...point(), ...point(), ...point()], () => ['Q', ...point(), ...point()], () => ['Z'],
  ])());
  const stops = () => some(5, () => ({ at: part(), color: color() }));
  const paint = (deep: number): Paint => pick<() => Paint>([
    () => ({ type: 'solid', color: color() }),
    () => ({ type: 'linear', from: point(), to: point(), stops: stops() }),
    () => ({ type: 'radial', center: point(), radius: size(), focus: maybe(point), transform: maybe(matrix), stops: stops() }),
    () => ({ type: 'box', bounds: rect(), focus: rect(), stops: stops() }),
    () => ({ type: 'pattern', width: size(0.2), height: size(0.2), transform: maybe(matrix), tile: deep > 2 ? [] : some(2, () => item(deep + 1)) }),
  ])();
  const stroke = (deep: number): Stroke => ({
    paint: paint(deep), width: size(0.1), cap: pick(['butt', 'round', 'square']), join: pick(['miter', 'round', 'bevel']),
    dash: maybe(() => some(4, () => size(0.1))), dashOffset: maybe(size), miterLimit: maybe(size),
  });
  const effect = (): Effect => pick<() => Effect>([
    () => ({ type: 'shadow', dx: size(0.1), dy: size(0.1), blur: size(0.1), color: color(), transform: maybe(matrix) }),
    () => ({ type: 'innerShadow', dx: size(0.1), dy: size(0.1), blur: size(0.1), color: color() }),
    () => ({ type: 'glow', radius: size(0.1), color: color() }),
    () => ({ type: 'blur', radius: size(0.1) }),
    () => ({ type: 'softEdge', radius: size(0.1) }),
    () => ({ type: 'reflection', transform: matrix(), from: part(), to: part(), startOpacity: part(), endOpacity: part(), blur: size(0.1) }),
  ])();
  const filter = (): ImageFilter => pick<ImageFilter>([
    { type: 'grayscale' }, { type: 'threshold', at: part() }, { type: 'luminance', brightness: part(), contrast: part() },
    { type: 'recolor', from: color(), to: color() }, { type: 'duotone', dark: color(), light: color() },
  ]);
  const text = (deep: number): TextItem => ({
    type: 'text', x: size(), y: size(), text: pick(TEXTS), width: size(), font: { family: pick(['Arial', '', '"\\']), size: size(0.2), bold: dice() < 0.3, italic: dice() < 0.3 },
    fill: maybe(() => paint(deep)), stroke: maybe(() => stroke(deep)), rtl: dice() < 0.3, spacing: maybe(() => size(0.05)), wordSpacing: maybe(() => size(0.05)), scale: maybe(part),
    language: maybe(() => pick(['de', '"'])), features: maybe(() => ['smcp', '-liga']),
  });
  const group = (deep: number): GroupItem => ({
    type: 'group', items: deep > 3 ? [] : some(4, () => item(deep + 1)), transform: maybe(matrix), clip: maybe(path), clipRule: maybe(() => 'evenodd'),
    opacity: maybe(part), effects: maybe(() => some(2, effect)), blend: maybe(() => pick(['multiply', 'screen'])),
    link: maybe(() => ({ url: pick(['https://a.example', '', 'x)(\\', '\u00fc']), bounds: rect() })),
    tag: maybe(() => ({ role: pick(['P', 'H1', 'TD', 'TH', 'Artifact', 'Figure']), id: maybe(() => 'a'), alt: maybe(() => 'b)'), rows: maybe(size), columns: maybe(size) })),
  });
  const item = (deep: number): Item => pick<() => Item>([
    () => ({ type: 'path', path: path(), fill: maybe(() => paint(deep)), stroke: maybe(() => stroke(deep)), rule: maybe(() => 'evenodd') }),
    () => ({ type: 'image', image: pick(['photo', 'drawing', '__proto__']), bounds: rect(), crop: maybe(() => ({ x: part(), y: part(), width: part(), height: part() })), opacity: maybe(part), filters: maybe(() => some(2, filter)) }),
    () => text(deep), () => group(deep),
  ])();
  return some(6, () => item(0));
}

const NONE = /NaN|Infinity|undefined/;

test(`${RUNS} odd scenes are drawn by every backend`, async () => {
  let drawn = 0;
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const dice = random(seed), scene = scenes(() => dice(2 ** 32) / 2 ** 32), page = { width: 200, height: 150, scene };
    drawn += scene.length;
    if (seed % 20 === 0) await new Promise((resolve) => setImmediate(resolve)); // Node frees canvases between turns only
    const draw = (what: string, run: () => string): void => {
      let said;
      try { said = run(); } catch (error) { throw new Error(`seed ${seed}, ${what}`, { cause: error }); }
      expect(NONE.exec(said)?.[0], `seed ${seed}, ${what}`).toBeUndefined();
    };
    draw('canvas', () => { paintScene(newCanvas(200, 150).getContext('2d')!, scene, { images, createCanvas: newCanvas, crisp: seed % 2 === 0 }); return ''; });
    draw('SVG', () => toSvg(page, { images }));
    draw('PDF', () => readable(toPdf([page], { images, createCanvas: newCanvas })).replace(/stream\n[^\n]*[^\n\t -~][^]*?\nendstream/g, '')); // without pictures
  }
  expect(drawn).toBeGreaterThan(RUNS); // or this is a test of nothing
}, 1_000 * RUNS);
