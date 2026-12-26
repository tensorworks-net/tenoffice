import { expect, test } from 'vitest';
import type { Rgba } from '../../color.ts';
import { rectPath, solid, translation, type GroupItem, type Item, type Paint, type Scene } from '../../paint/scene.ts';
import type { Drawing } from '../model.ts';
import { withoutColors } from './tones.ts';

const RED: Rgba = [255, 0, 0, 1], NAVY: Rgba = [0, 0, 80, 1], WHITE: Rgba = [255, 255, 255, 1], BLACK: Rgba = [0, 0, 0, 1];
const box = (color: Rgba, line?: Rgba): Item => ({ type: 'path', path: rectPath({ x: 0, y: 0, width: 100, height: 50 }), fill: solid(color), ...(line && { stroke: { paint: solid(line), width: 2 } }) });
const word = (color: Rgba, x = 10): Item => ({ type: 'text', text: 'word', x, y: 30, width: 30, font: { family: 'Arial', size: 12 }, fill: solid(color) });
const text = (color: Rgba): Item => ({ type: 'group', items: [word(color)] }); // as text is painted: by itself
const drawn = (items: Scene, look: Partial<Drawing> = {}): GroupItem => ({ type: 'group', items, source: { type: 'shape', id: '1', ...look } });
const flat = (scene: Scene): Exclude<Item, GroupItem>[] => scene.flatMap((item) => (item.type === 'group' ? flat(item.items) : [item]));
const luma = (paint: Paint | undefined): number | undefined => (paint?.type === 'solid' ? paint.color[0] : undefined);
// Fill and line of each item.
const seen = (scene: Scene, view: 'gray' | 'blackWhite') => flat(withoutColors(scene, view)).map((item) => (item.type === 'image' ? item.filters : [luma(item.fill), luma(item.stroke?.paint)]));

test('without colors a fill is gray, a line and text are black', () => {
  expect(seen([drawn([box(RED, RED), word(RED)])], 'gray')).toEqual([[76, 0], [0, undefined]]);
});

test('in pure black and white a fill is white, and has a line if it had none', () => {
  expect(seen([drawn([box(RED), text(RED)])], 'blackWhite')).toEqual([[255, 0], [0, undefined]]);
  expect(flat(withoutColors([drawn([box(RED, RED)])], 'blackWhite'))[0]).toMatchObject({ stroke: { width: 2 } });
});

test('light letters stay so on something dark, and only there', () => {
  const both = [drawn([box(NAVY)]), { type: 'group', transform: translation(5, 5), items: [word(WHITE), word(WHITE, 200)] } as const];
  expect(seen(both, 'gray').slice(1)).toEqual([[255, undefined], [0, undefined]]);
  expect(seen(both, 'blackWhite').slice(1)).toEqual([[0, undefined], [0, undefined]]);
});

test('a bullet that is drawn is a letter, and what is behind letters is a highlight', () => {
  const line: Item = { type: 'group', tag: { role: 'P' }, items: [box(RED), word(NAVY), { type: 'group', tag: { role: 'Lbl' }, items: [{ type: 'group', items: [box(RED)] }] }] };
  expect(seen([drawn([line])], 'blackWhite')).toEqual([[255, undefined], [0, undefined], [0, undefined]]);
});

test('what a drawing says of itself comes first', () => {
  const look = (blackWhite: string) => seen([drawn([box(RED, NAVY), word(RED)], { blackWhite } as Partial<Drawing>)], 'blackWhite');
  expect(look('gray')).toEqual([[76, 9], [76, undefined]]);
  expect(look('invGray')[0]).toEqual([179, 246]);
  expect(look('grayWhite')[0]).toEqual([255, 9]);
  expect(look('black')[0]).toEqual([0, 0]);
  expect(look('hidden')).toEqual([]);
  expect(withoutColors([drawn([box(RED)], { blackWhite: 'clr' } as Partial<Drawing>)], 'gray')).toMatchObject([{ items: [box(RED)] }]);
});

test('pictures and charts are gray in both, and the background of a slide is not there', () => {
  const picture: Item = { type: 'image', image: 'a', bounds: { x: 0, y: 0, width: 10, height: 10 } };
  const scene: Scene = [{ ...box(NAVY), source: 'background' }, drawn([picture], { type: 'picture' }), drawn([box(RED), word(RED)], { type: 'chart' } as Partial<Drawing>)];
  for (const view of ['gray', 'blackWhite'] as const) expect(seen(scene, view)).toEqual([[{ type: 'grayscale' }], [76, undefined], [76, undefined]]);
});

test('letters lose their shadow, a drawing keeps it without its color', () => {
  const shadow = { type: 'shadow', dx: 1, dy: 1, blur: 2, color: RED } as const;
  const [letters, drawing] = withoutColors([{ type: 'group', items: [word(BLACK)], effects: [shadow] }, { type: 'group', items: [box(RED)], effects: [shadow] }], 'gray') as GroupItem[];
  expect([letters!.effects, drawing!.effects]).toEqual([undefined, [{ ...shadow, color: [76, 76, 76, 1] }]]);
});
