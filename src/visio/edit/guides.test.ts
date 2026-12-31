import { expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { blankDrawing } from '../blank.ts';
import { read, write } from '../files.ts';
import { guidesOn, selectableOn } from '../input/places.ts';
import { paintPage } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { cellsOf, drawingOf, shapeOf, viewIn } from '../testing.ts';
import { addGuide, deleteShapes, editDrawing, guidesIn, moveEnd, moveGuide, selectShapes, settled, validate } from './index.ts';

const page: Path = ['pages', 0], at = (index: number): Path => [...page, 'shapes', index];
const done = (drawing: VisioDocument, change: Edit<unknown>) => applyAll(drawing, settled(drawing, change).ops);

test('ruler guides use the saved guide style and InfiniteLine, stay out of print and survive edits in both XML formats', async () => {
  const start = blankDrawing(), first = addGuide(start, page, 'horizontal', [126, 72]), one = done(start, first);
  const two = done(one, addGuide(one, page, 'vertical', [216, 90])), three = done(two, addGuide(two, page, 'point', [144, 180]));
  const moved = done(three, moveGuide(three, at(1), [360, 145]));
  const fonts = fixedFonts();
  for (const drawing of [moved, await read(await write(moved)), await read(await write(moved, 'vdx'))]) {
    expect([...validate(drawing)]).toEqual([]);
    const guides = guidesIn(drawing, page);
    expect(guides.map(({ direction, at }) => [direction, at])).toEqual([['point', [144, 180]], ['vertical', [360, 90]], ['horizontal', [126, 72]]]);
    expect(guides[2]!.id).toBe(first.ids[0]);
    expect(guidesOn(drawing, page)).toMatchObject([{ direction: 'point', at: [144, 180] }, { direction: 'vertical', at: 360 }, { direction: 'horizontal', at: 72 }]);
    const guide = viewIn(drawing, guides[1]!.id);
    expect(guide.shape).toMatchObject({
      type: 'guide', lineStyle: '4', textStyle: '4', fillStyle: '4',
      cells: { PinX: { value: 5 }, PinY: { value: 7.25 }, Width: { value: 8.5 }, LocPinX: { value: 4.25, formula: 'Width*0.5' } },
      sections: { Geometry1: { rows: { 1: { type: 'InfiniteLine', cells: { A: { value: 8.5, unit: 'DL', formula: 'IF(Width>0,Width,1DL)' } } } } } },
    });
    expect(guide.is('NonPrinting')).toBe(true);
    expect(selectableOn(drawing, page)).toEqual([]);
    for (const printing of [false, true]) expect(paintPage(drawing, drawing.pages[0]!, { fonts, printing })).toEqual(paintPage(start, start.pages[0]!, { fonts, printing }));
  }
});

// Visio5PlanWithDimensions stores these pins in drawing inches and omits
// the InfiniteLine section. The signed angles alternate along the walls.
test('two guides carry the end of a wall on a 1:48 plan, including after a save, deletion and undo', async () => {
  const args = 'Sheet.49!PinX,Sheet.49!PinY,Sheet.49!Angle,Sheet.44!PinX,Sheet.44!PinY,Sheet.44!Angle';
  const doc = drawingOf([
    shapeOf('49', { PinX: 84, PinY: 280.8, Width: 408, Height: 0, Angle: -Math.PI / 2 }, { type: 'guide' }),
    shapeOf('44', { PinX: 144, PinY: 220.8, Width: 408, Height: 0, Angle: Math.PI }, { type: 'guide' }),
    shapeOf('2', { BeginX: [84, `INTERSECTX(${args})`], BeginY: [220.8, `INTERSECTY(${args})`], EndX: 204, EndY: 220.8 }),
  ]), p = doc.pages[0]!;
  const start = { ...doc, pages: [{ ...p, sheet: { ...p.sheet, cells: cellsOf({ PageScale: 1, DrawingScale: 48, PageWidth: 528, PageHeight: 408 }) } }] };
  const editor = editDrawing(start);
  expect(guidesIn(editor.document, page).map(({ direction }) => direction)).toEqual(['vertical', 'horizontal']);
  editor.apply(settled(editor.document, moveGuide(editor.document, at(0), [138, 210])).ops);
  const moved = editor.document;
  for (const drawing of [moved, await read(await write(moved)), await read(await write(moved, 'vdx'))]) {
    expect(viewIn(drawing, '49').number('PinY')).toBeCloseTo(280.8);
    expect(viewIn(drawing, '2').shape!.cells['BeginX']!.value).toBeCloseTo(92);
    expect(viewIn(drawing, '2').shape!.cells['BeginY']!.value).toBeCloseTo(220.8);
  }
  editor.apply(settled(moved, deleteShapes(moved, selectShapes(at(0)))).ops);
  expect(viewIn(editor.document, '2').shape!.cells['BeginX']).toEqual({ value: 92 });
  editor.undo();
  expect(editor.document).toEqual(moved);
  editor.undo();
  expect(viewIn(editor.document, '2').number('BeginX')).toBe(84);
});

test('oblique guides do not snap a shape to the wrong axis and locked or guarded pins stay put', () => {
  const start = drawingOf([
    shapeOf('1', { PinX: 1, PinY: 1, Width: 0, Height: 0, LockMoveX: 1, LockDelete: 1 }, { type: 'guide' }),
    shapeOf('2', { PinX: 1, PinY: [3, 'GUARD(3)'], Width: 4, Angle: 0 }, { type: 'guide' }),
    shapeOf('3', { PinX: 1, PinY: 3, Width: 2, Angle: Math.PI / 3 }, { type: 'guide' }),
  ]);
  expect(guidesIn(start, page).map(({ direction, movable, removable }) => [direction, movable, removable])).toEqual([
    ['point', true, false], ['horizontal', false, true], ['angled', true, true],
  ]);
  expect(guidesOn(start, page)).toMatchObject([
    { direction: 'point', at: [72, 540] }, { direction: 'horizontal', at: 396 }, { direction: 'angled', at: [72, 396], angle: -Math.PI / 3 },
  ]);
  expect(moveGuide(start, at(1), [0, 0]).ops).toEqual([]);
  expect(deleteShapes(start, selectShapes(at(0))).ops).toEqual([]);
  expect(guidesIn(done(start, moveGuide(start, at(0), [0, 144])), page)[0]!.at).toEqual([72, 144]);
  expect(() => addGuide(start, page, 'point', [Infinity, 12])).toThrow(RangeError);
});

// An AlignRight edge and an X/Y end pair both meet Sheet.55!Angle.
// The endpoint is already fixed by its own intersection, away from the pin.
test('glued shape edges follow guides once and line ends keep the intersection until disconnected', async () => {
  const args = 'Sheet.55!PinX,Sheet.55!PinY,Sheet.55!Angle,1DL,2.65DL,Sheet.55!Angle+90DEG';
  const aligned = { Width: 2, Height: 1, PinY: 2.65, AlignRight: [5, `INTERSECTX(${args})`] as const };
  const doc = drawingOf([
    shapeOf('55', { PinX: 5, PinY: 6, Width: 8.5, Height: 0, Angle: Math.PI / 2 }, { type: 'guide' }),
    shapeOf('43', { ...aligned, PinX: 4 }),
    shapeOf('44', { ...aligned, PinX: [4, 'AlignRight-Width/2'] }),
    shapeOf('45', { ...aligned, PinX: 4, LockMoveX: 1 }),
    shapeOf('46', { BeginX: [5, `INTERSECTX(${args})`], BeginY: [2.65, `INTERSECTY(${args})`], EndX: 7, EndY: 3 }),
  ]), p = doc.pages[0]!;
  const links = [
    { from: '43', fromCell: 'AlignRight', fromPart: 3 }, { from: '44', fromPart: 3 }, { from: '45', fromPart: 3 },
    { from: '46', fromCell: 'BeginX', fromPart: 7 }, { from: '46', fromCell: 'BeginY', fromPart: 8 },
  ].map((one) => ({ ...one, to: '55', toCell: 'Angle', toPart: 4 }));
  const start = { ...doc, pages: [{ ...p, connects: links }] };
  const moved = done(start, moveGuide(start, at(0), [432, 72]));
  for (const drawing of [moved, await read(await write(moved)), await read(await write(moved, 'vdx'))]) {
    expect(viewIn(drawing, '43').number('PinX')).toBeCloseTo(5);
    expect(viewIn(drawing, '44').number('PinX')).toBeCloseTo(5);
    expect(viewIn(drawing, '44').shape!.cells['PinX']!.formula).toBe('AlignRight-Width/2');
    expect(viewIn(drawing, '45').number('PinX')).toBe(4);
    expect(viewIn(drawing, '46').number('BeginX')).toBeCloseTo(6);
    expect(viewIn(drawing, '46').number('BeginY')).toBeCloseTo(2.65);
    const released = done(drawing, moveEnd(drawing, at(4), 'Begin', [72, 72]));
    expect(released.pages[0]!.connects!.map(({ from }) => from)).toEqual(['43', '44', '45']);
    expect(viewIn(released, '46').number('BeginX')).toBe(1);
  }
});
