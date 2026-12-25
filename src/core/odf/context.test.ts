import { expect, test } from 'vitest';
import type { Drawing } from '../drawing/model.ts';
import { xml } from '../package/xml.ts';
import { drawingIds, joinedIds } from './context.ts';

const shape = (id: string): Drawing => ({ type: 'shape', id });
const joining = (start: string, end: string): Drawing => ({ type: 'shape', id: 'line', connector: { start: { shape: start, site: 0 }, end: { shape: end, site: 1 } } });

test('drawings keep the ids that they have in the file, others get numbers', () => {
  const id = drawingIds();
  expect([xml('draw:rect', { 'xml:id': 'id1' }), xml('draw:rect'), xml('draw:rect', { 'draw:id': 'id2' }), xml('draw:rect', { 'xml:id': 'id1' })].map((element) => id(element))).toEqual(['id1', '1', 'id2', '2']);
});

test('only drawings that a connector is joined to have an id in the file, and no two the same', () => {
  const group: Drawing = { type: 'group', id: '7', inner: { x: 0, y: 0, width: 1, height: 1 }, children: [joining('5', 'drawing5')] };
  const idOf = joinedIds([shape('5'), shape('drawing5'), shape('6'), group]);
  expect(['5', 'drawing5', '6'].map(idOf)).toEqual(['drawing5_', 'drawing5', undefined]);
});
