// Recalculate from the actual Calc inputs on every pass. For Excel functions
// we check generated counterparts in Excel 2021.
import assert from 'node:assert/strict';
import type { Workbook } from '../../src/sheets/model.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

const folder = 'libreoffice/sc/qa/unit/data/ods/';
const qa = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/';
const source = qa + 'unit/';

export const sheetOpenFormula: readonly Example<Workbook>[] = [
  {
    file: 'libreoffice/sc/qa/uitest/data/tdf100793.ods', issue: 'tdf#100793',
    source: qa + 'uitest/conditional_format/tdf100793_add_to_range_of_condition.py#L20', office: true,
    title: 'MATCH finds the next FALSE in a sliding window of logical formulas',
    async check(book) {
      const calc = await recalculate(book), sheet = book.sheets[1]!;
      for (let row = 11; row <= 189; row++) {
        if (row === 60 || row === 160) continue;
        assert.equal(calc.value(1, row - 1, 70), 1, 'BS' + row);
      }
      const grid = sheet.grid.edited({ cells: [[11, 3, { value: '+' }], [12, 3, { value: '+' }]] });
      const edited = await recalculate({ ...book, sheets: book.sheets.map((s) => s === sheet ? { ...sheet, grid } : s) });
      assert.deepEqual([10, 11, 12, 13].map((r) => edited.value(1, r, 70)), [3, '-', '-', 1]);
    },
  },
  {
    file: 'libreoffice/sc/qa/unit/data/functions/date_time/fods/hour.fods', issue: 'AOO #117989',
    source: source + 'data/functions/date_time/fods/hour.fods#L1734', office: true,
    title: 'HOUR extracts six-hour steps on both sides of day zero without rounding the final second up',
    async check(book) {
      const calc = await recalculate(book), sheet = book.sheets[1]!;
      assert.equal(calc.value(1, 9, 0), 10);
      // Use the time inputs of the historical Basic test with the workbook's ordinary HOUR formula.
      assert.equal(book.sheets[2]?.name, 'AOO #117989');
      for (let i = 0; i < 25; i++) {
        const value = calc.value(2, i + 1, 6);
        assert.equal(value, (i - 14) / 4);
        const grid = sheet.grid.edited({ cells: [[9, 9, { value }]] });
        const edited = await recalculate({ ...book, sheets: book.sheets.map((s) => s === sheet ? { ...sheet, grid } : s) });
        assert.equal(edited.value(1, 9, 0), ((i + 2) % 4) * 6, 'G' + (i + 2));
      }
    },
  },
  {
    file: 'libreoffice/sc/qa/unit/data/functions/date_time/fods/eastersunday.fods', issue: 'Calc EASTERSUNDAY',
    source: source + 'data/functions/date_time/fods/eastersunday.fods#L718', office: true,
    title: 'EASTERSUNDAY accepts two-digit years and rejects both negative and oversized years',
    async check(book) {
      const calc = await recalculate(book);
      for (const row of [3, 4]) assert.equal(calc.value(1, row, 0), 36639);
      for (const row of [10, 11]) assert.deepEqual(calc.value(1, row, 0), { error: '#VALUE!' });
    },
  },
  {
    file: 'libreoffice/sc/qa/uitest/data/tdf139974.ods', issue: 'tdf#139974',
    source: qa + 'uitest/calc_tests3/tdf139974_more_16367_chars_in_cell_edit_mode.py#L19-L47', office: true,
    title: 'A formula beyond 16,367 characters keeps every term through editing and XLSX conversion',
    async check(book) {
      const sheet = book.sheets[0]!, original = sheet.grid.cell(0, 0)?.formula;
      assert.equal(original, Array(1564).fill('1234567890').join('+'));
      // Make the copied formula one character longer, with a leading unary plus.
      const grid = sheet.grid.edited({ cells: [[1, 0, { formula: '+' + original }]] });
      const calc = await recalculate({ ...book, sheets: [{ ...sheet, grid }, ...book.sheets.slice(1)] });
      for (const row of [0, 1]) {
        assert.equal(calc.value(0, row, 0), 1930864179960);
        assert.equal(calc.value(0, row, 1), 17204 + row);
      }
    },
  },
  {
    file: folder + 'tdf170565_empty_functions.ods', issue: 'tdf#170565',
    source: source + 'subsequent_export_test5.cxx#L1489', office: true,
    title: 'Empty aggregate calls keep their results in Excel and omitted arguments still count',
    async check(book) {
      const calc = await recalculate(book);
      const rows = [0, 1, 2, 3, 4, 5];
      assert.deepEqual(rows.map((row) => book.sheets[0]!.grid.cell(row, 0)?.formula), [
        'SUM(0)', 'MIN(#VALUE!)', 'MAX(#VALUE!)', 'AVERAGE(#DIV/0!)', 'COUNT("")', 'PRODUCT(0)',
      ]);
      assert.deepEqual(rows.map((row) => calc.value(0, row, 0)), [
        0, { error: '#VALUE!' }, { error: '#VALUE!' }, { error: '#DIV/0!' }, 0, 0,
      ]);
      assert.equal(book.sheets[0]!.grid.cell(4, 1)?.formula, 'COUNT(,)');
      assert.equal(calc.value(0, 4, 1), 2);
      assert.deepEqual([0, 1, 2].map((row) => calc.value(0, row, 3)), [200, -100, 200]);
    },
  },
  {
    file: folder + 'tdf113991_relativeNamedRanges.ods', issue: 'tdf#113991',
    source: source + 'subsequent_export_test3.cxx#L1410', office: true,
    title: 'A workbook name follows the sheet of its caller unless a local name overrides it',
    async check(book) {
      const calc = await recalculate(book);
      assert.deepEqual([0, 1, 2, 4, 6].map((column) => calc.value(0, 5, column)), [3, 60, 6, 9, 78]);
      assert.deepEqual([0, 1, 3, 5, 7].map((column) => calc.value(1, 5, column)), [30, 12, 15, 18, 75]);
    },
  },
  {
    file: folder + 'tdf141914.ods', issue: 'tdf#141914',
    source: source + 'subsequent_filters_test3.cxx#L1853', office: true,
    title: 'INDIRECT combines the accented sheet name with a calculated address',
    async check(book) {
      const calc = await recalculate(book);
      assert.deepEqual([2, 3, 4, 5].map((row) => calc.value(0, row, 9)), [0, 9, 9, 9]);
    },
  },
  {
    file: 'libreoffice/sc/qa/unit/uicalc/data/tdf131455-fixed.ods', issue: 'tdf#131455',
    source: source + 'uicalc/uicalc2.cxx#L252', office: true,
    title: 'INDIRECT reads labels and blank ranges from the other two sheets',
    async check(book) {
      const calc = await recalculate(book);
      assert.deepEqual([2, 3, 4, 5].map((column) => calc.value(1, 6, column)), ['User Label 1', 'User Label 2', 'User Label 3', 'User Label 4']);
      assert.equal(calc.value(1, 5, 9), '');
      assert.equal(calc.value(2, 1, 1), 'Monthly Totals');
    },
  },
  {
    file: 'libreoffice/sc/qa/uitest/data/tdf131170.ods', issue: 'tdf#131170',
    source: qa + 'uitest/calc_tests4/tdf131170_manage_label_range_delete_button.py#L14', office: true,
    title: 'Quoted labels and workbook names identify different ranges alongside a SUMPRODUCT comparison',
    async check(book) {
      const calc = await recalculate(book);
      assert.deepEqual([1, 2, 3, 8, 9, 10].map((col) => calc.value(0, 3, col)), [123, 246, 369, 1234, 2468, 3702]);
      assert.deepEqual([6, 7, 8].map((row) => calc.value(0, row, 6)), [10, 110, 1110]);
      assert.deepEqual([4, 7].map((col) => calc.value(0, 14, col)), [738, 7404]);
      assert.equal(calc.value(0, 18, 1), 73926);
    },
  },
  {
    file: 'libreoffice/sc/qa/unit/uicalc/data/tdf128914.ods', issue: 'tdf#128914',
    source: source + 'uicalc/uicalc.cxx#L2376', office: true,
    title: 'Declared row and column labels still work with automatic discovery disabled',
    async check(book) {
      const calc = await recalculate(book);
      assert.equal(calc.value(0, 1, 3), 6);
      assert.equal(calc.value(0, 14, 1), 6);
    },
  },
  {
    file: folder + 'tdf170249.ods', issue: 'tdf#170249',
    source: source + 'subsequent_export_test3.cxx#L2081', office: true,
    title: 'INDEX uses an automatic row label to find the second price',
    async check(book) {
      const calc = await recalculate(book);
      assert.equal(calc.value(0, 0, 1), 20);
    },
  },
  {
    file: folder + 'tdf146722.ods', issue: 'tdf#146722',
    source: source + 'subsequent_filters_test3.cxx#L1337', office: true,
    title: 'A row label with a gap above the formula still selects the matching column',
    async check(book) {
      // Calc 26.8 writes $B1+2 and 3 in XLSX. The original ODS cache still contains the old error.
      const calc = await recalculate(book);
      assert.equal(calc.value(0, 2, 1), 3);
    },
  },
  {
    file: folder + 'shared-formula/column-labels.ods', issue: 'Calc column labels',
    source: source + 'subsequent_filters_test2.cxx#L577', office: true,
    title: 'Each use of two column labels depends on its own row',
    async check(book) {
      const calc = await recalculate(book);
      assert.deepEqual([1, 2, 3, 4, 5].map((row) => [2, 3, 4].map((col) => calc.value(0, row, col))),
        [[5, 0, 0], [15, 50, 2], [30, 144, 4], [28, 147, 3], [48, 320, 5]]);
    },
  },
  {
    file: folder + 'shared-formula/column-row-labels.ods', issue: 'Calc row and column labels',
    source: source + 'subsequent_filters_test2.cxx#L603', office: true,
    title: 'Intersecting labels, column labels and row labels select the same nine cells',
    async check(book) {
      const calc = await recalculate(book);
      for (const [top, left] of [[1, 5], [1, 9], [6, 1]] as const) {
        assert.deepEqual([0, 1, 2].map((row) => [0, 1, 2].map((col) => calc.value(0, top + row, left + col))),
          [[1, 4, 7], [2, 5, 8], [3, 6, 9]]);
      }
    },
  },
  {
    file: folder + 'fdo36933test.ods', issue: 'fdo#36933',
    source: source + 'subsequent_filters_test3.cxx#L1674', office: true,
    title: 'SUMPRODUCT tests and adds values from another workbook without reopening it',
    async check(book) {
      const calc = await recalculate(book);
      assert.equal(calc.value(0, 0, 0), 6);
    },
  },
  {
    file: folder + 'tdf170292.ods', issue: 'tdf#170292',
    source: source + 'subsequent_export_test3.cxx#L2093', office: true,
    title: 'OFFSET refers to the renamed array constant instead of the grid address CAT1',
    check(book) {
      assert.equal(book.names.find(({ name }) => name === '_cat1')?.formula, '{1,2,3}');
      assert.equal(book.names.find(({ name }) => name === '_cat2')?.formula, 'OFFSET(_cat1,0,2,,)');
    },
  },
  {
    file: folder + 'tdf151046.ods', issue: 'tdf#151046',
    source: source + 'subsequent_filters_test4.cxx#L1099', office: true,
    title: 'Excel resolves the original name MIN1 but INDIRECT with that text reads the blank cell',
    async check(book) {
      const calc = await recalculate(book);
      assert.equal(book.sheets[0]!.grid.cell(1, 0)?.formula, '_MIN1');
      assert.equal(book.sheets[0]!.grid.cell(2, 0)?.formula, 'INDIRECT("MIN1")');
      // Calc gives 1 in A3 as well. Excel reads the text as the original address.
      assert.deepEqual([0, 1, 2].map((row) => calc.value(0, row, 0)), [1, 1, 0]);
    },
  },
  {
    file: folder + 'named-range-conflict.ods', issue: 'Calc jumbo sheets',
    source: source + 'jumbosheets-test.cxx#L201', office: true,
    title: 'Workbook and local names coexist with the actual cell range NUM1 to NUM2',
    async check(book) {
      const calc = await recalculate(book);
      const { grid } = book.sheets[0]!;
      assert.equal(grid.cell(0, 0)?.formula, '_num1');
      assert.equal(grid.cell(1, 0)?.formula, 'Sheet2!_num2');
      assert.equal(grid.cell(2, 0)?.formula?.toUpperCase(), 'SUM(NUM1:NUM2)');
      assert.deepEqual([0, 1, 2].map((row) => calc.value(0, row, 0)), [2, 3, 0]);
    },
  },
];
