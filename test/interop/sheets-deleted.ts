import assert from 'node:assert/strict';
import type { Workbook } from '../../src/sheets/model.ts';
import type { Example } from './example.ts';

// See tools/office/deleted-sheets.ps1 for the Excel 2021 controls. The
// address of a deleted sheet is present in both binary formats, absent in
// XLSX. Each file tests import independently of the round-trip comparison.
const folder = 'assets/sc/testdocs/external/';
const apache = 'https://github.com/apache/openoffice-org/blob/b5b515c1facf4994f92e6f0544459c895bd595e5/';

const external = (name: string): Example<Workbook> => ({
  file: 'openoffice-org/' + folder + name, issue: 'Apache Calc external links', source: apache + folder + name,
  title: 'In B59, a deleted sheet keeps its former absolute address in binary formats', office: true,
  check(book, stage) {
    assert.equal(book.sheets[0]!.grid.cell(58, 1)?.formula, stage === 'office' ? '#REF!' : '#REF!$E$59');
  },
});

export const sheetDeleted: readonly Example<Workbook>[] = [
  external('externallink_import_biff5.xls'),
  external('externallink_import_biff8_11.xls'),
  external('externallink_import_biff12_11.xlsb'),
  {
    file: 'libreoffice/sc/qa/unit/data/xls/pictureOrder.xls', issue: 'Calc pictureOrder.xls, Excel 2021 deleted sheet',
    source: 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/subsequent_export_test3.cxx#L2106',
    title: 'In K2, a deleted sheet keeps its relative cell address in XLS', office: true,
    check(book, stage) {
      assert.equal(book.sheets[0]!.grid.cell(1, 10)?.formula, stage === 'office' ? '#REF!' : '#REF!A6');
    },
  },
];
