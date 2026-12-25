import { expect, test } from 'vitest';
import type { SheetTable, Workbook } from '../../model.ts';
import { parseCell } from '../../refs.ts';
import { sheetOf, type SheetInput, workbookOf } from '../testing.ts';
import { pivotFormats } from './pivots.ts';
import { tableFormats } from './tables.ts';

const fill = (rgb: string) => ({ format: { fill: { type: 'pattern', pattern: 'solid', color: { rgb } } } }) as const;
const tableStyles: Workbook['tableStyles'] = {
  Own: { parts: {
    wholeTable: { format: { font: { size: 9 }, borders: { insideHorizontal: { style: 'thin' }, top: { style: 'thick' } } } },
    headerRow: fill('111111'), firstRowStripe: { ...fill('222222'), size: 2 }, secondRowStripe: fill('333333'), firstColumn: { format: { font: { bold: true } } },
  } },
};
const table = (style: SheetTable['style'], range = 'A1:B7'): SheetTable => ({ id: '1', name: 'T', range, columns: [], style: { name: 'Own', ...style } });

const look = (input: SheetInput) => {
  const workbook = workbookOf(input, { tableStyles }), source = tableFormats(workbook, sheetOf(input));
  return (name: string) => { const { row, column } = parseCell(name)!; return source?.(row, column); };
};
const colorOf = (format: ReturnType<ReturnType<typeof look>>): string | undefined =>
  (format?.fill?.type === 'pattern' && format.fill.color && 'rgb' in format.fill.color ? format.fill.color.rgb : undefined);

test('stripes begin below the header and have sizes of their own', () => {
  const at = look({ tables: [table({ rowStripes: true })] });
  expect(['A1', 'A2', 'A3', 'A4', 'A5'].map((name) => colorOf(at(name)))).toEqual(['111111', '222222', '222222', '333333', '222222']);
  expect(at('C1')).toBeUndefined();
});

test('stripes pass over hidden rows, as after a filter', () => {
  const at = look({ tables: [table({ rowStripes: true })], rows: { 3: { hidden: true } } });
  expect(['A2', 'A4', 'A5'].map((name) => colorOf(at(name)))).toEqual(['222222', '222222', '333333']);
});

test('parts are only used if the table asks for them, and borders go around the part', () => {
  const at = look({ tables: [table({ firstColumn: true })] });
  expect(at('A3')).toMatchObject({ font: { size: 9, bold: true }, borders: { top: { style: 'thin' }, bottom: { style: 'thin' } } });
  expect(at('B3')!.font).toEqual({ size: 9 });
  expect(at('A1')!.borders).toMatchObject({ top: { style: 'thick' } });
});

test('a pivot table has its headings, stripes and totals where its definition says', () => {
  const xml = '<x:pivotTableDefinition xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:location ref="A3:C7" firstHeaderRow="1" firstDataRow="2" firstDataCol="1"/>'
    + '<x:rowItems count="3"><x:i><x:x/></x:i><x:i><x:x v="1"/></x:i><x:i t="grand"><x:x/></x:i></x:rowItems><x:colItems count="2"><x:i><x:x/></x:i><x:i t="grand"><x:x/></x:i></x:colItems></x:pivotTableDefinition>';
  const input: SheetInput = { pivots: [{ name: 'P', range: 'A3:C7', rowFields: [0], columnFields: [1], style: { name: 'Own', rowHeaders: true, columnHeaders: true }, xml }] };
  const styles = { Own: { parts: { headerRow: fill('AAAAAA'), totalRow: fill('BBBBBB') } } };
  const workbook = workbookOf(input, { tableStyles: styles }), source = pivotFormats(workbook, workbook.sheets[0]!)!;
  expect([2, 3, 4, 5, 6].map((row) => colorOf(source(row, 1)))).toEqual(['AAAAAA', 'AAAAAA', undefined, undefined, 'BBBBBB']);
});
