import { expect, test } from 'vitest';
import { createWorkbook, NORMAL, type Workbook } from './index.ts';
import { digitPixels } from './digits.ts';
import { fods } from './ods/index.ts';
import { inDigits, widthsIn } from './widths.ts';
import { xls } from './xls/index.ts';
import { xlsx } from './xlsx/index.ts';

const withFont = (latin: string, size: number, more: Partial<Workbook> = {}): Workbook => {
  const { styles, ...rest } = createWorkbook({ sheets: [{ name: 'S', rows: [['a', 'b', 'c']], columns: [20] }] });
  return { ...rest, ...more, styles: { ...styles, [NORMAL]: { ...styles[NORMAL]!, format: { font: { font: { latin }, size } } } } };
};

test('a digit is as wide as Excel said, and one of an unknown font as that of Arial', () => {
  const asked = [['Calibri', 11], ['Calibri', 12], ['Aptos Narrow', 12], ['Arial', 10], ['Times New Roman', 10], ['Verdana', 10], ['Nobody has it', 11]] as const;
  expect(asked.map(([latin, size]) => digitPixels({ font: { latin }, size }))).toEqual([7, 8, 8, 7, 6, 8, 8]);
  expect([digitPixels(), digitPixels({ size: 24 }), digitPixels({ size: 1 })]).toEqual([7, 17, 1]);
});

test('widths are lengths by the digit of the default font, as those of columns that say nothing', () => {
  // Excel's own: StandardWidth is 8.43, 8.38 and 8.5 characters there
  const looks = [['Calibri', 11, 48], ['Calibri', 12, 54], ['Times New Roman', 10, 42]] as const;
  for (const [latin, size, usual] of looks) expect(widthsIn(withFont(latin, size)).usual({})).toBe(usual);
  const widths = widthsIn(withFont('Calibri', 12));
  expect([widths.toPoints(20), widths.toWidth(120)]).toEqual([120, 20]);
});

test('columns of a workbook with a large default font are as wide in .ods, and come back to Excel as they were', async () => {
  const workbook = withFont('Calibri', 12), data = await fods.write!(workbook);
  expect(new TextDecoder().decode(data)).toContain('style:column-width="120pt"');
  const lengths = await fods.read!(data);
  expect(lengths.sheets[0]!.grid.column(0)!.width! * lengths.columnUnit!).toBeCloseTo(120, 2);
  for (const format of [xlsx, xls]) expect((await format.read!(await format.write!(lengths))).sheets[0]!.grid.column(0)!.width).toBeCloseTo(20, 1);
  expect(inDigits(workbook)).toBe(workbook);
});
