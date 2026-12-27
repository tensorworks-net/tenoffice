import assert from 'node:assert/strict';
import { formatAt } from '../../src/sheets/format.ts';
import { geometryOf, onPaper } from '../../src/sheets/layout/geometry.ts';
import { measureRows } from '../../src/sheets/layout/heights.ts';
import { forPaper, layoutOf } from '../../src/sheets/layout/print/plan.ts';
import { DOT, paperOf } from '../../src/sheets/layout/sizes.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import type { Example } from './example.ts';

const qa = 'sc/qa/unit/';
const revision = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/' + qa;
const imported = revision + 'subsequent_filters_test', exported = revision + 'subsequent_export_test4.cxx#L';
const data = 'libreoffice/' + qa + 'data/';
const mm = 72 / 25.4;

async function heights(book: Workbook, index: number, count: number, printed = false) {
  const { officeFonts } = await import('../../tools/lab-fonts.ts');
  const fonts = officeFonts(), geometry = geometryOf(book, book.sheets[index]!, fonts);
  measureRows(book, index, geometry, 0, count - 1, { fonts });
  return (printed ? onPaper(geometry, paperOf(book, fonts)) : geometry).rows;
}

// Calc simulates display rounding depending on the producing application. These cases
// check the height in the file and the distance between baselines on paper instead.
// Excel 2021 PDFs from newly generated sheets gave 228 dots at 600 dpi for either
// a custom or a default height of 28.35 pt with Normal set to Calibri 11.
function fractionalHeight(id: number, name: string, line: number, count: number): Example<Workbook> {
  return {
    file: data + 'xlsx/tdf' + id + '_' + name + '.xlsx', issue: 'tdf#' + id, source: exported + line,
    title: count + ' rows of 28.35 pt keep their saved height and print at 228 dots each',
    async check(book) {
      const sheet = book.sheets[0]!, rows = await heights(book, 0, count, true);
      for (let row = 0; row < count; row++) {
        assert.equal(sheet.grid.row(row)?.height ?? sheet.defaults?.rowHeight, 28.35);
        assert.equal(Math.round(rows.size(row) / DOT), 228);
      }
      assert.equal(Math.round(rows.end(count - 1) / DOT), 228 * count);
    },
  };
}

export const sheetLayout: readonly Example<Workbook>[] = [
  {
    file: data + 'xlsx/tdf135828_Shape_Rect.xlsx', issue: 'tdf#135828', source: exported + 675,
    title: 'The rotated arrow retains its tall frame and prints the tip in column D',
    async check(book) {
      const { officeFonts } = await import('../../tools/lab-fonts.ts');
      const shape = book.sheets[0]!.drawings?.[0]?.drawing;
      assert.ok(shape?.type === 'shape' && shape.frame);
      assert.ok(shape.geometry && 'preset' in shape.geometry && shape.geometry.preset === 'upArrow');
      assert.ok(Math.abs(shape.frame.width * 12700 - 294840) <= 10000);
      assert.ok(Math.abs(shape.frame.height * 12700 - 1988280) <= 10000);
      assert.ok(Math.abs((shape.frame.rotation ?? 0) - 76.9362) < 0.001);
      const plan = layoutOf(book, 0, forPaper(book, { fonts: officeFonts(), locale: 'en-US' }));
      assert.equal([...plan.cells][0]?.columns.to, 3);
    },
  },
  fractionalHeight(144642, 'RowHeight_10mm_SavedByCalc', 1175, 26),
  fractionalHeight(144642, 'RowHeight_28.35pt_SavedByExcel', 1184, 26),
  fractionalHeight(145129, 'DefaultRowHeight_28.35pt_SavedByExcel', 1196, 52),
  {
    file: data + 'xlsx/tdf123026_optimalRowHeight.xlsx', issue: 'tdf#123026', source: imported + '2.cxx#L159',
    title: 'The fifth row on the first sheet expands to more than 20 mm',
    async check(book) {
      assert.ok((await heights(book, 0, 5)).size(4) > 20 * mm);
    },
  },
  {
    file: data + 'xlsx/tdf159581_optimalRowHeight.xlsx', issue: 'tdf#159581', source: imported + '2.cxx#L170',
    title: 'The first row on the second sheet stays shorter than 5 mm',
    async check(book) {
      const height = (await heights(book, 1, 1)).size(0);
      assert.ok(height > 0 && height < 5 * mm);
    },
  },
  {
    file: data + 'ods/RowHeightTdf165003.ods', issue: 'tdf#165003', source: imported + '4.cxx#L447', office: true,
    title: 'The fifth row grows to fit text rotated 90 degrees while neighboring rows keep a single line',
    async check(book) {
      assert.equal(formatAt(book, book.sheets[0]!, 4, 0).align?.rotation, 90);
      const rows = await heights(book, 0, 6);
      for (const row of [0, 1, 2, 3, 5]) {
        assert.ok(rows.size(row) > 0 && rows.size(row) < 5 * mm);
        assert.ok(rows.size(4) > 2 * rows.size(row));
      }
    },
  },
  {
    file: data + 'fods/tdf161483_CellTextRotation.fods', issue: 'tdf#161483', source: imported + '4.cxx#L1758', office: true,
    title: 'Unitless angles, degrees, radians and gradians give the same whole-degree Excel rotation',
    check(book) {
      for (let col = 0; col < 4; col++) assert.equal(formatAt(book, book.sheets[0]!, 0, col).align?.rotation, Math.round(32.67));
    },
  },
];
