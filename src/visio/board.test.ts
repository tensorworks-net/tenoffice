import { expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../core/document/op.ts';
import { fixedFonts } from '../core/fonts/fixed-fonts.ts';
import type { Item, Scene } from '../core/paint/scene.ts';
import { blankDrawing } from './blank.ts';
import { blankBoard, isBoard, toBoard } from './board.ts';
import * as edit from './edit/index.ts';
import { pages } from './layout/index.ts';
import type { VisioDocument } from './model.ts';

const PAGE: Path = ['pages', 0], environment = { fonts: fixedFonts() };
const after = (drawing: VisioDocument, ...edits: readonly ((drawing: VisioDocument) => Edit<unknown>)[]): VisioDocument => edits.reduce((now, make) => applyAll(now, edit.settled(now, make(now)).ops), drawing);
const pageOf = (drawing: VisioDocument) => [...pages(drawing, environment)][0]!;
const all = (scene: Scene): Item[] => scene.flatMap((item) => (item.type === 'group' ? [item, ...all(item.items)] : [item]));
const box = (x: number, y: number) => ({ outline: 'rect', x, y, width: 75, height: 75 }) as const;
const endsOf = (drawing: VisioDocument, i: number) => { const path = [...PAGE, 'shapes', i], view = edit.viewAt(drawing, path)!; return edit.endsOf(view, { width: 612, height: 792, scale: 72 }).map((point) => point.map((value) => Math.round(value * 100) / 100)); };

test('the page of a board is as large as what is on it, in its color', () => {
  const drawing = after(blankBoard({ color: 'FDF8F6', roughness: 0 }), (now) => edit.insertShapes(now, PAGE, [box(-300, -200), box(100, 50)])), page = pageOf(drawing);
  expect(isBoard(drawing.pages[0])).toBe(true);
  expect(Math.abs(page.width - (475 + 24 + 1.5))).toBeLessThan(1);
  expect(Math.abs(page.height - (325 + 24 + 1.5))).toBeLessThan(1);
  expect(page.scene[0]).toMatchObject({ type: 'path', fill: { type: 'solid', color: [0xfd, 0xf8, 0xf6, 1] } });
  expect(pageOf(blankBoard()).width).toBeGreaterThan(0);
});

test('lines are drawn by hand on a board, and with a ruler on a page or where nobody asks for it', () => {
  const curves = (drawing: VisioDocument): number => all(pageOf(after(drawing, (now) => edit.insertShapes(now, PAGE, [box(0, 0)]))).scene).filter((item) => item.type === 'path' && item.path.some(([letter]) => letter === 'C')).length;
  expect(curves(blankBoard())).toBeGreaterThan(0);
  expect(curves(blankBoard({ roughness: 0 }))).toBe(0);
  expect(curves(blankDrawing())).toBe(0);
  expect(curves(toBoard(blankDrawing()))).toBe(0);
});

test('a line stays away from what it holds on to, and points at its middle', () => {
  const id = (drawing: VisioDocument, i: number): string => drawing.pages[0]!.shapes[i]!.id;
  const drawing = after(blankBoard(), (now) => edit.insertShapes(now, PAGE, [box(0, 0), box(200, 0)]), (now) => edit.connectShapes(now, PAGE, { shape: id(now, 0) }, { shape: id(now, 1) }, { route: 'straight' }));
  expect(endsOf(drawing, 2)).toEqual([[78.75, 37.5], [196.25, 37.5]]);
  const moved = after(drawing, (now) => edit.moveShapes(now, edit.selectShapes([...PAGE, 'shapes', 1]), [-200, 200]));
  expect(endsOf(moved, 2)).toEqual([[37.5, 78.75], [37.5, 196.25]]);
});
