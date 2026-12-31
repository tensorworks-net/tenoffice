// The same geometry and display order must be used by the pointer, the editor and readers of the page.
import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { richText } from '../../core/text/text.ts';
import { newPage } from '../blank.ts';
import { pickedIn, selectShapes } from '../edit/context.ts';
import { holdableAt, standingOn } from '../input/places.ts';
import type { VisioShape } from '../model.ts';
import { cellsOf, drawingOf, rowsOf, shapeOf } from '../testing.ts';
import { accessPage } from './access.ts';
import { caretAt, hitTest, paintPage } from './index.ts';

const environment = { fonts: fixedFonts() }, P = ['pages', 0], at = (i: number) => [...P, 'shapes', i];
const cells = { Width: 2, Height: 1, PinX: 0, PinY: 0 };
const sections = { Geometry1: rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 2, Y: 0 }],
  ['LineTo', { X: 2, Y: 1 }], ['LineTo', { X: 0, Y: 1 }], ['LineTo', { X: 0, Y: 0 }]) };
const inner = shapeOf('2', cells, { sections });
const group = (mode: number, shapes: readonly VisioShape[] = [inner]) =>
  shapeOf('1', { ...cells, DisplayMode: mode }, { type: 'group', shapes, sections });

test('lines described by part numbers announce both connected shapes', () => {
  const drawing = drawingOf([shapeOf('1', cells, { name: 'Start' }), shapeOf('2', cells, { name: 'Finish' }), shapeOf('3', { BeginX: 1, EndX: 2 })]);
  const page = { ...drawing.pages[0]!, connects: [{ from: '3', fromPart: 9, to: '1' }, { from: '3', fromPart: 12, to: '2' }] };
  expect(accessPage({ ...drawing, pages: [page] }, page, environment).children?.[2]?.name).toMatch(/Start.*Finish/);
});

test('the group may cover its members, stand behind them or only show them', () => {
  const hit = (shape: VisioShape) => hitTest(drawingOf([shape]), P, 72, 576, environment);
  expect(hit(group(2))?.shape).toBe('1');
  expect(hit(group(1))?.shape).toBe('2');
  expect(hit(group(0))?.shape).toBe('2');
  expect(hit(group(0, []))).toBeUndefined();
  expect(hit({ ...inner, type: 'guide' })).toBeUndefined();
});

test('a deleted member does not shift paths or leave an extra shape in a multiple selection', () => {
  const gone = shapeOf('3', cells, { deleted: true }), drawing = drawingOf([gone, group(1, [{ ...gone, id: '4' }, inner])]);
  const shown = [...at(1), 'shapes', 1];
  expect(hitTest(drawing, P, 72, 576, environment)?.path).toEqual(shown);
  expect(accessPage(drawing, drawing.pages[0]!, environment).children?.[0]?.path).toEqual(['shapes', 1]);
  expect(standingOn(drawing, P).map(({ path }) => path)).toEqual([at(1)]);
  expect(pickedIn(drawing, selectShapes(shown, at(1), at(1))).map(({ path }) => path)).toEqual([at(1)]);
  const moved = { ...drawing, pages: [newPage('3', 'Other'), drawing.pages[0]!] };
  expect(standingOn(moved, ['pages', 1])[0]!.path).toEqual(['pages', 1, 'shapes', 1]);
});

test('a hidden group with a collective effect leaves members on paper only', () => {
  const effects: Record<string, number>[] = [{ GlowSize: 0.25, GlowColorTrans: 1 }, { ReflectionSize: 0.5 }, { ShdwPattern: 1, ShapeShdwShow: 2 }];
  for (const effect of effects) {
    const drawing = drawingOf([shapeOf('1', { ...cells, DisplayMode: 0, ...effect }, { type: 'group', shapes: [inner], sections })]), page = drawing.pages[0]!;
    expect(paintPage(drawing, page, environment)).toEqual([]);
    expect(hitTest(drawing, P, 72, 576, environment)).toBeUndefined();
    expect(standingOn(drawing, P)).toEqual([]);
    expect(holdableAt(drawing, P, [72, 576], 4)).toBeUndefined();
    const [printed] = paintPage(drawing, page, { ...environment, printing: true });
    expect(printed).toMatchObject({ items: [{ source: { shape: '2' } }] });
    expect(printed).not.toHaveProperty('effects');
  }
});

test('a shape inherited only from a master is reached through the instance', () => {
  const master = { id: '8', name: 'Unit', sheet: { cells: {}, sections: {} }, shapes: [group(1)] };
  const drawing = drawingOf([shapeOf('5', cells, { type: 'group', master: '8' })], { masters: [master] });
  expect(hitTest(drawing, P, 72, 576, environment)).toMatchObject({ shape: '5.2', path: at(0) });
});

test('a line cannot snap to a member of a hidden group', () => {
  const page = newPage('0', 'Hidden'), shape = group(1);
  const sheet = { ...page.sheet, sections: { Layer: { rows: { 0: { cells: cellsOf({ Visible: 0 }) } } } } };
  const drawing = drawingOf([], { pages: [{ ...page, sheet, shapes: [{ ...shape, cells: { ...shape.cells, LayerMember: { value: 0 } } }] }] });
  expect(holdableAt(drawing, P, [72, 576], 4)).toBeUndefined();
});

test('an open angle has a selectable fill unless NoFill is set, and invisible strokes do not take the pointer', () => {
  const open = rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 2, Y: 0 }], ['LineTo', { X: 2, Y: 1 }]);
  const drawing = drawingOf([shapeOf('1', cells, { sections: { Geometry1: open } })]);
  expect(hitTest(drawing, P, 100, 600, environment)?.part).toBe('inside');
  expect(hitTest(drawing, P, 20, 550, environment)).toBeUndefined();
  const unfilled = drawingOf([shapeOf('1', cells, { sections: { Geometry1: { ...open, cells: cellsOf({ NoFill: 1 }) } } })]);
  expect(hitTest(unfilled, P, 100, 600, environment)).toBeUndefined();
  for (const [key, value] of [['LinePattern', 0], ['LineColorTrans', 1]] as const) {
    const none = drawingOf([shapeOf('1', { ...cells, [key]: value, FillPattern: 0 }, { sections })]);
    expect(hitTest(none, P, 0, 600, environment)).toBeUndefined();
  }
});

test('a pointer can find vertical text and text outside the frame and respects the zoom tolerance', () => {
  const drawing = drawingOf([shapeOf('1', { ...cells, TextDirection: 1, TxtPinX: 4, TextBkgnd: 3 }, { text: richText('abc'), sections })]);
  const from = caretAt(drawing, { path: [...at(0), 'text'], offset: 1 }, environment)!;
  const [x, y] = from.from;
  expect(hitTest(drawing, P, (x + from.to[0]) / 2, y, environment)).toMatchObject({ shape: '1', part: 'text', offset: 1 });
  expect(hitTest(drawing, P, -5, 600, environment)).toBeUndefined();
  expect(hitTest(drawing, P, -5, 600, environment, { tolerance: 6 })?.part).toBe('outline');
  const page = drawing.pages[0]!, scene = paintPage(drawing, page, environment);
  expect(paintPage(drawing, page, environment)).toBe(scene);
  expect(paintPage(drawing, page, { ...environment, printing: true })).not.toBe(scene);
});
