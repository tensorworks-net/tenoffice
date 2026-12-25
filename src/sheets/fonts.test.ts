import { expect, test } from 'vitest';
import type { FontInfo } from '../core/document/document.ts';
import { createWorkbook } from './create.ts';
import { cellFontsOf, noteCellFonts } from './fonts.ts';
import { read, write, type WorkbookFormat } from './index.ts';
import type { CellFont, NamedStyle } from './model.ts';

const FONTS: Readonly<Record<string, FontInfo>> = {
  'Meta Pro': { family: 'swiss', charset: 'EE' }, 'Old Song': { family: 'roman', charset: '86' },
};
const blank = createWorkbook(), [normalName, normal] = Object.entries(blank.styles)[0]!;
const styles: Record<string, NamedStyle> = {
  ...blank.styles, [normalName]: {
    ...normal,
    format: { ...normal.format, font: { ...normal.format.font, font: { latin: 'Meta Pro' }, family: 2, charset: 238 } },
  },
  Song: { format: { font: { font: { latin: 'Old Song' }, family: 1, charset: 134 } } },
};

test.each<WorkbookFormat>(['xlsx', 'xlsb', 'xls'])('what cells in %s say about their fonts', async (format) => {
  expect((await read(await write({ ...blank, styles }, format))).fonts).toMatchObject(FONTS);
});

test('an OpenDocument table declares its fonts, with others to take instead', async () => {
  const fonts: Record<string, FontInfo> = { 'Meta Pro': { family: 'swiss', pitch: 'variable', alternative: 'Bell MT, Arial' } };
  expect((await read(await write({ ...blank, styles, fonts }, 'ods'))).fonts).toMatchObject(fonts);
});

test('fonts that are described in different ways: as the usual style does, and the same in any order', () => {
  const one = (family: number): CellFont => ({ font: { latin: 'Perpetua' }, family });
  const other = (family: number): CellFont => ({ font: { latin: 'Gigi' }, family });
  const formats = [{ font: one(2) }, { font: other(4) }, { font: other(2) }];
  const styles = { Title: { format: { font: one(1) } }, Normal: { format: { font: one(2) } } };
  const expected = { Perpetua: { family: 'swiss' }, Gigi: { family: 'swiss' } };
  expect(noteCellFonts({}, cellFontsOf(formats, styles))).toEqual(expected);
  expect(noteCellFonts({}, cellFontsOf(formats.toReversed(), styles))).toEqual(expected);
});
