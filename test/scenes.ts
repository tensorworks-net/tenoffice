// Scenes that between them have everything scene.ts can say, for comparing the backends with each other and by eye:
// `./dev node tools/gallery.ts`.
import type { Rgba } from '../src/core/color.ts';
import type { Media } from '../src/core/document/document.ts';
import { encodePng } from '../src/core/image/png.ts';
import { concat } from '../src/core/package/bytes.ts';
import { crc32 } from '../src/core/package/checksum.ts';
import { zlib } from '../src/core/package/deflate.ts';
import { type Images, loadImages, type LoadOptions } from '../src/core/paint/images.ts';
import { rgbProfile, SRGB } from '../src/core/paint/pdf/archive.ts';
import { type Effect, type Item, type Page, type Paint, type PathData, rectPath, rotation, type Scene, solid, type TextItem, translation } from '../src/core/paint/scene.ts';

const BLACK: Rgba = [0, 0, 0, 1], RED: Rgba = [220, 40, 40, 1], BLUE: Rgba = [40, 90, 200, 1], GOLD: Rgba = [250, 190, 30, 1], CLEAR: Rgba = [40, 90, 200, 0];

const ellipse = (x: number, y: number, rx: number, ry: number): PathData => {
  const k = 0.5523, dx = rx * k, dy = ry * k;
  return [
    ['M', x + rx, y], ['C', x + rx, y + dy, x + dx, y + ry, x, y + ry], ['C', x - dx, y + ry, x - rx, y + dy, x - rx, y],
    ['C', x - rx, y - dy, x - dx, y - ry, x, y - ry], ['C', x + dx, y - ry, x + rx, y - dy, x + rx, y], ['Z'],
  ];
};
const star = (x: number, y: number, r: number): PathData =>
  Array.from({ length: 5 }, (_, i) => [i ? 'L' : 'M', x + r * Math.sin(i * 0.8 * Math.PI), y - r * Math.cos(i * 0.8 * Math.PI)] as PathData[number]).concat([['Z']]);

const box = (x: number, y: number, width = 80, height = 60) => ({ x, y, width, height });
const filled = (path: PathData, fill: Paint): Item => ({ type: 'path', path, fill });
const label = (x: number, y: number, text: string, width: number, more: Partial<TextItem> = {}): TextItem =>
  ({ type: 'text', x, y, text, width, font: { family: 'Liberation Sans', size: 12 }, fill: solid(BLACK), ...more });

const stops = [{ at: 0, color: GOLD }, { at: 0.5, color: RED }, { at: 1, color: BLUE }];

const PATHS: Scene = [
  { type: 'path', path: rectPath(box(20, 20)), fill: solid(GOLD), stroke: { paint: solid(BLACK), width: 1 } },
  { type: 'path', path: rectPath(box(120, 20)), fill: solid([40, 90, 200, 0.4]), stroke: { paint: solid(BLUE), width: 6, join: 'round' } },
  { type: 'path', path: star(260, 52, 36), fill: solid(RED), rule: 'evenodd' },
  { type: 'path', path: star(340, 52, 36), fill: solid(RED), stroke: { paint: solid(BLACK), width: 2, join: 'bevel' } },
  { type: 'path', path: [['M', 20, 110], ['L', 380, 110]], stroke: { paint: solid(BLACK), width: 4, dash: [12, 6] } },
  { type: 'path', path: [['M', 20, 125], ['L', 380, 125]], stroke: { paint: solid(BLUE), width: 6, dash: [0, 10], cap: 'round' } },
  { type: 'path', path: [['M', 20, 140], ['L', 380, 140]], stroke: { paint: solid(RED), width: 0 } },
  { type: 'path', path: [['M', 20, 190], ['Q', 60, 130, 100, 190], ['C', 140, 250, 180, 130, 220, 190]], stroke: { paint: solid(BLACK), width: 8, cap: 'square', join: 'round' } },
  { type: 'path', path: [['M', 250, 200], ['L', 280, 150], ['L', 310, 200]], stroke: { paint: solid(BLACK), width: 10 } },
  { type: 'path', path: [['M', 330, 200], ['L', 360, 150], ['L', 390, 200]], stroke: { paint: { type: 'linear', from: [330, 0], to: [390, 0], stops }, width: 10, join: 'round', cap: 'round' } },
];

const checker: Paint = {
  type: 'pattern', width: 10, height: 10,
  tile: [filled(rectPath(box(0, 0, 10, 10)), solid([255, 245, 200, 1])), filled(rectPath(box(0, 0, 5, 5)), solid(RED)), filled(rectPath(box(5, 5, 5, 5)), solid(BLUE))],
};

const PAINTS: Scene = [
  filled(rectPath(box(20, 20)), { type: 'linear', from: [20, 20], to: [100, 80], stops }),
  filled(rectPath(box(120, 20)), { type: 'radial', center: [160, 50], radius: 50, stops }),
  filled(rectPath(box(220, 20)), { type: 'radial', center: [0, 0], radius: 1, transform: [40, 0, 0, 30, 260, 50], stops }),
  filled(rectPath(box(320, 20)), { type: 'box', bounds: box(320, 20), focus: box(350, 40, 10, 10), stops }),
  filled(rectPath(box(20, 100)), checker),
  filled(ellipse(160, 130, 40, 30), { ...checker, transform: rotation(30) }),
  filled(rectPath(box(220, 100)), { type: 'linear', from: [220, 0], to: [300, 0], stops: [{ at: 0, color: BLUE }, { at: 1, color: CLEAR }] }),
  filled(rectPath(box(320, 100)), { type: 'box', bounds: box(320, 100), focus: box(360, 130, 0, 0), stops: [{ at: 0, color: CLEAR }, { at: 1, color: BLUE }] }),
  { type: 'path', path: ellipse(60, 210, 35, 25), stroke: { width: 10, paint: { type: 'radial', center: [0, 0], radius: 1, transform: [40, 0, 0, 30, 60, 210], stops } } },
  { type: 'path', path: ellipse(160, 210, 35, 25), stroke: { width: 10, paint: checker } },
  filled(ellipse(260, 210, 35, 25), { type: 'linear', from: [0, 0], to: [0, 0], stops }),
  filled(ellipse(360, 210, 35, 25), { type: 'linear', from: [330, 200], to: [390, 220], stops: [{ at: 0.4, color: GOLD }, { at: 0.4, color: BLUE }] }),
];

const TEXT: Scene = [
  label(20, 30, 'Plain text, office affiliation', 152),
  label(20, 50, 'Bold', 27, { font: { family: 'Liberation Serif', size: 12, bold: true } }),
  label(60, 50, 'Italic', 28, { font: { family: 'Liberation Serif', size: 12, italic: true } }),
  label(100, 50, 'Both', 26, { font: { family: 'Liberation Serif', size: 12, italic: true, bold: true } }),
  label(140, 50, 'Calibri', 37, { font: { family: 'Calibri', size: 12 } }),
  label(20, 70, 'Spaced by two', 74 + 26, { spacing: 2 }),
  label(20, 90, 'justified by its word spacing', 180, { wordSpacing: 7 }),
  label(20, 110, 'Half as wide', 34, { scale: 0.5 }),
  label(100, 110, 'Twice', 58, { scale: 2 }),
  label(20, 130, 'wider than the font', 160),
  label(20, 150, 'Small Capitals', 88, { features: ['smcp'] }),
  label(20, 170, 'السلام عليكم', 66, { rtl: true, font: { family: 'Noto Naskh Arabic', size: 14 } }),
  label(120, 170, 'שלום עולם (א)', 80, { rtl: true, font: { family: 'Noto Sans Hebrew', size: 12 } }),
  label(220, 170, '日本語テキスト', 84, { font: { family: 'Noto Sans CJK JP', size: 12 } }),
  label(20, 190, 'क्षत्रिय हिन्दी किताब', 100, { font: { family: 'Noto Sans Devanagari', size: 12 } }),
  label(140, 190, 'น้ำใจ ที่นี่', 50, { font: { family: 'Noto Sans Thai', size: 12 } }),
  label(220, 190, 'Emoji 😀👩‍🚀', 70, { font: { family: 'Liberation Sans', size: 12 } }),
  label(290, 190, '直骨', 24, { language: 'zh-CN', font: { family: 'Noto Sans CJK JP', size: 12 } }),
  label(100, 210, 'Made bold', 60, { font: { family: 'IPAGothic', size: 12, bold: true } }),
  label(180, 210, 'Made italic', 60, { font: { family: 'IPAGothic', size: 12, italic: true } }),
  label(260, 210, 'e\u0301x\u0323\u0302 AVAT', 50, { font: { family: 'Liberation Serif', size: 12 }, spacing: 1 }),
  label(200, 60, 'Gradient', 160, { font: { family: 'Liberation Sans', size: 40, bold: true }, fill: { type: 'linear', from: [200, 0], to: [360, 0], stops } }),
  label(200, 105, 'Outline', 140, { font: { family: 'Liberation Sans', size: 40, bold: true }, fill: undefined, stroke: { paint: solid(BLUE), width: 1 } }),
  label(200, 145, 'Pattern', 145, { font: { family: 'Liberation Sans', size: 40, bold: true }, fill: checker }),
  { type: 'group', transform: rotation(-20, 60, 230), items: [label(30, 230, 'Turned text', 62)] },
  { type: 'group', transform: rotation(90, 340, 180), items: [label(340, 180, 'Downwards', 62)] },
];

const drawing = (x: number, y: number): Scene => [filled(ellipse(x + 40, y + 30, 40, 30), solid(GOLD)), label(x + 12, y + 35, 'Effects', 56, { font: { family: 'Liberation Sans', size: 16 } })];

const effects: readonly (readonly Effect[])[] = [
  [{ type: 'shadow', dx: 4, dy: 4, blur: 6, color: [0, 0, 0, 0.6] }],
  [{ type: 'shadow', dx: 0, dy: 0, blur: 3, color: [0, 0, 0, 0.5], transform: [1, 0, -0.6, 0.5, 60, 40] }],
  [{ type: 'innerShadow', dx: 4, dy: 4, blur: 6, color: [0, 0, 0, 0.8] }],
  [{ type: 'glow', radius: 10, color: [40, 90, 200, 0.8] }],
  [{ type: 'blur', radius: 6 }],
  [{ type: 'softEdge', radius: 12 }],
  [{ type: 'reflection', transform: [1, 0, 0, -1, 0, 162], blur: 1, from: 0, to: 0.7, startOpacity: 0.6, endOpacity: 0 }],
  [{ type: 'shadow', dx: 3, dy: 3, blur: 4, color: RED }, { type: 'softEdge', radius: 6 }],
];
const EFFECTS: Scene = effects.map((effects, i) => {
  const x = (i % 4) * 95, y = Math.floor(i / 4) * 110;
  return { type: 'group', transform: translation(x, y), items: drawing(10, 20), effects };
});

const GROUPS: Scene = [
  { type: 'group', opacity: 0.5, items: [filled(rectPath(box(20, 20)), solid(RED)), filled(rectPath(box(50, 40)), solid(BLUE))] },
  { type: 'group', clip: ellipse(200, 60, 45, 35), items: [filled(rectPath(box(150, 20, 100, 80)), checker), label(155, 65, 'clipped to an ellipse', 110)] },
  { type: 'group', clip: star(320, 60, 45), clipRule: 'evenodd', items: [filled(rectPath(box(270, 10, 100, 100)), solid(BLUE))] },
  { type: 'group', transform: rotation(15, 80, 170), items: [
    filled(rectPath(box(40, 140)), solid(GOLD)),
    { type: 'group', transform: [0.5, 0, 0, 0.5, 40, 90], opacity: 0.6, items: [filled(rectPath(box(40, 140)), solid(BLUE)), label(50, 170, 'inside', 34)] },
  ] },
  // What fades is another group, and a drawing that reaches out of its bounds.
  { type: 'group', opacity: 0.5, items: [{ type: 'group', items: [filled(rectPath(box(20, 190, 60, 40)), solid(RED)), filled(rectPath(box(50, 205, 60, 40)), solid(BLUE))] }] },
  { type: 'image', image: 'drawing', bounds: box(150, 185), opacity: 0.5 },
  { type: 'group', link: { url: 'https://example.org/', bounds: box(200, 140, 90, 20) }, items: [label(200, 154, 'A link to a page', 86, { fill: solid(BLUE) })] },
];

const picture = (x: number, y: number, more: object = {}): Item => ({ type: 'image', image: 'photo', bounds: box(x, y), ...more });
const IMAGES: Scene = [
  picture(20, 20),
  picture(120, 20, { crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } }),
  picture(220, 20, { crop: { x: -0.25, y: -0.25, width: 1.5, height: 1.5 } }),
  picture(320, 20, { opacity: 0.4 }),
  picture(20, 100, { filters: [{ type: 'grayscale' }] }),
  picture(120, 100, { filters: [{ type: 'threshold', at: 0.5 }] }),
  picture(220, 100, { filters: [{ type: 'duotone', dark: BLUE, light: GOLD }] }),
  picture(320, 100, { filters: [{ type: 'luminance', brightness: 0.3, contrast: -0.3 }] }),
  picture(20, 180, { filters: [{ type: 'recolor', from: [255, 0, 0, 1], to: [0, 0, 0, 0] }] }),
  picture(120, 180, { image: 'drawing' }),
  picture(220, 180, { image: 'drawing', filters: [{ type: 'grayscale' }] }),
  picture(320, 180, { image: 'small', smooth: false }),
];
// Red, not green.
const PROFILES: Scene = [picture(20, 20, { image: 'profiled' }), picture(120, 20, { image: 'profiled', filters: [{ type: 'luminance', brightness: 0.3, contrast: 0 }] })];

const page = (scene: Scene): Page => ({ width: 400, height: 260, scene });

export const SCENES: Readonly<Record<string, Page>> = {
  paths: page(PATHS), paints: page(PAINTS), text: page(TEXT), effects: page(EFFECTS), groups: page(GROUPS), images: page(IMAGES),
  profiles: page(PROFILES),
};

// The scene that the picture called 'drawing' stands for, 100 by 75.
export const DRAWING: Scene = [
  filled(rectPath(box(0, 0, 100, 75)), { type: 'linear', from: [0, 0], to: [100, 0], stops }),
  filled(star(50, 40, 34), solid([255, 255, 255, 1])),
];

const png = (width: number, height: number, color: (x: number, y: number) => readonly number[]): Media => ({
  type: 'image/png',
  data: encodePng({ width, height, data: Uint8Array.from(Array.from({ length: width * height }, (_, i) => [...color(i % width, Math.floor(i / width)), 255]).flat()) }),
});

// Green, but for the profile in it, by which that is red: a gamma of 1.8, and red and green the other way round.
export function profiled(width = 40): Media {
  const { type, data } = png(width, 30, (x) => [0, x * 6, x < 20 ? 0 : 60]), [red, green, blue] = SRGB;
  const body = concat([new TextEncoder().encode('iCCPother way\0\0'), zlib(rgbProfile('Other way', [green, red, blue], [1.8]))]), chunk = new Uint8Array(body.length + 8), view = new DataView(chunk.buffer);
  view.setUint32(0, body.length - 4);
  chunk.set(body, 4);
  view.setUint32(body.length + 4, crc32(body));
  return { type, data: concat([data.subarray(0, 33), chunk, data.subarray(33)]) }; // behind the header
}

// The pictures that they show.
export const sceneImages = async (options?: LoadOptions): Promise<Images> => new Map([
  ...await loadImages({
    photo: png(160, 120, (x, y) => (Math.hypot(x - 50, y - 50) < 30 ? [255, 0, 0] : [x + 60, 255 - y, (x ^ y) & 255])),
    small: png(8, 6, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [17, 68, 119])),
    profiled: profiled(),
  }, ['photo', 'small', 'profiled'], options),
  ['drawing', { width: 100, height: 75, scene: DRAWING, media: { type: 'image/x-emf', data: new Uint8Array() } }] as const,
]);
