import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { createDrawing } from '../create.ts';
import { newId } from '../edit/context.ts';
import { moveShapes } from '../edit/index.ts';
import { drawnOf, isDrawn, named, withDrawn } from './drawn.ts';

const box = (name: string, x: number) => ({ name, x, y: 100, width: 100, height: 60, outline: 'rect' });
const drawing = createDrawing({ pages: [{ shapes: [box('a', 100), box('b', 300)] }] }), first = drawing.pages[0]!;
const moved = applyAll(drawing, moveShapes(drawing, { shapes: [{ path: ['pages', 0, 'shapes', 0] }] }, [36, 0])!.ops);
const sent = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

test('what is dragged is seen by the others before it is let go of', () => {
  const drawn = drawnOf(drawing, moved, 0)!;
  expect(drawn.shapes).toHaveLength(1);
  expect(withDrawn(drawing, [sent(named(drawing, drawn))]).pages[0]!.shapes).toEqual(moved.pages[0]!.shapes);
  expect(drawnOf(drawing, drawing, 0)).toBeUndefined();
});

test('what is new is laid over the page, whatever number it has', () => {
  const added = { ...drawing, pages: [{ ...first, shapes: [...first.shapes, { ...first.shapes[0]!, id: newId(first) }] }] }, drawn = named(drawing, drawnOf(drawing, added, 0)!);
  expect(withDrawn(added, [drawn]).pages[0]!.shapes).toHaveLength(4);
});

test('what comes from others is only taken if it is a shape', () => {
  expect(isDrawn(sent(drawnOf(drawing, moved, 0)))).toBe(true);
  for (const wrong of [null, {}, { page: '0' }, { page: '0', shapes: [{}] }, { page: '0', shapes: [{ ...first.shapes[0]!, cells: { PinX: 'x' } }] }]) expect(isDrawn(wrong)).toBe(false);
  expect(withDrawn(drawing, [{ page: 'none', shapes: first.shapes }])).toBe(drawing);
});
