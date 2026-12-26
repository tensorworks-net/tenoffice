import { expect, test } from 'vitest';
import { applePackage, ref, type Fields, type Obj } from '../../../test/iwa.ts';
import { DocumentError } from '../../core/error.ts';
import { sniff } from '../../core/package/sniff.ts';
import type { Cell, Sheet } from '../model.ts';
import { parseCell } from '../refs.ts';
import { read } from './read.ts';

const cellAt = (sheet: Sheet, name: string): Cell | undefined => { const { row, column } = parseCell(name)!; return sheet.grid.cell(row, column); };

// Cells of version 5: a number, or the key of a text, and the key of a formula.
function cell({ number, text, formula, style }: { readonly number?: number; readonly text?: number; readonly formula?: number; readonly style?: number }): number[] {
  const data: number[] = [], add = (size: number, set: (view: DataView) => void): void => { const view = new DataView(new ArrayBuffer(size)); set(view); data.push(...new Uint8Array(view.buffer)); };
  if (number !== undefined) add(8, (view) => view.setFloat64(0, number, true));
  for (const key of [text, style, formula]) if (key !== undefined) add(4, (view) => view.setUint32(0, key, true));
  return [5, number === undefined ? 3 : 2, 0, 0, 0, 0, 0, 0, (number === undefined ? 0 : 2) | (text === undefined ? 0 : 8) | (style === undefined ? 0 : 0x20), formula === undefined ? 0 : 2, 0, 0, ...data];
}
function row(at: number, cells: readonly number[][]): Fields {
  const offsets: number[] = [];
  let length = 0;
  for (const each of cells) { offsets.push(length & 255, length >> 8); length += each.length; }
  return { 1: at, 2: cells.length, 5: 5, 6: Uint8Array.from(cells.flat()), 7: Uint8Array.from(offsets) };
}
const rgb = (r: number, g: number, b: number): Fields => ({ 1: 1, 3: { float: r }, 4: { float: g }, 5: { float: b }, 6: { float: 1 } });

// 'Fruit' | 'Count' over 'Apples' | 2 and 'Total' | =SUM(B2:B2), with the first cell red
const objects: readonly Obj[] = [
  { id: 1, type: 1, fields: { 1: ref(2) } },
  { id: 2, type: 2, fields: { 1: 'Shop', 2: ref(3), 3: 0 } },
  { id: 3, type: 6000, fields: { 2: ref(4) } },
  { id: 4, type: 6001, fields: { 1: '00000001-0000-0000-0000-000000000000', 4: { 3: { 1: { 1: 0, 2: ref(5) }, 2: 256 }, 4: ref(6), 5: ref(7), 6: ref(8) }, 6: 3, 7: 2, 8: 'Table 1', 9: 1, 16: { float: 20 }, 17: { float: 98 } } },
  { id: 5, type: 6002, fields: { 5: [row(0, [cell({ text: 1, style: 1 }), cell({ text: 2 })]), row(1, [cell({ text: 3 }), cell({ number: 2 })]), row(2, [cell({ text: 4 }), cell({ number: 2, formula: 1 })])] } },
  { id: 6, type: 6005, fields: { 1: 1, 3: ['Fruit', 'Count', 'Apples', 'Total'].map((text, i) => ({ 1: i + 1, 2: 1, 3: text })) } },
  { id: 7, type: 6005, fields: { 1: 4, 3: { 1: 1, 2: 1, 4: ref(9) } } },
  // The row above, in this column, as one operand of SUM
  { id: 8, type: 6005, fields: { 1: 3, 3: { 1: 1, 2: 1, 5: { 1: { 1: [{ 1: 36, 26: { 1: 0, 2: 0 }, 27: { 1: 1, 2: 0 } }, { 1: 16, 2: 168, 3: 1 }] } } } } },
  { id: 9, type: 6004, fields: { 11: { 1: { 1: rgb(1, 0, 0) } } } },
];

test('a table is a sheet with its values, formulas and looks', () => {
  const data = applePackage(objects), { sheets } = read(data), [sheet] = sheets;
  expect(sniff(data)).toMatchObject({ format: 'numbers', app: 'sheets' });
  expect(sheets.map(({ name }) => name)).toEqual(['Shop']);
  expect(cellAt(sheet!, 'A1')).toMatchObject({ value: 'Fruit', format: { fill: { type: 'pattern', pattern: 'solid', color: { rgb: 'FF0000' } } } });
  expect(cellAt(sheet!, 'B2')?.value).toBe(2);
  expect(cellAt(sheet!, 'B3')).toMatchObject({ value: 2, formula: 'SUM(B2)' });
  expect(sheet!.view).toMatchObject({ gridLines: false, frozenRows: 1 });
  expect(sheet!.page).toMatchObject({ landscape: true });
});

test('a damaged file is said to be one, or read as far as it goes', () => {
  const data = applePackage(objects);
  for (let i = 0; i < 400; i++) {
    const broken = data.slice();
    broken[(i * 7919) % broken.length] = (i * 31) % 256;
    try { read(broken); } catch (error) { if (!(error instanceof DocumentError) && !(error instanceof RangeError)) throw error; }
  }
});
