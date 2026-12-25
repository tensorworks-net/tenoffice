import { expect, test } from 'vitest';
import type { PivotTable, SheetTable, Workbook } from '../../model.ts';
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

test('a pivot table has its headings, stripes and totals where its body says', () => {
  const style = { name: 'Own', rowHeaders: true, columnHeaders: true }, styles = {
    Own: { parts: { headerRow: fill('AAAAAA'), totalRow: fill('BBBBBB'), firstRowSubheading: fill('CCCCCC') } },
  };
  const colors = (pivot: Partial<PivotTable>): (string | undefined)[] => {
    const workbook = workbookOf({ pivots: [{ name: 'P', range: 'A3:C7', style, ...pivot }] }, { tableStyles: styles });
    return [2, 3, 4, 5, 6].map((row) => colorOf(pivotFormats(workbook, workbook.sheets[0]!)!(row, 1)));
  };
  const columns = [{ items: ['a'] }, { kind: 'grand' }] as const, grand = { kind: 'grand' } as const;
  expect(colors({ rowFields: [0], columnFields: [1], body: { top: 2, left: 1, rows: [{ items: ['x'] }, { items: ['y'] }, grand], columns } }))
    .toEqual(['AAAAAA', 'AAAAAA', undefined, undefined, 'BBBBBB']);
  expect(colors({ rowFields: [0, 1], body: { top: 1, left: 1, rows: [{ items: ['x'] }, { items: ['x', 1] }, { items: ['x', 2] }, grand], columns: [] } }))
    .toEqual(['AAAAAA', 'CCCCCC', undefined, undefined, 'BBBBBB']);
  // Values down the rows: their names are a field like others.
  expect(colors({ rowFields: [0, -2], body: { top: 1, left: 1, rows: [{ items: ['x'] }, { items: ['x'], data: 0 }, { items: ['x'], data: 1 }, grand], columns: [] } }))
    .toEqual(['AAAAAA', 'CCCCCC', undefined, undefined, 'BBBBBB']);
});
