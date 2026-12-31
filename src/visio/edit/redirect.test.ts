import { expect, test } from 'vitest';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { characterProps } from '../resolve/text.ts';
import { cellsOf, drawingOf, PLACED, shapeOf, viewIn } from '../testing.ts';
import { cellNamed, flipShapes, moveControl, moveEnd, moveShapes, placeShapes, resizeShapes, selectShapes, setCell, setDatum, setTextLook, settled } from './index.ts';

const path = ['pages', 0, 'shapes', 0] as const, pick = selectShapes(path);
const done = (drawing: VisioDocument, change: Edit<unknown>) => applyAll(drawing, settled(drawing, change).ops);
const target = cellNamed('User.Target'), next = cellNamed('User.Next'), pin = cellNamed('PinX');
const redirect = (formula: string, value = 2, other?: string) => drawingOf([
  shapeOf('1', { ...PLACED, PinX: [value, formula] }, { sections: { User: { rows: {
    Target: { cells: cellsOf({ Value: other ? [2, other] : 2 }) }, Next: { cells: cellsOf({ Value: 2 }) },
  } } } }),
]);

test('the source keeps the edit expression and the destination receives a formula or its evaluated result', async () => {
  for (const evaluate of [false, true]) {
    const wrap = (text: string) => evaluate ? `SETATREFEVAL(${text})` : text;
    const source = (value: string) => `SETATREF(User.Target,${wrap(`SETATREFEXPR(${value})-1IN`)})+1IN`;
    const before = redirect(source(''), 3), after = done(before, moveShapes(before, pick, [162, 0]));
    for (const drawing of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
      const view = viewIn(drawing, '1');
      expect(view.number('PinX')).toBe(5.25);
      expect(view.find(pin)?.formula).toBe(source('5.25IN'));
      expect(view.number(target)).toBe(4.25);
      expect(view.find(target)?.formula).toBe(evaluate ? undefined : '5.25IN-1IN');
    }
    expect(viewIn(before, '1').number(target)).toBe(2);
  }
});

test('all destinations receive the assignment, and chains honor constraints, cycles and protection', () => {
  const moved = (formula: string, other?: string) => {
    const before = redirect(formula, 2, other);
    return viewIn(done(before, moveShapes(before, pick, [162, 0])), '1');
  };
  const formula = 'SETATREF(User.Target)', both = moved(formula + '+SETATREF(User.Next)*0');
  expect([both.number(target), both.number(next)]).toEqual([4.25, 4.25]);
  expect(moved(formula, 'SETATREF(User.Next)').number(next)).toBe(4.25);
  expect(moved(formula, 'BOUND(2,0,FALSE,0,3)').number('PinX')).toBe(3);
  for (const other of ['GUARD(2)', 'SETATREF(PinX)', 'SETATREF(User.Gone)']) {
    const view = moved(formula, other);
    expect(view.find(pin)?.formula).toBe(formula);
    expect(view.find(target)?.formula).toBe(other);
  }
  expect(moved('BOUND(SETATREF(User.Target),0,FALSE,0IN,3IN)').number(target)).toBe(2);
  expect(moved('GUARD(SETATREF(User.Target))').number(target)).toBe(2);
  expect(moved('GUARD(Width)*1').number('PinX')).toBe(4.25);
  expect(moved('IF(TRUE,GUARD(Width),2IN)').number('PinX')).toBe(4.25);
  expect(moved('INT(SETATREFEXPR(2IN)/2IN+0.5)*2IN').number('PinX')).toBe(4);
});

test('typed coordinates assign the old value too, while a vertical slide leaves a horizontal formula in place', () => {
  const formula = 'SETATREF(User.Target)', before = redirect(formula, 2, 'Width*1');
  const slide = done(before, moveShapes(before, pick, [0, -72])), stay = done(before, placeShapes(before, pick, { x: 72, y: 100 }));
  expect(viewIn(slide, '1').find(target)?.formula).toBe('Width*1');
  expect(viewIn(stay, '1').find(target)?.formula).toBeUndefined();
  expect(viewIn(stay, '1').find(pin)?.formula).toBe(formula);
  const changed = viewIn(done(before, setCell(before, undefined, path, 'PinX', 5)), '1');
  expect(changed.find(pin)?.formula).toBeUndefined();
  expect(changed.number(target)).toBe(2);
});

test('a clamped resize keeps the opposite side fixed, even for a rotated shape', () => {
  const box = (angle: number) => drawingOf([shapeOf('1', { ...PLACED, Width: [2, 'BOUND(2IN,0,FALSE,0IN,2.5IN)'], Angle: angle, LocPinX: [1, 'Width*0.5'] })]);
  for (const [angle, dx, dy, x, y] of [[0, 72, 0, 2.25, 2], [Math.PI / 2, 0, -72, 2, 2.25]] as const) {
    const before = box(angle), view = viewIn(done(before, resizeShapes(before, pick, 'e', [dx, dy])), '1');
    expect(view.number('Width')).toBe(2.5);
    expect(view.find(cellNamed('Width'))?.formula).toBe('BOUND(3IN,0,FALSE,0IN,2.5IN)');
    expect(view.number('PinX')).toBeCloseTo(x);
    expect(view.number('PinY')).toBeCloseTo(y);
  }
  const before = drawingOf([shapeOf('1')]), resized = viewIn(done(before, resizeShapes(before, pick, 'e', [72, 0])), '1');
  expect(resized.number('PinX')).toBe(2.5);
  expect(resized.find(cellNamed('LocPinX'))?.formula).toMatch(/^Width\*0\.333333/);
});

test('angle bounds wrap within one turn, and a bound that prevents a flip still takes the new argument', () => {
  const before = drawingOf([shapeOf('1', { ...PLACED, Angle: [Math.PI / 9, 'BOUND(10DEG,0,FALSE,-5DEG,20DEG)'], FlipX: [0, 'BOUND(0,0,FALSE,0,0)'] })]);
  const view = viewIn(done(before, flipShapes(before, pick, 'horizontal')), '1');
  expect(view.number('Angle')).toBeCloseTo(340 * Math.PI / 180);
  expect(view.number('FlipX')).toBe(0);
  expect(view.find(cellNamed('FlipX'))?.formula).toBe('BOUND(1,0,FALSE,0,0)');
});

test('an unglued line end keeps both a bound and a redirect to another sheet', () => {
  const before = drawingOf([shapeOf('1', { ...PLACED, BeginX: [1, 'BOUND(1IN,0,FALSE,0IN,2IN)'], BeginY: [2, 'SETATREF(Sheet.2!PinY)'], EndX: 3, EndY: 2 }), shapeOf('2')]);
  const size = sizeOf(before, before.pages[0]!), after = done(before, moveEnd(before, path, 'Begin', [180, size.height - 216])), view = viewIn(after, '1');
  expect(view.number('BeginX')).toBe(2);
  expect(view.find(cellNamed('BeginY'))?.formula).toBe('SETATREF(Sheet.2!PinY)');
  expect(viewIn(after, '2').number('PinY')).toBe(3);
});

test('control handles and text use the same redirects while data strings stay literal', () => {
  const before = drawingOf([shapeOf('1', PLACED, { sections: {
    User: { rows: { Target: { cells: cellsOf({ Value: 1 }) }, Next: { cells: cellsOf({ Value: 'old' }) } } },
    Property: { rows: { Name: { cells: cellsOf({ Value: ['old', 'SETATREF(User.Next)'] }) } } },
    Control: { rows: { Handle: { cells: cellsOf({ X: [1, 'SETATREF(User.Target)'], Y: [0, 'GUARD(0IN)'] }) } } },
    Character: { rows: { 0: { cells: cellsOf({ Size: [0.125, 'BOUND(9PT,0,FALSE,1PT,12PT)'], Style: [0, 'THEMEGUARD(0)'] }) } } },
  } })]);
  const size = sizeOf(before, before.pages[0]!), moved = done(before, moveControl(before, path, 'Handle', [180, size.height - 144]));
  expect(viewIn(moved, '1').number(target)).toBe(1.5);
  expect(viewIn(moved, '1').number(cellNamed('Controls.Handle.Y'))).toBe(0);
  const text = done(moved, setTextLook(moved, pick, { character: { size: 18, bold: true } })), view = viewIn(text, '1');
  expect(view.find(cellNamed('Char.Size'))?.formula).toBe('BOUND(18PT,0,FALSE,1PT,12PT)');
  expect(view.number(cellNamed('Char.Size'))).toBeCloseTo(12 / 72);
  expect(view.number(cellNamed('Char.Style'))).toBe(17);
  const value = '="GUARD(7), SETATREF(User.Target)"', data = done(text, setDatum(text, pick, 'Name', { value }));
  expect(viewIn(data, '1').string(next)).toBe(value);
  expect(viewIn(data, '1').find(cellNamed('Prop.Name'))?.formula).toBe('SETATREF(User.Next)');
});

test('a bold toggle applies to both scripts without changing a separate italic or underline setting', async () => {
  const style = cellNamed('Char.Style'), before = drawingOf([shapeOf('1', PLACED, { sections: {
    Character: { rows: { 0: { cells: cellsOf({ Style: [2, 'BOUND(2,0,FALSE,0,30)'] }) } } },
  } })]);
  const bold = done(before, setTextLook(before, pick, { character: { bold: true } }));
  expect(viewIn(bold, '1').find(style)?.formula).toBe('BOUND(19,0,FALSE,0,30)');
  expect(characterProps(viewIn(bold, '1'))).toMatchObject({ bold: true, italic: true, italicComplex: false });
  const complex = done(before, setCell(before, undefined, path, 'Char.Style', 32));
  const underlined = done(complex, setTextLook(complex, pick, { character: { underline: 'single' } }));
  expect(viewIn(underlined, '1').number(style)).toBe(36);
  expect(characterProps(viewIn(underlined, '1'))).toMatchObject({ italic: false, italicComplex: true });
  const split = done(bold, setTextLook(bold, pick, { character: { boldComplex: false, underline: 'single' } }));
  for (const file of [split, await read(await write(split)), await read(await write(split, 'vdx'))]) {
    const view = viewIn(file, '1');
    expect(view.number(style)).toBe(7);
    expect(characterProps(view)).toMatchObject({ bold: true, boldComplex: false, italic: true, italicComplex: false, underline: 'single' });
  }
});
