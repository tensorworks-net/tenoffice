import { expect, test } from 'vitest';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Item } from '../../core/paint/scene.ts';
import { read, write } from '../files.ts';
import { paintPage } from '../layout/paint.ts';
import type { VisioDocument } from '../model.ts';
import { cellsOf, drawingOf, rowsOf, shapeOf, viewIn } from '../testing.ts';
import * as edit from './index.ts';

const half = 1 / 24, path = ['pages', 0, 'shapes', 0], layer = cellsOf({ NoFill: 1 });
const across = rowsOf(['MoveTo', { X: 1, Y: 3 }], ['LineTo', { X: 3 - half, Y: 3 }], ['ArcTo', { X: 3 + half, Y: 3, A: -half }], ['LineTo', { X: 5, Y: 3 }]);
const up = rowsOf(['MoveTo', { X: 3, Y: 1 }], ['LineTo', { X: 3, Y: 5 }]);
const line = { ObjType: 2, ShapeRouteStyle: 16, LinePattern: 1, Height: 6, Width: 6, PinX: 0, PinY: 0, LocPinX: 0, LocPinY: 0 };
const master = { id: '1', name: 'Connector', sheet: { cells: {}, sections: {} }, shapes: [shapeOf('9', line, { sections: {
  Geometry1: { ...rowsOf(['MoveTo', { X: 1, Y: 3 }], ['LineTo', { X: 1, Y: 4 }], ['LineTo', { X: 2, Y: 4 }]), cells: layer },
} })] };
const pair = drawingOf([
  shapeOf('1', { BeginX: 1, BeginY: 3, EndX: 5, EndY: 3, ConFixedCode: 6 }, { master: '1', sections: { Geometry1: across } }),
  shapeOf('2', { BeginX: 3, BeginY: 1, EndX: 3, EndY: 5 }, { master: '1', sections: { Geometry1: { rows: { ...up.rows, '3': { type: 'LineTo', deleted: true, cells: {} } } } } }),
], { masters: [master] });
const done = (document: VisioDocument, editOf: Edit<unknown>) => applyAll(document, edit.settled(document, editOf).ops);
const set = (document: VisioDocument, settings: Partial<edit.PageJumps>) => done(document, edit.setPageJumps(document, undefined, 0, settings));
const kinds = (item: Item): string => item.type === 'group' ? item.items.map(kinds).join(' ') : item.type === 'path' ? item.path.map(([kind]) => kind).join('') : '';
const lines = (document: VisioDocument) => paintPage(document, document.pages[0]!, { fonts: fixedFonts() }).map(kinds);
const first = (document: VisioDocument) => viewIn(document, '1').sheet.sections['Geometry1'];

test('a jump already in the file moves to the other line, can change style and leaves no bend handles', async () => {
  expect(lines(pair)).toEqual(['MLCCL', 'ML']);
  expect(edit.bendsOf(pair, path)).toHaveLength(1);
  const gap = set(pair, { style: 'gap' });
  expect(lines(gap)).toEqual(['MLML', 'ML']);
  expect(first(gap)?.rows['3']?.type).toBe('MoveTo');
  for (const doc of [gap, await read(await write(gap)), await read(await write(gap, 'vdx'))]) {
    expect(edit.bendsOf(doc, path)).toHaveLength(1);
    const vertical = set(doc, { which: 'upright', style: 'arc' });
    expect(first(vertical)?.rows['3']?.deleted).toBe(true);
    expect(lines(vertical)).toEqual(['ML', 'MLCCL']);
    expect(lines(set(vertical, { which: 'none' }))).toEqual(['ML', 'ML']);
    expect(lines(set(vertical, { style: 'square' }))).toEqual(['ML', 'MLLLLL']);
  }
  expect(first(pair)).toBe(across);
});

test('a change elsewhere leaves the stored jump alone until the peer goes away', () => {
  const other = done(pair, edit.setCell(pair, undefined, path, 'LineColor', 3));
  expect(first(other)).toBe(across);
  expect(lines(done(other, edit.deleteShapes(other, edit.selectShapes(['pages', 0, 'shapes', 1]))))).toEqual(['ML']);
  expect(lines(done(pair, edit.setLineJumps(pair, edit.selectShapes(path), 'never')))).toEqual(['ML', 'ML']);
});

test('a saved crossing identifies the last routed connector even below its peer', async () => {
  const last = applyAll(pair, [{ path: ['pages', 0, 'sheet', 'cells', 'LineJumpCode'], set: { value: 3 } }]);
  for (const drawing of [last, await read(await write(last)), await read(await write(last, 'vdx'))]) {
    expect(lines(drawing)).toEqual(['MLCCL', 'ML']);
    expect(lines(set(drawing, { style: 'gap' }))).toEqual(['MLML', 'ML']);
    expect(lines(set(drawing, { which: 'none' }))).toEqual(['ML', 'ML']);
  }
});

test('page choices and both size factors survive both saves without rounding untouched settings', async () => {
  const first = { which: 'lower', style: 'sevenSides', horizontal: 'down', vertical: 'right', factorX: 1.5, factorY: 0 } as const;
  const document = set(pair, first);
  for (const doc of [document, await read(await write(document)), await read(await write(document, 'vdx'))]) {
    expect(edit.pageJumpsOf(viewIn(doc, '1').page)).toEqual(first);
    expect(edit.setPageJumps(doc, undefined, 0, first).ops).toHaveLength(0);
    const last = set(doc, { which: 'last' });
    expect(edit.pageJumpsOf(viewIn(last, '1').page)).toEqual({ ...first, which: 'last' });
    expect(last.pages[0]!.sheet.cells['LineJumpCode']?.value).toBe(3);
  }
  expect(edit.pageJumpsOf(viewIn(pair, '1').page).factorX).toBeCloseTo(2 / 3);
  expect(() => set(pair, { factorX: NaN })).toThrow(RangeError);
  expect(() => set(pair, { factorY: -1 })).toThrow(RangeError);
});

test('leave authored arcs, cell formulas and references to numbered geometry rows intact', () => {
  const cell = [...path, 'sections', 'Geometry1', 'rows', '3', 'cells', 'A'];
  const other = ['pages', 0, 'shapes', 1, 'cells', 'Price'];
  for (const document of [
    applyAll(pair, [{ path: cell, set: { value: half } }]),
    applyAll(pair, [{ path: cell, set: { value: -half, formula: 'GUARD(-1/24)' } }]),
    applyAll(pair, [{ path: other, set: { value: -half, formula: 'Sheet.1!Geometry1.A3' } }]),
    applyAll(pair, [{ path: [...path, 'cells', 'Price'], set: { value: -half, formula: 'Geometry1.A3' } }]),
  ]) expect(first(set(document, { which: 'none' }))).toEqual(first(document));
});

test('leave other polylines in place even where an automatic jump would fit', () => {
  const square = set(pair, { style: 'square' }), at = [...path, 'sections', 'Geometry1', 'rows', '3', 'cells', 'A'];
  const curve = first(square)!.rows['3']!.cells['A']!;
  expect(curve.formula).toMatch(/^POLYLINE\(1,1,/);
  const different = 'POLYLINE(1,1,2.96,3.5,3.04,3.5)';
  for (const change of [
    { ...curve, value: different, formula: different },
    { ...curve, formula: `GUARD(${curve.formula})` },
    { ...curve, refBy: ['4'] },
  ]) {
    const edited = applyAll(square, [{ path: at, set: change }]);
    expect(first(set(edited, { which: 'none' }))).toEqual(first(edited));
  }
});
