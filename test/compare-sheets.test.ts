// The comparison's idea of the sizes that LibreOffice gives to rows and columns.
import { expect, test } from 'vitest';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import { workbookOf } from '../src/sheets/layout/testing.ts';
import { asInLibreOffice } from '../tools/compare/as-in-libreoffice.ts';

// Calibri as it is, for the numbers everybody knows from Excel.
const calibri: Fonts = {
  ...fixedFonts(),
  width: (text, { size }) => text.length * size * 0.5068,
  metrics: (font) => ({ ...fixedFonts().metrics(font), ascent: 0.952 * font.size, descent: 0.269 * font.size, lineGap: 0 }),
};

test('LibreOffice prints columns of whole twips a digit, and 5 pixels more if nothing is said about them', () => {
  const { columnUnit, sheets: [sheet] } = asInLibreOffice(workbookOf(), calibri);
  expect(columnUnit).toBe(111 / 20);
  expect(sheet!.defaults!.columnWidth! * columnUnit!).toBeCloseTo((8 * 111) / 20 + 3.75);
  const old = asInLibreOffice(workbookOf(), calibri, 'xls');
  expect(old.sheets[0]!.defaults!.columnWidth! * columnUnit!).toBeCloseTo(49.8, 1);
  const heightIn = (format: string, custom = false) =>
    asInLibreOffice(workbookOf({ rows: { 2: { height: 16, ...(custom && { custom }) } } }), calibri, format).sheets[0]!.grid.row(1)!.height;
  expect(heightIn('xlsx')).toBeCloseTo(15.73, 2);
  expect(heightIn('xls')).toBeCloseTo(15.99, 2);
  expect(heightIn('xlsx', true)).toBeCloseTo(15.99, 2);
});
