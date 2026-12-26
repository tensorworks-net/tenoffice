import { expect, test } from 'vitest';
import type { Shape } from '../../../core/drawing/model.ts';
import type { Scene } from '../../../core/paint/scene.ts';
import { richText } from '../../../core/text/text.ts';
import type { CellValue, SheetDrawing } from '../../model.ts';
import { drawingsIn, paintDrawings } from '../drawings.ts';
import { geometryOf } from '../geometry.ts';
import { sheetHit } from '../hit.ts';
import { windowOf } from '../panes.ts';
import { environment, fillsIn, leaves, type SheetInput, wordsIn, workbookOf } from '../testing.ts';

const shape = (rest: Partial<Shape> = {}): Shape => ({ type: 'shape', id: '1', name: 'one', geometry: { preset: 'rect' }, fill: { type: 'none' }, line: { fill: { type: 'none' } }, ...rest });
const anchor = { x: 10, y: 10, width: 120, height: 60 };
const control = (settings: string, caption = ''): SheetDrawing =>
  ({ anchor, drawing: shape({ hidden: true, ...(caption && { text: richText(caption) }) }), control: `<x14:formControlPr ${settings}/>` });

function paint(drawing: SheetDrawing, cells: SheetInput['cells'] = {}): Scene {
  const workbook = workbookOf({ cells, drawings: [drawing] }), sheet = workbook.sheets[0]!, geometry = geometryOf(workbook, sheet, environment.fonts);
  return paintDrawings(workbook, 0, drawingsIn(sheet, geometry, { x: 0, y: 0, width: 500, height: 500 }), geometry, environment);
}
const TICK = 3;                            // points of the line that is one
const isTicked = (scene: Scene): boolean => leaves(scene).some((item) => item.type === 'path' && item.path.length === TICK && !item.fill);

test('a check box shows its state and what is written on it, though its shape is hidden', () => {
  expect(wordsIn(paint(control('objectType="CheckBox"', 'Yes')))).toEqual(['Yes']);
  expect(isTicked(paint(control('objectType="CheckBox"')))).toBe(false);
  expect(isTicked(paint(control('objectType="CheckBox" checked="Checked"')))).toBe(true);
});

test('a linked cell knows better than the file, unless it is empty', () => {
  const linked = (value?: CellValue) => isTicked(paint(control('objectType="CheckBox" checked="Checked" fmlaLink="$A$1"'), value === undefined ? {} : { A1: value }));
  expect([linked(), linked(true), linked(false), linked(0), linked({ error: '#N/A' })]).toEqual([true, true, false, false, false]);
});

test('what only another program can show is painted as it looked last, though its shape is hidden', () => {
  const [item] = leaves(paint({ anchor, drawing: shape({ hidden: true }), image: { type: 'image', media: 'last' } }));
  expect(item).toMatchObject({ type: 'image', image: 'last' });
});

test('of a group of option buttons the one is on whose number is in the cell that the first is linked with', () => {
  const settings = ['firstButton="1" checked="Checked"', '', 'firstButton="1" fmlaLink="$A$1"', 'checked="Checked"', ''];
  const chosen = (cells: SheetInput['cells']): number[] => {
    const workbook = workbookOf({ cells, drawings: settings.map((more) => control(`objectType="Radio" ${more}`)) }), sheet = workbook.sheets[0]!;
    const geometry = geometryOf(workbook, sheet, environment.fonts), placed = drawingsIn(sheet, geometry, { x: 0, y: 0, width: 500, height: 500 });
    return placed.flatMap((one, i) => (fillsIn(paintDrawings(workbook, 0, [one], geometry, environment)).length > 1 ? [i] : []));
  };
  expect(chosen({ A1: 3 })).toEqual([0, 4]);
  expect(chosen({ A1: 0 })).toEqual([0]);
  expect(chosen({})).toEqual([0, 3]);      // as the file says
});

test('lists show the cells of their range, and what is chosen', () => {
  const cells = { B1: 'one', B2: { value: 0.5, format: { number: '0%' } }, B3: 'three' };
  expect(wordsIn(paint(control('objectType="Drop" fmlaRange="$B$1:$B$3" sel="2"'), cells))).toEqual(['50%']);
  expect(wordsIn(paint(control('objectType="Drop" fmlaRange="$B$1:$B$3" sel="2" fmlaLink="A1"'), { ...cells, A1: 3 }))).toEqual(['three']);
  expect(wordsIn(paint(control('objectType="Drop" fmlaRange="$B$1:$B$3"'), cells))).toEqual([]);
  const list = paint(control('objectType="List" fmlaRange="$B:$B" val="1" seltype="multi" multiSel="2, 3"'), cells);
  expect(wordsIn(list)).toEqual(['50%', 'three']);
  expect(fillsIn(list).filter(({ color }) => color === '0078D7')).toHaveLength(2);
});

test('settings that make no sense do no harm', () => {
  for (const settings of ['', 'objectType="Unknown"', 'objectType="List" fmlaRange="nothing" val="-3"', 'objectType="Scroll" min="5" max="5" val="1e999"', 'objectType="Drop" fmlaRange="$B$1:$B$3" sel="99"'])
    for (const item of leaves(paint(control(settings)))) expect(JSON.stringify(item)).not.toContain('null');
  expect(paint({ ...control(''), control: '<broken' })).toEqual([]);
});

test('a control is found wherever the pointer is on it', () => {
  const workbook = workbookOf({ drawings: [control('objectType="List"')] }), window = windowOf(workbook, 0, { row: 0, column: 0 }, { width: 400, height: 300 }, environment);
  expect(sheetHit(workbook, 0, window, window.cells.x + 70, window.cells.y + 40, environment)).toMatchObject({ type: 'drawing' });
});

test('a shape shows what its cell holds now, in the looks it has', () => {
  const drawing = shape({ formula: 'Sheet1!$A$1', text: { blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'old', props: { bold: true } }] }] } });
  const scene = paint({ anchor, drawing }, { A1: { value: 1234.5, format: { number: '#,##0.00' } } });
  expect(wordsIn(scene)).toEqual(['1,234.50']);
  expect(leaves(scene).flatMap((item) => (item.type === 'text' ? [item.font.bold] : []))).toEqual([true]);
  expect(wordsIn(paint({ anchor, drawing: shape({ formula: 'Gone!$A$1', text: richText('old') }) }))).toEqual(['old']);
});
