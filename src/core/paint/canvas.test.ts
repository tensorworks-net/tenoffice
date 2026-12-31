import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import type { Rgba } from '../color.ts';
import { type Context, paintBehind, paintScene, type PaintOptions } from './canvas.ts';
import type { NewCanvas } from './canvas/layer.ts';
import type { LoadedImage } from './images.ts';
import { type Effect, type Item, type Matrix, type Paint, type PathData, rectPath, type Scene, solid, type Stroke, type TextItem, translation } from './scene.ts';

const RED: Rgba = [255, 0, 0, 1], GREEN: Rgba = [0, 128, 0, 1], BLACK: Rgba = [0, 0, 0, 1];
const newCanvas: NewCanvas = (width, height) => createCanvas(width, height) as unknown as OffscreenCanvas;
const box = (x: number, y: number, width: number, height: number, fill: Paint = solid(RED)): Item => ({ type: 'path', path: rectPath({ x, y, width, height }), fill });

// Paints on 40 by 40 transparent pixels, and gives what is at a place.
function painted(scene: Scene, options: PaintOptions = {}, scale = 1) {
  const context = createCanvas(40, 40).getContext('2d') as unknown as Context;
  context.scale(scale, scale);
  paintScene(context, scene, { createCanvas: newCanvas, ...options });
  return (x: number, y: number): number[] => [...context.getImageData(x, y, 1, 1).data];
}

test('scenes are drawn at the scale of the context', () => {
  const at = painted([box(10, 10, 5, 5)], {}, 2);
  expect(at(29, 29)).toEqual([255, 0, 0, 255]);
  expect(at(31, 31)).toEqual([0, 0, 0, 0]);
});

test('a group is made transparent as a whole', () => {
  const at = painted([{ type: 'group', opacity: 0.5, items: [box(0, 0, 20, 20), box(10, 0, 20, 20, solid(GREEN))] }]);
  expect(at(5, 5)[3]).toBeCloseTo(128, -1);
  expect(at(15, 5).slice(0, 2)).toEqual([0, 128]);   // no red shows through
});

test('what is blended does not mix with what is behind the group', () => {
  const YELLOW: Rgba = [255, 255, 0, 1], CYAN: Rgba = [0, 255, 255, 1], blended: Item = { type: 'group', blend: 'multiply', items: [box(0, 0, 20, 20, solid(CYAN))] };
  const at = painted([box(0, 0, 40, 40), { type: 'group', items: [box(0, 0, 10, 20, solid(YELLOW)), blended] }]);
  expect(at(5, 5)).toEqual([0, 255, 0, 255]);
  expect(at(15, 5)).toEqual([0, 255, 255, 255]);
  expect(at(5, 30)).toEqual([255, 0, 0, 255]);
});

test('clips are in the coordinates of the group and end with it', () => {
  const at = painted([
    { type: 'group', transform: translation(10, 0), clip: rectPath({ x: 0, y: 0, width: 5, height: 40 }), items: [box(-10, 0, 40, 10)] },
    box(0, 20, 40, 10),
  ]);
  expect([at(5, 5)[3], at(12, 5)[3], at(17, 5)[3], at(35, 25)[3]]).toEqual([0, 255, 0, 255]);
});

test('a box gradient grows from its focus to its bounds', () => {
  const at = painted([box(0, 0, 40, 40, {
    type: 'box', bounds: { x: 0, y: 0, width: 40, height: 40 }, focus: { x: 20, y: 20, width: 0, height: 0 }, stops: [{ at: 0, color: BLACK }, { at: 1, color: RED }],
  })]);
  expect(at(20, 20)[0]).toBeLessThan(15);
  expect(at(10, 20)[0]).toBeCloseTo(at(20, 10)[0]!, -1);
  expect(at(1, 20)[0]).toBeGreaterThan(230);
});

test('box gradients reuse the tile across sizes but keep different focal points separate', () => {
  const stops = [{ at: 0, color: BLACK }, { at: 1, color: RED }];
  const tile = (x: number, size: number, offset: number) => box(x, 0, size, size, {
    type: 'box', bounds: { x, y: 0, width: size, height: size }, focus: { x: x + offset, y: 0, width: 0, height: 0 }, stops,
  });
  const scene = [tile(0, 10, 0), tile(10, 20, 0), tile(30, 10, 10)];
  expect(canvasesFor(scene, [{}, {}])).toEqual([2, 0]);
  const at = painted(scene);
  expect(at(10, 0)[0]).toBeLessThan(15);
  expect(at(30, 0)[0]).toBeGreaterThan(230);
});

test('a tile repeats from its origin', () => {
  const at = painted([box(0, 0, 40, 40, { type: 'pattern', width: 10, height: 10, transform: translation(5, 0), tile: [box(0, 0, 5, 10)] })]);
  expect([at(2, 5)[3], at(7, 5)[3], at(12, 5)[3], at(17, 5)[3]]).toEqual([0, 255, 0, 255]);
});

test('a shadow falls where it is moved to, even from a group that is out of sight', () => {
  const at = painted([{ type: 'group', items: [box(-30, 10, 10, 10)], effects: [{ type: 'shadow', dx: 40, dy: 0, blur: 0, color: BLACK }] }]);
  expect(at(15, 15)).toEqual([0, 0, 0, 255]);
  expect(at(25, 15)[3]).toBe(0);
});

test('a shadow may be narrower than what casts it, or the other way round, also with nothing else on the canvas', () => { // as for a PDF
  const cast = (transform: Matrix) => {
    const context = createCanvas(40, 40).getContext('2d') as unknown as Context;
    paintBehind(context, { type: 'group', items: [box(0, 0, 10, 10)], effects: [{ type: 'shadow', dx: 0, dy: 20, blur: 0, color: BLACK, transform }] }, { createCanvas: newCanvas });
    return (x: number, y: number): number => context.getImageData(x, y, 1, 1).data[3]!;
  };
  const narrow = cast([0.5, 0, 0, 1, 10, 0]), turned = cast([-1, 0, 0, 0.5, 30, 0]);
  expect([narrow(12, 25), narrow(17, 25), narrow(5, 5)]).toEqual([255, 0, 0]);
  expect([turned(25, 22), turned(25, 27), turned(15, 22)]).toEqual([255, 0, 0]);
});

test('a soft edge fades inwards and leaves the middle alone', () => {
  const at = painted([{ type: 'group', items: [box(0, 0, 40, 40)], effects: [{ type: 'softEdge', radius: 10 }] }]);
  expect(at(0, 20)[3]).toBeLessThan(20);
  expect(at(20, 20)[3]).toBe(255);
});

// In percent, 3, 6, 9, 12 and 15 points inside the edge of a rectangle whose edge is soft by 10 points, and as far outside of one that
// glows by 20. PowerPoint 2021 has these.
test('soft edges and glows fade as those of PowerPoint', () => {
  const profile = (effect: Effect, x: (at: number) => number): number[] => {
    const at = painted([{ type: 'group', items: [box(-100, -100, 120, 300)], effects: [effect] }]);
    return [3, 6, 9, 12, 15].map((away) => Math.round(((at(x(away) - 1, 20)[3]! + at(x(away), 20)[3]!) / 2 / 255) * 100));
  };
  const near = (found: readonly number[], wanted: readonly number[]): void => found.forEach((share, i) => expect(Math.abs(share - wanted[i]!), `${found}`).toBeLessThan(4));
  near(profile({ type: 'softEdge', radius: 10 }, (away) => 20 - away), [4, 18, 50, 82, 96]);
  near(profile({ type: 'glow', radius: 20, color: BLACK }, (away) => 20 + away), [96, 82, 50, 18, 4]);
});

test('an inner shadow lies on the edges, and over what is translucent as far as one sees through it', () => { // the titles of the theme Foundry
  const at = (alpha: number) => painted([{ type: 'group', items: [box(0, 0, 40, 40, solid([255, 0, 0, alpha]))], effects: [{ type: 'innerShadow', dx: 5, dy: 0, blur: 0, color: BLACK }] }]);
  expect(at(1)(2, 20)[0]).toBeLessThan(5);
  expect(at(1)(20, 20)[0]).toBeGreaterThan(250);
  expect(at(0.6)(20, 20)[0]! / 255).toBeCloseTo(0.6, 1);
});

test('a soft edge leaves the middle of what is translucent alone', () => {
  const at = painted([{ type: 'group', items: [box(0, 0, 40, 40, solid([255, 0, 0, 0.5]))], effects: [{ type: 'softEdge', radius: 5 }] }]);
  expect(at(20, 20)[3]! / 255).toBeCloseTo(0.5, 1);
});

test('a thin translucent pen casts a solid glow, narrowed by the same transform as the pen', () => {
  const stroke = box(4, 19.5, 32, 1, solid([255, 0, 0, 0.35]));
  const effect = { type: 'glow', color: BLACK, radius: 16, threshold: 0.01 } as const;
  const glow = (y: number) => painted([{ type: 'group', items: [stroke], effects: [effect], transform: [1, 0, 0, y, 0, 20 * (1 - y)] }]);
  const straight = glow(1), tilted = glow(0.5);
  expect(straight(20, 22)[3]).toBeGreaterThan(220);
  expect(straight(20, 26)[3]).toBeGreaterThan(100);
  expect(tilted(20, 22)[3]).toBeGreaterThan(150);
  expect(tilted(20, 26)[3]).toBeLessThan(65);
});

test('an effect takes no more canvas than there is to see of it, and nothing is left of what is all soft edge', () => {
  const largest = (width: number, effect: Effect): number => {
    let most = 0;
    painted([{ type: 'group', items: [box(-width, 0, 2 * width, 40)], effects: [effect] }], { createCanvas: (width, height) => { most = Math.max(most, width * height); return newCanvas(width, height); } });
    return most;
  };
  for (const type of ['glow', 'blur', 'softEdge'] as const) expect(largest(1e5, { type, radius: 5, color: BLACK }), type).toBeLessThan(100 * 100);
  expect(largest(20, { type: 'softEdge', radius: 1e9 })).toBeLessThan(50 * 50);
  expect(painted([{ type: 'group', items: [box(0, 0, 40, 40)], effects: [{ type: 'softEdge', radius: 1e9 }] }])(20, 20)[3]).toBe(0);
});

const picture = (width: number, height: number, colors: readonly string[]): LoadedImage => {
  const canvas = createCanvas(width, height), context = canvas.getContext('2d');
  colors.forEach((color, i) => { context.fillStyle = color; context.fillRect(i % width, Math.floor(i / width), 1, 1); });
  return { width, height, source: canvas as unknown as ImageBitmap, media: { type: 'image/png', data: new Uint8Array() } };
};

test('a crop that reaches outside the picture leaves room around it', () => {
  const images = new Map([['a', picture(2, 1, ['#f00', '#008000'])]]);
  const at = painted([{ type: 'image', image: 'a', smooth: false, bounds: { x: 0, y: 0, width: 40, height: 40 }, crop: { x: -0.5, y: 0, width: 2, height: 1 } }], { images });
  expect([at(5, 20)[3], at(15, 20).slice(0, 3), at(25, 20).slice(0, 3), at(35, 20)[3]]).toEqual([0, [255, 0, 0], [0, 128, 0], 0]);
});

test('a picture that is a scene fills its bounds, and what reaches out of it is cut', () => {
  const images = new Map<string, LoadedImage>([['a', { width: 10, height: 10, scene: [box(5, 0, 50, 10)], media: { type: 'image/x-emf', data: new Uint8Array() } }]]);
  const at = painted([{ type: 'image', image: 'a', bounds: { x: 0, y: 0, width: 20, height: 20 } }], { images });
  expect([at(5, 5)[3], at(15, 5)[3], at(25, 5)[3]]).toEqual([0, 255, 0]);
});

test('a picture that is a scene is made transparent as a whole', () => {
  const drawing = { width: 40, height: 40, media: { type: '', data: new Uint8Array() }, scene: [box(0, 0, 20, 20), box(10, 0, 20, 20, solid(GREEN))] };
  const at = painted([{ type: 'image', image: 'a', bounds: { x: 0, y: 0, width: 40, height: 40 }, opacity: 0.5 }], { images: new Map([['a', drawing]]) });
  expect(at(5, 5)[3]).toBeCloseTo(128, -1);
  expect(at(15, 5).slice(0, 2)).toEqual([0, 128]);
});

// How many canvases each of some paintings of the same things needs, moved to where it is said.
function canvasesFor(scene: Scene, paintings: readonly (PaintOptions & { readonly at?: readonly [number, number] })[]): number[] {
  return paintings.map(({ at = [0, 0], ...options }) => {
    let made = 0;
    const context = createCanvas(600, 600).getContext('2d') as unknown as Context;
    context.translate(...at);
    paintScene(context, scene, { ...options, createCanvas: (width, height) => { made++; return newCanvas(width, height); } });
    return made;
  });
}

test('what took canvases to draw is remembered, also when it moves by whole pixels', () => {
  const shadow: Item = { type: 'group', items: [box(10, 10, 20, 20)], effects: [{ type: 'shadow', dx: 5, dy: 5, blur: 3, color: BLACK }] };
  expect(canvasesFor([shadow], [{}, {}, { at: [7, 30] }, { at: [7.5, 30] }, {}])).toEqual([2, 0, 0, 2, 0]);
  const tiled = box(0, 0, 40, 40, { type: 'pattern', width: 10, height: 10, tile: [box(0, 0, 5, 10)] });
  expect(canvasesFor([tiled], [{}, {}, { at: [7.5, 30] }])).toEqual([1, 0, 0]);
});

test('what is remembered with a picture on it is drawn again with another picture', () => {
  const group: Item = { type: 'group', blend: 'multiply', items: [{ type: 'image', image: 'a', bounds: { x: 0, y: 0, width: 10, height: 10 } }] };
  const red = new Map([['a', picture(1, 1, ['#f00'])]]), again = new Map(red), green = new Map([['a', picture(1, 1, ['#008000'])]]);
  expect(canvasesFor([group], [{ images: red }, { images: again }, { images: green }, { images: red }])).toEqual([1, 0, 1, 0]);
});

test('a picture that fills a shape once needs no canvas for its tile, wherever the first tile is', () => {
  const images = new Map([['a', picture(2, 1, ['#f00', '#008000'])]]), tile: Scene = [{ type: 'image', image: 'a', smooth: false, bounds: { x: 0, y: 0, width: 20, height: 10 } }];
  const filled = (x: number): Scene => [box(10, 10, 20, 10, { type: 'pattern', width: 20, height: 10, transform: translation(x, 0), tile })];
  expect(canvasesFor(filled(-10), [{ images }])).toEqual([0]);
  const at = painted(filled(-10), { images });
  expect([at(5, 15)[3], at(12, 15), at(27, 15), at(35, 15)[3]]).toEqual([0, [255, 0, 0, 255], [0, 128, 0, 255], 0]);
  expect(canvasesFor(filled(0), [{ images }])).toEqual([1]); // here two tiles meet
});

test('a large picture that is shown in two crops is remembered as two', () => {
  const images = new Map([['a', picture(2, 1, ['#f00', '#008000'])]]), bounds = { x: 0, y: 0, width: 400, height: 400 };
  const half = (x: number): Scene => [{ type: 'image', image: 'a', smooth: false, bounds, crop: { x, y: 0, width: 0.5, height: 1 } }];
  expect(canvasesFor(half(0), [{ images }, { images }])).toEqual([1, 0]);
  expect([painted(half(0), { images })(20, 20), painted(half(0.5), { images })(20, 20)]).toEqual([[255, 0, 0, 255], [0, 128, 0, 255]]);
});

test('a path of many parts looks like all of them, and only for lines are they closed, not all in one', () => {
  const corners = Array.from({ length: 400 }, (_, i) => [(i % 20) * 5 + 1, Math.floor(i / 20) * 5 + 1] as const), context = createCanvas(100, 100).getContext('2d') as unknown as Context;
  const part = ([x, y]: readonly [number, number]): PathData => [['M', x, y], ['L', x + 3, y], ['L', x + 1.5, y + 3], ['Z']], look = { fill: solid(RED), stroke: { paint: solid([0, 0, 255, 1]), width: 0.7 } };
  const most = { begun: 0, closed: 0 }, spied = new Proxy(context, {
    get: (target, name) => {
      const value: unknown = Reflect.get(target, name);
      if (typeof value !== 'function') return value;
      return (...values: unknown[]) => {
        if (name === 'beginPath') most.begun = 0;
        if (name === 'closePath') most.closed = Math.max(most.closed, ++most.begun);
        return Reflect.apply(value, target, values) as unknown;
      };
    },
    set: (target, name, value) => Reflect.set(target, name, value),
  });
  const pixels = ({ data }: ImageData): number[] => [...data];
  const paint = (scene: Scene): number[] => { context.clearRect(0, 0, 100, 100); paintScene(spied, scene, { createCanvas: newCanvas }); return pixels(context.getImageData(0, 0, 100, 100)); };
  const apart = paint(corners.map((corner): Item => ({ type: 'path', path: part(corner), ...look })));
  most.closed = 0;
  expect(paint([{ type: 'path', path: corners.flatMap(part), ...look }]).every((value, i) => Math.abs(value - apart[i]!) < 9)).toBe(true); // corners are rounded in another way
  expect(most.closed).toBeLessThan(200);
  most.closed = 0;
  paint([{ type: 'path', path: corners.flatMap(part), fill: solid(RED) }]);
  expect(most.closed).toBe(0);
});

test('letters and their outline may have the same paint', () => {
  const paint: Paint = { type: 'pattern', width: 4, height: 4, tile: [box(0, 0, 4, 4)] };
  const text: Item = { type: 'text', x: 5, y: 30, text: 'I', width: 60, font: { family: 'sans-serif', size: 30 }, fill: paint, stroke: { paint, width: 1 } };
  expect(canvasesFor([text], [{}, {}])).toEqual([3, 0]); // the letters, the outline and the tile
});

test('no canvas is larger than an iPhone allows, on however large a page', () => {
  const sizes: number[] = [], measured: NewCanvas = (width, height) => { sizes.push(width * height); return newCanvas(width, height); };
  const photo: LoadedImage = { source: createCanvas(6000, 4000) as unknown as ImageBitmap, width: 6000, height: 4000, media: { type: 'image/png', data: new Uint8Array() } };
  paintScene(createCanvas(9000, 5000).getContext('2d') as unknown as Context, [
    { type: 'group', opacity: 0.5, items: [box(0, 0, 9000, 5000), box(0, 0, 90, 90)] },
    { type: 'image', image: 'photo', bounds: { x: 0, y: 0, width: 900, height: 500 }, filters: [{ type: 'grayscale' }] },
  ], { createCanvas: measured, images: new Map([['photo', photo]]) });
  expect(sizes.filter((size) => size > 1 << 23)).toHaveLength(2);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(1 << 24);
});

// How much ink there is on a line across the canvas, in pixels.
const inkAlong = (at: (x: number, y: number) => number[], place: (i: number) => readonly [number, number]): number => Array.from({ length: 40 }, (_, i) => at(...place(i))[3]! / 255).reduce((sum, ink) => sum + ink, 0);

test('crisp lines are a pixel wide at least, whichever way they go and however they are squashed', () => {
  const line = (path: PathData, width = 0.1, more: Partial<Stroke> = {}): Item => ({ type: 'path', path, stroke: { paint: solid(BLACK), width, ...more } });
  // A slanted line is a little thinner than a pixel, as Skia draws those of one.
  const across = (scene: Scene, crisp: boolean, scale = 1): number => inkAlong(painted(scene, { crisp }, scale), (i) => [20, i]), slanted = line([['M', 0, 0], ['L', 40, 20]]);
  const isOne = (ink: number): void => { expect(ink).toBeGreaterThan(0.95); expect(ink).toBeLessThan(1.25); };
  expect(across([slanted], false)).toBeLessThan(0.15);
  isOne(across([slanted], true));
  isOne(across([line([['M', 0, 0], ['C', 10, 5, 30, 15, 40, 20]])], true));
  isOne(across([line([['M', 0, 0], ['L', 80, 40]], 0)], true, 0.5));
  expect(across([line([['M', 0, 0], ['L', 40, 20]], 3)], true)).toBeCloseTo(3 * Math.hypot(1, 0.5), 1); // as wide as it is
  // Forty times wider, and turned: a pen that is wide enough one way would be a brush the other way.
  const squashed = (path: PathData, transform: Matrix = [1, 0, 0, 0.025, 0, 0]): Scene => [{ type: 'group', transform, items: [line(path, 1)] }];
  isOne(across(squashed([['M', 0, 0], ['L', 40, 800]]), true));
  isOne(across(squashed([['M', 0, 802], ['L', 40, 802]]), true));
  isOne(inkAlong(painted(squashed([['M', 20.2, 0], ['L', 20.2, 1600]]), { crisp: true }), (i) => [i, 20]));
  isOne(inkAlong(painted(squashed([['M', 0, 802], ['L', 40, 802]], [0, 1, -0.025, 0, 40, 0]), { crisp: true }), (i) => [i, 20]));
});

test('a round stroke shorter than a pixel still paints its caps after snapping', () => {
  const path: PathData = [['M', 20, 20], ['L', 20.1, 20]];
  const at = painted([{ type: 'path', path, stroke: { paint: solid(RED), cap: 'round', width: 10 } }], { crisp: true });
  expect(at(17, 21)).toEqual([255, 0, 0, 255]);
  expect(at(13, 20)[3]).toBe(0);
});

test('crisp lines have longer dashes as they are wider, so that these stay dashes', () => {
  const dashed = (path: PathData): Item => ({ type: 'path', path, stroke: { paint: solid(BLACK), width: 0.25, dash: [0.75, 0.25] } });
  const isDashed = [255, 255, 255, 0, 255, 255, 255, 0];
  const row = painted([dashed([['M', 0, 20], ['L', 40, 20]])], { crisp: true }), down = painted([dashed([['M', 20, 40], ['L', 20, 0]])], { crisp: true });
  expect(isDashed.map((_, i) => row(i, 20)[3])).toEqual(isDashed);
  expect(isDashed.map((_, i) => down(20, 39 - i)[3])).toEqual(isDashed);
  const around = painted([dashed([...rectPath({ x: 4, y: 4, width: 20, height: 20 })])], { crisp: true });
  const square = painted([{ type: 'path', path: [['M', 0, 20], ['L', 40, 20]], stroke: { paint: solid(BLACK), width: 1, cap: 'square', dash: [2, 2] } }], { crisp: true });
  expect(isDashed.map((_, i) => square(i, 20)[3])).toEqual(isDashed);
  // Corners are not quite covered.
  for (const side of [(i: number) => around(4 + i, 4), (i: number) => around(24, 4 + i), (i: number) => around(24 - i, 24), (i: number) => around(4, 24 - i)]) {
    expect(isDashed.map((_, i) => side(i)[3]).slice(1)).toEqual(isDashed.slice(1));
  }
  expect(inkAlong(painted([dashed([['M', 0, 0], ['L', 40, 40]])], { crisp: true }), (i) => [i, i])).toBeGreaterThan(1.2 * inkAlong(painted([dashed([['M', 0, 0], ['L', 40, 40]])]), (i) => [i, i]));
});

test('lines are crisp on layers and in hatches too, but not in a hatch that they would fill', () => {
  const slanted = (size: number): Item => ({ type: 'path', path: [['M', 0, 0], ['L', size, size]], stroke: { paint: solid(BLACK), width: 0.1 } });
  const down = (scene: Scene, crisp = true): number => inkAlong(painted(scene, { crisp }), (i) => [20, i]);
  const faded: Item = { type: 'group', opacity: 0.5, items: [slanted(40), box(30, 0, 5, 5)] };
  expect(down([faded])).toBeGreaterThan(0.45);
  expect(down([faded], false)).toBeLessThan(0.15);
  const hatched = (size: number): Scene => [box(0, 0, 40, 40, { type: 'pattern', tile: [slanted(size)], width: size, height: size })];
  expect(down(hatched(8))).toBeGreaterThan(3); // five lines
  expect(down(hatched(2))).toBeLessThan(6);    // twenty
});

test('a crisp line that is a pixel wide anyway keeps its dashes, however its width is rounded', () => {
  for (const width of [1.4, 2.6]) {
    const at = painted([{ type: 'path', path: [['M', 0, 20], ['L', 40, 20]], stroke: { paint: solid(BLACK), width, dash: [6, 2] } }], { crisp: true });
    expect([29, 30, 31, 32, 37, 38, 39].map((x) => at(x, 20)[3])).toEqual([255, 0, 0, 255, 255, 0, 0]);
    const box: PathData = [['M', 10, 10], ['L', 30, 10], ['L', 30, 30], ['L', 10, 30], ['Z']];
    const around = painted([{ type: 'path', path: box, stroke: { paint: solid(BLACK), width, dash: [2, 2] } }], { crisp: true });
    expect([12, 13, 14, 15, 16, 17].map((x) => around(x, 10)[3])).toEqual([0, 0, 255, 255, 0, 0]);
  }
});

test('a crisp line with a gradient keeps its colors where they are', () => {
  const paint: Paint = { type: 'linear', from: [0, 0], to: [40, 0], stops: [{ at: 0, color: RED }, { at: 0.5, color: RED }, { at: 0.5, color: GREEN }, { at: 1, color: GREEN }] };
  const at = painted([{ type: 'path', path: [['M', 0, 0], ['L', 40, 40]], stroke: { paint, width: 0.2 } }], { crisp: true });
  expect([at(10, 10), at(30, 30)].map(([red = 0, green = 0, , alpha = 0]) => [red > 200, green > 100, alpha > 100])).toEqual([[true, false, true], [false, true, true]]);
});

test('crisp borders cover whole pixels, one at least', () => {
  const border = (y: number, width: number): Item => ({ type: 'path', path: [['M', 0, y], ['L', 40, y]], stroke: { paint: solid(BLACK), width } });
  const at = painted([border(5.1, 0.4), border(20, 2), box(0, 30.3, 40, 0.5, solid(BLACK))], { crisp: true });
  expect([4, 5, 6].map((y) => at(20, y)[3])).toEqual([0, 255, 0]);
  expect([18, 19, 20, 21].map((y) => at(20, y)[3])).toEqual([0, 255, 255, 0]);
  expect([29, 30, 31].map((y) => at(20, y)[3])).toEqual([0, 255, 0]);
});

// ---- text, with a font in which every letter is as wide as it is high ----

function writes(item: Partial<TextItem>, abilities: object = { letterSpacing: '', wordSpacing: '' }) {
  const calls: { text: string; x: number; stretch: number }[] = [];
  let stretch = 1, shift = 0;
  const saved: [number, number][] = [];
  const context = {
    ...abilities,
    canvas: { width: 1000, height: 1000 },
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    save: () => saved.push([stretch, shift]),
    restore: () => ([stretch, shift] = saved.pop()!),
    transform: (a: number, _b: number, _c: number, _d: number, e: number) => { shift += e * stretch; stretch *= a; },
    measureText(this: { font: string; letterSpacing?: string; wordSpacing?: string }, text: string) {
      const size = parseFloat(/([\d.]+)px/.exec(this.font)![1]!);
      return { width: text.length * (size + (parseFloat(this.letterSpacing!) || 0)) + (text.split(' ').length - 1) * (parseFloat(this.wordSpacing!) || 0) };
    },
    fillText: (text: string, x: number) => calls.push({ text, x: x * stretch + shift, stretch }),
  };
  paintScene(context as unknown as Context, [{ type: 'text', x: 100, y: 100, text: 'ab cd', font: { family: 'F', size: 10 }, width: 50, fill: solid(BLACK), ...item }], {});
  return { calls, context: context as typeof context & Record<string, unknown> };
}

test('text of the right width is drawn as it is', () => {
  expect(writes({}).calls).toEqual([{ text: 'ab cd', x: 100, stretch: 1 }]);
});

test('text whose font is narrower here is stretched to its width, from its left edge', () => {
  expect(writes({ width: 60 }).calls).toEqual([{ text: 'ab cd', x: 100, stretch: 1.2 }]);
});

test('spacing is not scaled with the glyphs', () => {
  const { calls, context } = writes({ scale: 0.5, spacing: 2, width: 5 * 5 + 5 * 2 });
  expect(context.letterSpacing).toBe('4px');
  expect(calls[0]!.stretch).toBeCloseTo(0.5);
});

test('a canvas that cannot space letters gets them one by one, from the right in Hebrew', () => {
  expect(writes({ spacing: 2, wordSpacing: 5, width: 65 }, {}).calls.map(({ x }) => x)).toEqual([100, 112, 124, 141, 153]);
  expect(writes({ text: 'אבג', rtl: true, spacing: 2, width: 36 }, {}).calls.map(({ x }) => x)).toEqual([126, 114, 102]);
});

test('text out of sight is not drawn', () => {
  expect(writes({ y: -100 }).calls).toEqual([]);
});

// ---- things that move ----

// Frame after frame on one canvas, as an animation has them: how many canvases the last one made, and what it looks like.
function frames(scenes: readonly Scene[], options: PaintOptions = {}) {
  const context = createCanvas(40, 40).getContext('2d') as unknown as Context;
  let made = 0;
  for (const scene of scenes) {
    made = 0;
    context.clearRect(0, 0, 40, 40);
    paintScene(context, scene, { moving: true, ...options, createCanvas: (width, height) => { made++; return newCanvas(width, height); } });
  }
  return { made, at: (x: number, y: number): number[] => [...context.getImageData(x, y, 1, 1).data] };
}
const moved = (thing: Item, x: number, opacity = 1): Scene => [{ type: 'group', transform: translation(x, 0), opacity, items: [thing] }];

test('a thing that moves is painted once, and from then on drawn where it is', () => {
  const thing: Item = { type: 'group', items: [box(0, 0, 10, 10), box(5, 0, 10, 10, solid(GREEN))], effects: [{ type: 'softEdge', radius: 1 }] };
  expect(frames([moved(thing, 0), moved(thing, 3)]).made).toBeGreaterThan(0);
  const { made, at } = frames([moved(thing, 0), moved(thing, 3), moved(thing, 20.5)]);
  expect(made).toBe(0);
  expect(at(24, 5)).toEqual([255, 0, 0, 255]);
  expect(at(31, 5)).toEqual([0, 128, 0, 255]);
  expect(at(5, 5)[3]).toBe(0);
});

test('a group that will be there again is drawn once on a canvas of its own, and copied wherever it is moved', () => {
  const tile: Item = { type: 'group', items: [box(0, 0, 10, 10), box(5, 0, 10, 10, solid(GREEN))], clip: rectPath({ x: 0, y: 0, width: 12, height: 8 }), isLasting: true };
  const still = { moving: false }, at = (x: number) => moved(tile, x);
  expect(frames([at(0)], still).made).toBe(1); // the next painting is likely to show most of it again
  const { made, at: pixel } = frames([at(0), at(2), at(20.1)], still);
  expect(made).toBe(0);
  expect([pixel(21, 2), pixel(30, 2), pixel(33, 2)[3], pixel(21, 9)[3]]).toEqual([[255, 0, 0, 255], [0, 128, 0, 255], 0, 0]);
});

test('a new one gets its picture at once if the paintings before had something in common, and none while they have not', () => {
  const tiles = Array.from({ length: 6 }, (): Item => ({ type: 'group', items: [box(0, 0, 10, 10), box(5, 0, 10, 10, solid(GREEN))], isLasting: true })), still = { moving: false };
  const madeIn = (...scenes: readonly (readonly number[])[]): number => frames(scenes.map((of) => of.map((i) => ({ type: 'group', transform: translation(i, 0), items: [tiles[i]!] }))), still).made;
  expect(madeIn([0], [1], [2])).toBe(0);
  expect(madeIn([3], [3], [3, 4, 5])).toBe(2);
});

test('one with hardly anything on it, or larger than the canvas, is always drawn anew', () => {
  const large: Item = { type: 'group', items: [box(0, 0, 100, 100), box(5, 0, 10, 10)], isLasting: true }, scenes = [0, 1, 2].map((x) => moved(large, x));
  expect(frames(scenes, { moving: false }).made).toBe(0);
});

test('what a rectangle cuts out of a picture is drawn without a clip, and nothing else', () => {
  const thing: Item = { type: 'group', items: [box(0, 0, 20, 40), box(20, 0, 20, 40, solid(GREEN))] };
  const strip = (x: number, to: number, more: Scene = []): Item => ({ type: 'group', items: [thing, ...more], clip: rectPath({ x, y: 4, width: 10, height: 10 }), transform: translation(to - x, 0) });
  const scene = [strip(25, 0), strip(5, 20, [box(5, 4, 4, 10, solid(BLACK))])], { made, at } = frames([scene, scene, scene]);
  expect(made).toBe(0);
  expect([at(5, 8), at(15, 8)[3], at(22, 8), at(27, 8), at(35, 8)[3], at(5, 2)[3], at(5, 20)[3]]).toEqual([[0, 128, 0, 255], 0, [0, 0, 0, 255], [255, 0, 0, 255], 0, 0, 0]);
  // What reaches out of it is cut.
  expect(frames([0, 1, 2].map(() => [strip(5, 20, [box(0, 0, 40, 40, solid(BLACK))])])).at(35, 8)[3]).toBe(0);
});

test('what is large goes from pixel to pixel, what is small also between them', () => {
  const [large, small] = [30, 10].map((size) => {
    const thing: Item = { type: 'group', items: [box(0, 0, size, size)] };
    return frames([0, 1, 2.4].map((x) => moved(thing, x))).at(2, 5)[3]! / 255;
  });
  expect(large).toBe(1);
  expect(small).toBeCloseTo(0.6, 1);
});

const grown = (thing: Item, scale: number, opacity = 1): Item => ({ type: 'group', transform: [scale, 0, 0, scale, 0, 0], opacity, items: [thing] });
const ROUND: PathData = [['M', 5, 0], ['C', 12, 0, 12, 10, 5, 10], ['C', -2, 10, -2, 0, 5, 0], ['Z']];

test('what grows is as sharp as if it were painted anew, and is not painted for every size', () => {
  const thing: Item = { type: 'group', items: [box(0, 0, 4, 4), box(0, 0, 2, 2, solid(GREEN))] }, sizes = (...scales: readonly number[]) => frames(scales.map((scale) => [grown(thing, scale)]));
  const { at } = sizes(1, 1, 8);
  expect([at(30, 30)[3], at(33, 30)[3]]).toEqual([255, 0]);
  expect([at(14, 5).slice(0, 2), at(17, 5).slice(0, 2)]).toEqual([[0, 128], [255, 0]]);
  expect(sizes(1, 1, 5, 6, 7).made).toBe(0);
  expect(sizes(1, 1, 0.1, 5).made).toBe(0); // it has been as large before
});

test('of two things that pass into each other there is always as much as of one, on canvases that serve again', () => {
  const [a, b] = [0.6, 0.6].map((alpha): Item => ({ type: 'group', items: [box(0, 0, 10, 5, solid([255, 0, 0, alpha])), box(0, 5, 10, 5, solid([255, 0, 0, alpha]))] })) as [Item, Item];
  const passing = (share: number, scale: number): Scene => [box(0, 0, 40, 40, solid([0, 0, 255, 1])), { type: 'group', items: [grown(a, scale, 1 - share), { ...grown(b, scale, share), blend: 'add' } as Item] }];
  const { made, at } = frames([passing(0.1, 3.8), passing(0.2, 3.7), passing(0.5, 3.4), passing(0.7, 3)]);
  expect(made).toBe(0);
  for (const [place, value] of at(12, 12).entries()) expect(value).toBeCloseTo([153, 0, 102, 255][place]!, -1);
  expect(at(35, 35)).toEqual([0, 0, 255, 255]);
});

test('a plain shape is drawn as it is, whatever its size', () => {
  const thing: Item = { type: 'group', items: [{ type: 'path', path: ROUND, fill: solid(RED) }] };
  const { made, at } = frames([1, 1, 3].map((scale) => [grown(thing, scale)]));
  expect(made).toBe(0);
  expect([at(15, 15), at(1, 1)[3]]).toEqual([[255, 0, 0, 255], 0]);
});

test('what was painted for a movement serves the picture that stands still, if it is just as large and in its place', () => {
  const thing: Item = { type: 'group', items: [box(1, 1, 10, 10)], effects: [{ type: 'softEdge', radius: 1 }] }, still = { moving: false };
  const [context, again] = [createCanvas(40, 40), createCanvas(40, 40)].map((canvas) => canvas.getContext('2d') as unknown as Context) as [Context, Context];
  let made = 0;
  const options = { createCanvas: (width: number, height: number) => { made++; return newCanvas(width, height); } }, made1 = (paint: () => void): number => { made = 0; paint(); return made; };
  for (const _ of [1, 2]) paintScene(context, [thing], { ...options, moving: true });
  expect(made1(() => paintScene(again, [thing], { ...options, ...still }))).toBe(0);
  expect([...again.getImageData(6, 6, 1, 1).data]).toEqual([255, 0, 0, 255]);
  again.scale(2, 2);
  expect(made1(() => paintScene(again, [thing], { ...options, ...still }))).toBeGreaterThan(0);
});

test('what is large and very soft is blurred small, and looks the same', () => {
  const sizes: number[] = [], shadow = { type: 'shadow', dx: 0, dy: 0, blur: 40, color: [0, 0, 0, 1] } as const, scene: Scene = [{ type: 'group', effects: [shadow], items: [box(100, 100, 400, 400)] }];
  const context = createCanvas(600, 600).getContext('2d') as unknown as Context;
  paintScene(context, scene, { createCanvas: (width, height) => { sizes.push(width); return newCanvas(width, height); } });
  expect(Math.min(...sizes)).toBeLessThan(200);
  const alpha = (x: number): number => context.getImageData(x, 300, 1, 1).data[3]!;
  expect(alpha(99)).toBeGreaterThan(110);          // half of it at the edge
  expect(alpha(99)).toBeLessThan(140);
  expect(alpha(80)).toBeCloseTo(255 * 0.16, -1.2); // and as much as is left of a normal distribution one deviation out
  expect(alpha(40)).toBeLessThan(4);
});

test('what fades while it moves shows nothing of itself through', () => {
  const thing: Item = { type: 'group', items: [box(0, 0, 10, 10), box(0, 0, 10, 10, solid(GREEN))] };
  const { made, at } = frames([moved(thing, 0, 0.2), moved(thing, 1, 0.4), moved(thing, 2, 0.5)]);
  expect(made).toBe(0);
  expect(at(6, 5)).toEqual([0, 128, 0, 128]);
});

test('a film is another picture in every frame', () => {
  const film = (color: string): LoadedImage => {
    const canvas = createCanvas(10, 10), context = canvas.getContext('2d');
    context.fillStyle = color;
    context.fillRect(0, 0, 10, 10);
    return { source: canvas as unknown as ImageBitmap, width: 10, height: 10, isFilm: true, media: { type: 'video/mp4', data: new Uint8Array() } };
  };
  const thing: Item = { type: 'group', items: [{ type: 'image', image: 'film', bounds: { x: 0, y: 0, width: 10, height: 10 } }] }, images = new Map([['film', film('red')]]);
  const context = createCanvas(40, 40).getContext('2d') as unknown as Context, options = { moving: true, createCanvas: newCanvas };
  for (const x of [0, 1, 2]) paintScene(context, moved(thing, x), { ...options, images });
  paintScene(context, moved(thing, 3), { ...options, images: new Map([['film', film('blue')]]) });
  expect([...context.getImageData(8, 5, 1, 1).data]).toEqual([0, 0, 255, 255]);
});
