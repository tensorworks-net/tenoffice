import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { setCell } from '../edit/cells.ts';
import { settled } from '../edit/settle.ts';
import { read, write } from '../files.ts';
import { evaluate } from '../formula/evaluate.ts';
import { parseFormula, placeOf } from '../formula/parse.ts';
import type { Section } from '../model.ts';
import { cellsOf, drawingOf, PLACED, rowsOf, shapeOf, viewIn } from '../testing.ts';
import { Place } from './sheets.ts';

const runOn = (section: Section = { rows: {} }) => {
  const drawing = drawingOf([shapeOf('1', { ...PLACED, Width: 4, Height: 3 }, { sections: { Geometry1: section } })]);
  const place = new Place(viewIn(drawing, '1', true), placeOf('Value', 'User', 'Test'), 0);
  return (formula: string) => evaluate(parseFormula(formula), place);
};

test('rectangle sectors are numbered counterclockwise and the option breaks ties on the diagonals', () => {
  const run = runOn();
  for (const [x, y, option, result] of [[0, 0, 0, 0], [1, 2, 0, 1], [1, 2, 1, 2], [-1, -2, 0, 3], [-1, -2, 1, 4], [1, -7, 0, 4]]) {
    expect(run(`RECTSECT(1IN,2IN,${x}IN,${y}IN,${option})`)).toBe(result);
  }
});

test('hidden construction paths stay in local inches, with positive offsets to the left', () => {
  const geometry = rowsOf(['RelMoveTo', { X: 0, Y: 0 }], ['RelLineTo', { X: 1, Y: 0 }], ['RelLineTo', { X: 1, Y: 1 }]);
  const run = runOn({ ...geometry, cells: cellsOf({ NoShow: 1 }) });
  expect(run('PATHLENGTH(Geometry1.Path)')).toBe(7);
  expect(run('PATHLENGTH(IF(Width>3,IF(Height>2,Geometry1.Path,Geometry2.Path),Geometry3.Path))')).toBe(7);
  expect(run('PATHLENGTH(Geometry1.Path,2)')).toBe(3);
  expect(run('NEARESTPOINTONPATH(Geometry1.Path,5,2)')).toBeCloseTo(6 / 7);
  expect(run('POINTALONGPATH(Geometry1.Path,NEARESTPOINTONPATH(Geometry1.Path,5,2),0.25IN)')).toEqual({ x: 3.75, y: 2 });
  expect(run('POINTALONGPATH(Geometry1.Path,0.5,-1,1)')).toEqual({ x: 2, y: -1 });
  expect(run('POINTALONGPATH(Geometry1.Path,0.5,,2)')).toEqual({ x: 4, y: 1.5 });
  expect(run('ANGLEALONGPATH(Geometry1.Path,0.25,2)')).toBeCloseTo(Math.PI / 2);
  expect(run('PATHSEGMENT(Geometry1.Path,0.55)')).toBe(1);
  expect(run('PATHSEGMENT(Geometry1.Path,1)')).toBe(2);
  expect(() => run('PATHLENGTH(Geometry1.Path,0)')).toThrow('#REF!');
  expect(() => run('ANGLEALONGPATH(Geometry1.Path,0,3)')).toThrow('#REF!');
  expect(() => run('NEARESTPOINTONPATH(Geometry2.Path,1,1)')).toThrow('#REF!');
});

test('a move adds no length, and a semicircle remains one segment even though drawn with several curves', () => {
  const run = runOn(rowsOf(['MoveTo', { X: 0, Y: 0 }], ['ArcTo', { X: 2, Y: 0, A: 1 }], ['MoveTo', { X: 8, Y: 2 }], ['LineTo', { X: 9, Y: 2 }]));
  expect(run('PATHLENGTH(Geometry1.Path,1)')).toBeCloseTo(Math.PI, 5);
  expect(run('PATHLENGTH(Geometry1.Path)')).toBeCloseTo(Math.PI + 1, 5);
  expect(run('POINTALONGPATH(Geometry1.Path,0.5,,1)')).toEqual({ x: expect.closeTo(1, 6), y: expect.closeTo(-1, 6) });
  expect(run('NEARESTPOINTONPATH(Geometry1.Path,1,-2)')).toBeCloseTo(Math.PI / 2 / (1 + Math.PI), 5);
  expect(run('ANGLEALONGPATH(Geometry1.Path,0.5,1)')).toBeCloseTo(0, 5);
  expect(run('POINTALONGPATH(Geometry1.Path,0.5,,2)')).toEqual({ x: 8.5, y: 2 });
  expect(run('PATHSEGMENT(Geometry1.Path,0.9)')).toBe(2);
});

test('a dependent shape follows an edited path through save and reopen', async () => {
  const line = shapeOf('1', PLACED, { sections: { Geometry1: rowsOf(['MoveTo', { X: 0, Y: 1 }], ['LineTo', { X: [2, 'Width'], Y: 1 }]) } });
  const marker = shapeOf('2', { ...PLACED, PinX: [1, 'PNTX(POINTALONGPATH(Sheet.1!Geometry1.Path,0.5))'], Width: [2, 'PATHLENGTH(Sheet.1!Geometry1.Path)'] });
  const before = drawingOf([line, marker]), edit = setCell(before, undefined, ['pages', 0, 'shapes', 0], 'Width', 8);
  const after = applyAll(before, settled(before, edit).ops);
  for (const drawing of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    expect(drawing.pages[0]!.shapes[1]!.cells).toMatchObject({ PinX: { value: 4 }, Width: { value: 8 } });
  }
});

test('EVALCELL measures a path in the target and parameters in the caller across edits and saves', async () => {
  const formula = 'POINTALONGPATH(Geometry1.Path,ARG("fraction",0.5),ARG("side offset",0))';
  const line = shapeOf('1', PLACED, { sections: {
    Geometry1: rowsOf(['MoveTo', { X: 0, Y: 1 }], ['LineTo', { X: [2, 'Width'], Y: 1 }]),
    User: { rows: { At: { cells: cellsOf({ Value: ['PNT(1,1)', formula] }) } } },
  } });
  const marker = shapeOf('2', { ...PLACED, Width: 0.5, Height: 0.25,
    PinX: [1, 'PNTX(EVALCELL(Sheet.1!User.At,"fraction",Width))'],
    PinY: [1.25, 'PNTY(EVALCELL(Sheet.1!User.At,"side offset",Height))'],
    LocPinX: [0.5, 'PNTX(EVALCELL(Sheet.1!User.At,"fraction",0.25))'],
  });
  const before = drawingOf([line, marker]);
  const change = setCell(before, undefined, ['pages', 0, 'shapes', 0], 'Width', 8);
  const wider = applyAll(before, settled(before, change).ops);
  const up = setCell(wider, undefined, ['pages', 0, 'shapes', 1], 'Height', 0.75);
  const after = applyAll(wider, settled(wider, up).ops);
  for (const drawing of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    expect(drawing.pages[0]!.shapes[1]!.cells).toMatchObject({ PinX: { value: 4 }, PinY: { value: 1.75 }, LocPinX: { value: 2 } });
    expect(viewIn(drawing, '1', true).value(placeOf('Value', 'User', 'At'))).toEqual({ x: 4, y: 1 });
  }
});
