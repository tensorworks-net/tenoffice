import { expect, test } from 'vitest';
import type { Frame, Shape } from '../model.ts';
import { isAlike, shiftOf, showsBackground } from './moved.ts';

const frame: Frame = { x: 10, y: 20, width: 30, height: 40 };
const box: Shape = { type: 'shape', id: '1', name: 'Box', frame, geometry: { preset: 'rect' } };
const at = (more: Partial<Frame>): Shape => ({ ...box, frame: { ...frame, ...more } });

test('a drawing is somewhere else if nothing but its place is another', () => {
  expect(shiftOf(box, at({ x: 15, y: 18 }))).toEqual([5, -2]);
  expect(shiftOf(box, { ...at({ x: 11 }), id: '2', name: 'Copy' })).toEqual([1, 0]);
  expect([at({ width: 31 }), at({ rotation: 10 }), at({ flipH: true }), { ...box, description: 'new' }, { ...box, geometry: { preset: 'rect' } as const }].map((now) => shiftOf(box, now))).toEqual([undefined, undefined, undefined, undefined, undefined]);
  const { frame: _, ...nowhere } = box;
  expect([shiftOf(nowhere, box), shiftOf(box, nowhere)]).toEqual([undefined, undefined]);
});

test('what was taken away tells two drawings apart as well as what was added', () => {
  const described = { ...box, description: 'a box' };
  expect([isAlike(box, described), isAlike(described, box), isAlike(described, { ...described, id: '3' })]).toEqual([false, false, true]);
});

test('a group shows the background if something in it does', () => {
  const inner = { x: 0, y: 0, width: 1, height: 1 }, group = (shape: Shape) => ({ type: 'group', id: 'g', name: '', frame, inner, children: [shape] } as const);
  expect([showsBackground(group(box)), showsBackground(group({ ...box, backgroundFill: true }))]).toEqual([false, true]);
});
