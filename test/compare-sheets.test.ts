// The comparison's idea of the sizes that LibreOffice gives to rows, columns and lines.
import { expect, test } from 'vitest';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import { workbookOf } from '../src/sheets/layout/testing.ts';
import { createDocument } from '../src/word/create.ts';
import { asInLibreOffice, linesAsInLibreOffice } from '../tools/compare/as-in-libreoffice.ts';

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

test('LibreOffice gives lines of East Asian fonts no more room in a grid, unless the document says how it is', () => {
  const document = createDocument(), own = { ...document, settings: { ...document.settings, plainEastAsianLines: true as const } };
  expect([document, own].map((one) => linesAsInLibreOffice(one).settings.plainEastAsianLines)).toEqual(['inGrid', true]);
});

test('LibreOffice does not look at the paper of an xlsb', () => {
  const book = workbookOf(), [sheet] = book.sheets;
  const paperIn = (format: string) =>
    asInLibreOffice({ ...book, sheets: [{ ...sheet!, page: { paper: 8, landscape: true, scale: 0.5 } }] }, calibri, format).sheets[0]!.page;
  expect(paperIn('xlsx')).toEqual({ paper: 8, landscape: true, scale: 0.5 });
  expect(paperIn('xlsb')).toEqual({ landscape: false, scale: 0.5 });
});

test('LibreOffice gives a header more room by what its lines are higher than their font', () => {
  const margins = { left: 0, right: 0, top: 60, bottom: 60, header: 30, footer: 30 }, book = workbookOf({ page: { margins, headerFooter: { oddHeader: '&10one\ntwo', oddFooter: '&40one' } } });
  const { top, bottom } = asInLibreOffice(book, calibri).sheets[0]!.page!.margins!;
  expect(top).toBeGreaterThan(61);
  expect(bottom).toBe(60);                                 // there is no room for it anyway
});

test('LibreOffice measures only the first rows of an OpenDocument', () => {
  const book = workbookOf({ cells: { A1: 1, A300: 2 }, rows: { 250: { height: 30 } } }), [sheet] = book.sheets;
  const { grid } = asInLibreOffice({ ...book, columnUnit: 6, dialect: 'opendocument', sheets: [{ ...sheet!, defaults: { rowHeight: 15 } }] }, calibri).sheets[0]!;
  expect([200, 201, 249, 299].map((row) => grid.row(row))).toEqual([undefined, { height: 15, custom: true }, { height: 30, custom: true }, { height: 15, custom: true }]);
});
