import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { createDrawing } from '../create.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { sizeOf } from '../resolve/pages.ts';
import { viewIn } from '../testing.ts';
import { frameOf, isLine, mergeShapes, offsetShapes, selectShapes, settled, type Merging } from './index.ts';

const RED = { fill: { type: 'solid', color: { type: 'rgb', rgb: 'cc3300' } } } as const;
const boxes = (): VisioDocument => createDrawing({ pages: [{ shapes: [{ x: 72, y: 72, width: 144, height: 144, text: 'One', look: RED }, { x: 144, y: 144, width: 144, height: 144 }] }] });
const pick = (...at: readonly number[]) => selectShapes(...at.map((i) => ['pages', 0, 'shapes', i]));
const changed = (drawing: VisioDocument, change: { ops: ReturnType<typeof mergeShapes>['ops']; selection: ReturnType<typeof pick>; ids: readonly string[] }): VisioDocument => applyAll(drawing, settled(drawing, change).ops);
const frames = (drawing: VisioDocument, ids: readonly string[]) => ids.map((id) => { const { x, y, width, height } = frameOf(viewIn(drawing, id), sizeOf(drawing, drawing.pages[0]!)); return [x, y, width, height].map(Math.round); });

test('pieces are new shapes with the look of the first and no text, in both XML formats', async () => {
  const drawing = boxes(), change = mergeShapes(drawing, pick(0, 1), 'fragment'), made = changed(drawing, change);
  expect(change.selection.shapes).toHaveLength(3);
  for (const doc of [made, await read(await write(made)), await read(await write(made, 'vdx'))]) {
    expect(doc.pages[0]!.shapes.map(({ id }) => id)).toEqual(change.ids);
    expect(frames(doc, change.ids)).toEqual([[72, 72, 144, 144], [144, 144, 72, 72], [144, 144, 144, 144]]);
    for (const id of change.ids) {
      const view = viewIn(doc, id);
      expect([String(view.value('FillForegnd')).toLowerCase(), view.text]).toEqual(['#cc3300', undefined]);
    }
  }
});

test('what is cut into straight pieces are lines with two ends', async () => {
  const drawing = createDrawing({ pages: [{ shapes: [{ x: 72, y: 72, width: 144, height: 144 }], lines: [{ from: [36, 144], to: [252, 144], route: 'straight' }] }] });
  const change = mergeShapes(drawing, pick(0, 1), 'trim'), made = changed(drawing, change);
  for (const doc of [made, await read(await write(made)), await read(await write(made, 'vdx'))]) {
    const views = change.ids.map((id) => viewIn(doc, id)), size = sizeOf(doc, doc.pages[0]!);
    expect(views.map(isLine)).toEqual([false, false, true, true, true, true]);
    expect(views.flatMap((view) => outlinesOf(view, size.scale)).some(({ filled }) => filled)).toBe(false);
    expect(frames(doc, change.ids.slice(3))).toEqual([[36, 144, 36, 0], [72, 144, 144, 0], [216, 144, 36, 0]]);
  }
});

test('one shape alone is cut where it crosses itself, or left alone', () => {
  const apart = createDrawing({ pages: [{ shapes: [{ x: 0, y: 0, width: 72, height: 72 }, { x: 144, y: 0, width: 72, height: 72 }] }] });
  const cases: readonly (readonly [Merging, readonly number[]])[] = [['fragment', [0]], ['trim', [0]], ['trim', [0, 1]], ['union', [0]]];
  for (const [how, picked] of cases) expect(mergeShapes(apart, pick(...picked), how).ops).toEqual([]);
  const bow = createDrawing({ pages: [{ shapes: [{ x: 0, y: 0, width: 72, height: 72, path: [['M', 0, 0], ['L', 72, 72], ['L', 72, 0], ['L', 0, 72], ['Z']] }] }] });
  expect(mergeShapes(bow, pick(0), 'fragment').ids).toHaveLength(2);
  expect(mergeShapes(bow, pick(0), 'trim').ids).toHaveLength(3);
});

test('lines beside an outline come on top, and the shapes stay', async () => {
  const drawing = boxes(), change = offsetShapes(drawing, pick(1, 0), 18), made = changed(drawing, change);
  for (const doc of [made, await read(await write(made)), await read(await write(made, 'vdx'))]) {
    expect(doc.pages[0]!.shapes).toHaveLength(6);
    expect(frames(doc, change.ids)).toEqual([[126, 126, 180, 180], [162, 162, 108, 108], [54, 54, 180, 180], [90, 90, 108, 108]]);
  }
  // no room inside, and nothing to do
  expect(offsetShapes(drawing, pick(0), 72).ids).toHaveLength(1);
  expect(offsetShapes(drawing, pick(0), 0).ops).toEqual([]);
});

test('a circle beside a circle is one, and a line beside a line', () => {
  const drawing = createDrawing({ pages: [{ shapes: [{ x: 72, y: 72, width: 144, height: 144, outline: 'ellipse' }], lines: [{ from: [36, 300], to: [252, 300] }] }] });
  const change = offsetShapes(drawing, pick(0, 1), 18), made = changed(drawing, change), views = change.ids.map((id) => viewIn(made, id));
  expect(views.slice(0, 2).map((view) => view.rowType('Geometry1', view.rows('Geometry1')[0]!))).toEqual(['Ellipse', 'Ellipse']);
  expect(views.slice(2).map(isLine)).toEqual([true, true]);
  expect(frames(made, change.ids)).toEqual([[54, 54, 180, 180], [90, 90, 108, 108], [36, 318, 216, 0], [36, 282, 216, 0]]);
});

test('thousands of pieces are made with a few changes', () => {
  const shapes = Array.from({ length: 50 }, (_, i) => (i < 25 ? { x: i * 10, y: 0, width: 1, height: 400 } : { x: 0, y: (i - 25) * 10, width: 400, height: 1 }));
  const drawing = createDrawing({ pages: [{ shapes }] }), change = mergeShapes(drawing, pick(...shapes.keys()), 'fragment');
  expect(change.ids.length).toBeGreaterThan(24 * 24);
  expect(change.ops.length).toBeLessThan(300);
});
