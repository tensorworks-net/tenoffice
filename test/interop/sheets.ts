// The QA locations point to the same LibreOffice revision as the fixtures in tools/corpus/sources.json.
import assert from 'node:assert/strict';
import { automatic } from '../../src/core/chart/paint/automatic.ts';
import { combine } from '../../src/core/chart/paint/look.ts';
import { plainText } from '../../src/core/text/text.ts';
import { colorsOf, hexOf } from '../../src/sheets/edit/colors.ts';
import { validChoices } from '../../src/sheets/edit/conditions.ts';
import { formatAt } from '../../src/sheets/format.ts';
import { withCells } from '../../src/sheets/layout/chart-data.ts';
import type { Scalar, Workbook } from '../../src/sheets/model.ts';
import { formatValue } from '../../src/sheets/number/format.ts';
import { cellName, parseCell, parseRange } from '../../src/sheets/refs.ts';
import type { Example } from './example.ts';
import { recalculate } from './calc.ts';
import { openDocument } from './sheets-ods.ts';

type Case = Example<Workbook>;
const folder = 'libreoffice/sc/qa/unit/data/';
const revision = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';
const qa = revision + 'sc/qa/unit/';
const imported = (suite: number, line: number) => qa + 'subsequent_filters_test' + (suite === 1 ? '' : suite) + '.cxx#L' + line;
const exported = (suite: number, line: number) => qa + 'subsequent_export_test' + (suite === 1 ? '' : suite) + '.cxx#L' + line;

function calc(file: string, source: string, title: string, check: Case['check']): Case {
  const issue = 'tdf#' + /^tdf(\d+)/.exec(file)![1];
  return { file: folder + file.split('.').at(-1) + '/' + file, issue, source, title, check };
}

// Recalculate even where the original file has a cached answer. Check that the formula survived too.
// For array formulas only the top left cell has a formula. Its results include the neighboring cells.
function cells(
  expected: Record<string, Scalar | undefined>, options: { display?: boolean; formulas?: true | readonly string[] } = {},
): (book: Workbook) => Promise<void> {
  return async (book) => {
    const sheet = book.sheets[0]!, calculation = await recalculate(book);
    for (const [address, value] of Object.entries(expected)) {
      const { row, column } = parseCell(address)!;
      if (options.formulas === true || options.formulas?.includes(address)) {
        assert.ok(sheet.grid.cell(row, column)?.formula, 'Missing formula in ' + address);
      }
      const actual = calculation.value(0, row, column);
      assert.deepEqual(options.display ? formatValue(actual, formatAt(book, sheet, row, column).number,
        { date1904: !!book.calculation.date1904, locale: 'en-US' }).text : actual, value, address);
    }
  };
}

function list(active: string, items: readonly Scalar[]): Case['check'] {
  return async (book) => {
    const calculation = await recalculate(book);
    assert.deepEqual(validChoices(book, { path: ['sheets', 0], ranges: active, active }, { calculation }), items);
  };
}

function fill(color: string): Case['check'] {
  return (book) => {
    assert.equal(colorsOf(formatAt(book, book.sheets[0]!, 0, 0), hexOf(book)).fill, color);
  };
}

function chartOf(book: Workbook) {
  const drawing = book.sheets[0]!.drawings?.find((item) => item.drawing.type === 'chart')?.drawing;
  assert.ok(drawing?.type === 'chart', 'Missing chart on first sheet');
  return drawing.chart;
}

function chartExample(file: string, line: number, title: string, check: Case['check']): Case {
  return {
    file: 'libreoffice/chart2/qa/extras/data/xlsx/' + file, issue: file.replace(/^(tdf|fdo)(\d+).*/, '$1#$2'),
    source: revision + 'chart2/qa/extras/chart2import.cxx#L' + line, title, check,
  };
}

function solidBackground(book: Workbook) {
  const chart = chartOf(book);
  assert.equal(combine(automatic(chart.style, book.theme).area, chart.area).fill?.type, 'solid');
}

export const sheets: readonly Example<Workbook>[] = [
  ...openDocument,
  ...(['xls', 'xlsx'] as const).map((format): Case => ({
    file: folder + format + '/XlStartupExternal.' + format, issue: 'Calc testXlStartupExternal' + format.toUpperCase(),
    source: exported(6, format === 'xls' ? 38 : 51), office: true,
    title: 'An add-in in the Excel startup folder keeps its path, name and cached answers',
    check(book) {
      const link = book.externals?.[0], grid = book.sheets[0]!.grid;
      assert.equal(link?.target, 'personal.xls');
      assert.equal(link.base, 'xlStartup');
      assert.deepEqual(link.sheets.map((sheet) => sheet.name), ['personal']);
      assert.deepEqual(link.names?.map((name) => name.name), ['SplitsItems']);
      assert.equal(grid.cell(0, 1)?.formula, 'TRIM([1]!SplitsItems($A1,",",COLUMN()-1))');
      // The two fixtures have different saved results for the same add-in call.
      assert.deepEqual([grid.cell(0, 1)?.value, grid.cell(0, 2)?.value],
        format === 'xls' ? ['INVOICENUMBER', 'INVOICEDATE'] : [{ error: '#NAME?' }, { error: '#NAME?' }]);
    },
  })),
  {
    file: folder + 'xls/tdf171084.xls', issue: 'tdf#171084', source: exported(6, 65), office: true,
    title: 'A host-only external path survives with its unresolved Excel reference',
    async check(book) {
      const link = book.externals?.[0], grid = book.sheets[0]!.grid;
      assert.equal(link?.target, 'file://501200.xls');
      assert.equal(link.sheets[0]?.lost, true);
      assert.equal(grid.cell(3, 3)?.formula, '[1]Sheet1!$C$8');
      assert.deepEqual(grid.cell(3, 3)?.value, { error: '#REF!' });
      await cells({ C4: '501200.xls', D4: { error: '#REF!' } }, { formulas: true })(book);
    },
  },
  {
    file: folder + 'functions/statistical/fods/betadist.fods', issue: 'Calc BETADIST', office: true,
    source: qa + 'data/functions/statistical/fods/betadist.fods#L2717',
    title: 'Calc beta probabilities stop at their bounds and tiny nonzero densities survive Excel conversion',
    async check(book) {
      const calculation = await recalculate(book), value = (row: number) => calculation.value(1, row - 1, 0);
      assert.deepEqual([5, 6, 10, 11].map(value), [{ error: '#VALUE!' }, 0, 1, 1]);
      // The upstream aggregate compares 12 decimal places even for magnitudes above 10^238.
      // Check these against high-precision densities at the exact binary64 inputs instead.
      for (const [row, expected] of [[24, 5.359032637570802e238], [50, 1.9747323258815e239], [129, 1.767825497166093e-280]] as const) {
        const actual = value(row);
        assert.ok(typeof actual === 'number' && Math.abs(actual / expected - 1) < 1e-12, 'A' + row);
      }
    },
  },
  {
    file: folder + 'functions/lambda/fods/isomitted.fods', issue: 'Calc ISOMITTED', office: true,
    source: revision + 'sc/qa/unit/data/functions/lambda/fods/isomitted.fods',
    title: 'An omitted optional argument reaches ISOMITTED, including after an OpenFormula save',
    async check(book) {
      const calculation = await recalculate(book);
      assert.deepEqual([2, 3, 5, 6, 8, 9, 10].map((row) => calculation.value(1, row - 1, 0)), [true, false, 104, 8, -1, 5, 12]);
      assert.equal(calculation.value(0, 2, 1), true);
    },
  },
  ...(['addin/fods/convert.fods', 'mathematical/fods/convert_add.fods'] as const).map((file, index): Example<Workbook> => ({
    file: folder + 'functions/' + file, issue: 'Calc CONVERT', office: true,
    source: qa + 'data/functions/' + file + (index === 0 ? '#L2245' : '#L2190'),
    title: 'Calc light-years, calories and pica points preserve their conversion factors in Excel',
    async check(book) {
      const calculation = await recalculate(book);
      assert.deepEqual([9, 19, 26, 141, 145, 153].map((row) => calculation.value(1, row - 1, 0)), [
        8.9501590038784e31, 9460528000000000, 252.165488508169, 1, 0.000160333493666367, 172799.98395775,
      ]);
      assert.equal(calculation.value(0, 2, 1), true);
    },
  })),
  {
    file: folder + 'functions/mathematical/fods/convert_ooo.fods', issue: 'tdf#69539', office: true,
    source: qa + 'data/functions/mathematical/fods/convert_ooo.fods#L1794',
    title: 'OpenOffice CONVERT accepts euros and one case-sensitive currency code without rounding',
    async check(book) {
      const calculation = await recalculate(book);
      assert.equal(calculation.value(1, 1, 0), 100 / 13.7603);
      assert.equal(calculation.value(1, 2, 0), 195.583);
      assert.deepEqual(calculation.value(1, 17, 0), { error: '#N/A' });
      assert.equal(calculation.value(0, 2, 1), true);
    },
  },
  {
    file: folder + 'functions/mathematical/fods/euroconvert.fods', issue: 'Calc EUROCONVERT', office: true,
    source: qa + 'data/functions/mathematical/fods/euroconvert.fods#L1746',
    title: 'EUROCONVERT rounds escudos to cents, accepts mixed case and rejects invalid precision',
    async check(book) {
      const calculation = await recalculate(book);
      assert.equal(calculation.value(1, 11, 0), 20048.2);
      assert.equal(calculation.value(1, 17, 0), 3012.6);
      assert.deepEqual(calculation.value(1, 24, 0), { error: '#VALUE!' });
      assert.equal(calculation.value(0, 2, 1), true);
    },
  },
  {
    file: folder + 'functions/text/fods/clean.fods', issue: 'tdf#97706', office: true,
    source: qa + 'data/functions/text/fods/clean.fods#L2151',
    title: 'CLEAN removes Unicode controls and unassigned characters while retaining assigned text',
    async check(book) {
      const calculation = await recalculate(book);
      for (const row of [36, 37, 41, 42, 43, 48, 72, 73, 81, 85, 87]) assert.equal(calculation.value(1, row - 1, 0), 'Test text');
      assert.equal(calculation.value(1, 34, 0), '~Test text~');
      assert.equal(calculation.value(1, 44, 0), '🐼Test text🐼');
      assert.equal(calculation.value(1, 92, 0), '!🀐$🀃Eh🀠1EF�$');
      assert.equal(calculation.value(0, 2, 1), true);
    },
  },
  {
    file: folder + 'functions/statistical/fods/countif.fods', issue: 'AOO#65866, tdf#78840 and tdf#148948', office: true,
    source: qa + 'data/functions/statistical/fods/countif.fods#L3340',
    title: 'COUNTIF accepts a calculated matrix, case switches and distinct kinds of empty cells',
    async check(book) {
      const calculation = await recalculate(book);
      const rows = [8, 10, 11, 15, 16, 17, 34, 39, 40, 41, 42, 44, 45, 46];
      assert.deepEqual(rows.map((row) => calculation.value(1, row - 1, 0)), [4, 3, 3, 1, 0, 2, 9, 1, 2, 3, 2, 3, 1, 1]);
      assert.equal(calculation.value(0, 2, 1), true);
    },
  },
  {
    file: folder + 'functions/statistical/fods/countif2.fods', issue: 'tdf#168673', office: true,
    source: qa + 'data/functions/statistical/fods/countif2.fods#L3151',
    title: 'Partial-cell matching searches text without turning a larger number into a substring',
    async check(book) {
      const calculation = await recalculate(book);
      assert.deepEqual([2, 3, 4, 5, 6, 7, 8, 9, 10].map((row) => calculation.value(1, row - 1, 0)), [2, 1, 0, 1, 2, 1, 2, 3, 1]);
      assert.equal(calculation.value(0, 2, 1), true);
    },
  },
  {
    file: folder + 'functions/statistical/fods/countifs.fods', issue: 'Calc COUNTIFS', office: true,
    source: qa + 'data/functions/statistical/fods/countifs.fods',
    title: 'COUNTIFS handles a calculated matrix and regular expressions in a single condition',
    async check(book) {
      const calculation = await recalculate(book);
      assert.deepEqual([8, 10, 11, 16, 38, 39].map((row) => calculation.value(1, row - 1, 0)), [4, 3, 3, 0, 1, 0]);
      assert.equal(calculation.value(0, 2, 1), true);
    },
  },
  {
    file: folder + 'functions/spreadsheet/fods/lookup.fods', issue: 'AOO#74245', office: true,
    source: qa + 'data/functions/spreadsheet/fods/lookup.fods#L3543',
    title: 'LOOKUP reads across wide vectors, skips gaps and distinguishes blank keys from numeric zero',
    async check(book, stage) {
      const calculation = await recalculate(book);
      const rows = [13, 27, 41, 51, 353, 699, 720, 724];
      assert.deepEqual(rows.map((row) => calculation.value(1, row - 1, 0)), [
        8, 0, { error: '#N/A' }, { error: '#N/A' }, { error: stage === 'office' ? '#N/A' : '#REF!' },
        { error: '#N/A' }, 15000, { error: '#N/A' },
      ]);
      assert.equal(calculation.value(1, 26, 2), true);
      assert.equal(calculation.value(0, 2, 1), true);
    },
  },
  {
    file: folder + 'functions/date_time/fods/weeks.fods', issue: 'tdf#145578 and tdf#145587', office: true,
    source: qa + 'data/functions/date_time/fods/weeks.fods#L926',
    title: 'WEEKS counts Monday boundaries in both directions, including the turn from 1 BC to AD 1',
    async check(book) {
      const calculation = await recalculate(book);
      assert.deepEqual(calculation.value(1, 4, 0), { error: '#VALUE!' });
      // The cached A12 and A14 predate the fix. Column B contains the corrected expectations.
      const rows = [12, 14, 19, 20, 21, 22, 23, 24, 28, 30];
      assert.deepEqual(rows.map((row) => calculation.value(1, row - 1, 0)), [1, -1, 3, 4, 0, -1, 0, 1, 1, 1]);
      assert.equal(calculation.value(0, 2, 1), true);
    },
  },
  {
    file: folder + 'functions/text/fods/jis.fods', issue: 'AOO#78727 and tdf#103550', office: true,
    source: qa + 'data/functions/text/fods/jis.fods#L1654',
    title: 'JIS widens the hyphen and keeps a separate voicing mark on vowels',
    async check(book) {
      const calculation = await recalculate(book);
      assert.deepEqual([30, 42].map((row) => calculation.value(1, row - 1, 0)), ['ア゛イ゛ウ゛エ゛オ゛', '！”＃＄％＆’（）＊＋，－．／']);
      assert.equal(calculation.value(0, 2, 1), true);
    },
  },
  {
    file: folder + 'functions/lambda/fods/lambda.fods', issue: 'Calc LAMBDA', office: true,
    source: revision + 'sc/qa/unit/data/functions/lambda/fods/lambda.fods',
    title: 'A parameter named SQRT still permits calling SQRT and omitted trailing parameters remain optional',
    async check(book) {
      const calculation = await recalculate(book);
      assert.deepEqual([12, 39, 40].map((row) => calculation.value(1, row - 1, 0)), [2, 7, 'xy']);
    },
  },
  {
    file: folder + 'functions/spreadsheet/fods/sort.fods', issue: 'Calc SORT',
    source: revision + 'sc/qa/unit/data/functions/spreadsheet/fods/sort.fods', office: true,
    title: 'Excel returns #VALUE! for mismatched SORT key and order counts and for a zero direction',
    async check(book) {
      const calculation = await recalculate(book);
      for (const row of [92, 95]) {
        assert.match(book.sheets[1]!.grid.cell(row, 0)?.formula ?? '', /^SORT\(/);
        assert.deepEqual(calculation.value(1, row, 0), { error: '#VALUE!' });
        assert.equal(calculation.value(1, row, 8), true);
      }
      assert.equal(calculation.value(0, 2, 1), true);
    },
  },
  {
    file: folder + 'xls/forum-mso-en4-258437.xls', issue: 'MS Office forum #258437', source: exported(1, 2401), office: true,
    title: 'COUNTIF distinguishes a closed workbook from a broken reference in Excel, while Calc uses the cached external cells',
    async check(book) {
      // The original Excel caches have 49 #VALUE! and 54 #REF! errors. LibreOffice 26.8.4.1
      // recalculates the 49 live links from their stored cells with link updates disabled.
      const expected: Record<string, number> = {
        F4: 1, G4: 1, H4: 1, I4: 1, J4: 1, K4: 1, L4: 1, M4: 1, N4: 1,
        C8: 4, D8: 3, E8: 0, F8: 4, G8: 4, H8: 4, I8: 4, J8: 4, K8: 4, L8: 4, M8: 4, N8: 4,
        D12: 1, F12: 4, C16: 1, D16: 4, F16: 1, G16: 1, H16: 1, I16: 1, J16: 1, K16: 1, L16: 1, M16: 1, N16: 1,
        D24: 2, E24: 1, C28: 1, D28: 1, F28: 1, G28: 1, H28: 1, I28: 1, J28: 1, K28: 1, L28: 1, M28: 1, N28: 1,
        D32: 3, E32: 2,
      };
      const excel = await recalculate(book), calc = await recalculate({ ...book, dialect: 'opendocument' });
      let linked = 0, broken = 0;
      book.sheets[5]!.grid.eachFormula((row, col, cell) => {
        if (!cell.formula?.startsWith('COUNTIF(')) return;
        const at = cellName(row, col), count = expected[at];
        if (count === undefined) broken++;
        else linked++;
        const error = { error: count === undefined ? '#REF!' : '#VALUE!' };
        assert.deepEqual(cell.value, error, at);
        assert.deepEqual(excel.value(5, row, col), error, at);
        assert.deepEqual(calc.value(5, row, col), count ?? error, at);
      });
      assert.deepEqual([linked, broken], [49, 54]);
    },
  },
  {
    file: folder + 'xls/shared-formula/relative-refs1.xls', issue: 'fdo#80091', source: imported(2, 497), office: true,
    title: 'The shared XLS running maximum keeps its fixed start and advances its endpoint',
    async check(book) {
      const calculation = await recalculate(book);
      for (let row = 0; row < 30; row++) {
        if (row) assert.equal(book.sheets[0]!.grid.cell(row, 0)?.formula, 'MAX($A$1:A' + row + ')+1');
        assert.equal(calculation.value(0, row, 0), row + 1);
      }
    },
  },
  {
    file: folder + 'xls/shared-formula/relative-refs2.xls', issue: 'fdo#84556', source: imported(2, 516), office: true,
    title: 'Shared XLS formulas keep their relative offsets across wide and tall ranges',
    check(book) {
      const { grid } = book.sheets[0]!;
      for (let i = 0; i < 10; i++) {
        assert.equal(grid.cell(i + 1, 2)?.formula, `SUM(B${9 + i}:D${9 + i})`);
        assert.equal(grid.cell(i + 8, 4)?.formula, `SUM(G${9 + i}:EY${9 + i})`);
        assert.equal(grid.cell(i + 15, 6)?.formula, `SUM(A${16 + i}:A${40000 + i})`);
      }
    },
  },
  chartExample('fdo54361.xlsx', 980, 'The chart area inherits a solid background', solidBackground),
  chartExample('fdo54361-1.xlsx', 984, 'The second chart also inherits a solid background', solidBackground),
  chartExample('fdo70609.xlsx', 765, 'The chart’s x values refer to the correct range on a later worksheet', (book) => {
    assert.equal(chartOf(book).series[0]?.categories?.formula, 'Sheet2!$C$5:$C$9');
  }),
  chartExample('fdo78080.xlsx', 793, 'A chart saved without a title suppresses the automatic title', (book) => {
    const chart = chartOf(book);
    assert.equal(chart.title, undefined);
    assert.equal(chart.noAutoTitle, true);
  }),
  {
    file: 'libreoffice/chart2/qa/extras/data/xlsx/testTdf90749.xlsx', issue: 'tdf#90749',
    source: revision + 'chart2/qa/extras/chart2export2.cxx#L951',
    title: 'Leader lines are styled on the first series and disabled on the second',
    check(book) {
      const { series, plots } = chartOf(book);
      assert.equal(plots[0]?.type, 'line');
      const lines = series[0]?.labels?.leaderLines;
      assert.ok(lines);
      assert.equal(lines.line?.width, 0.75);
      assert.equal(series[1]?.labels?.leaderLines, false);
    },
  },
  chartExample('tdf81396.xlsx', 311, 'The first chart value comes from a formula on a Chinese-named worksheet', async (book) => {
    const calculation = await recalculate(book);
    const { series } = withCells(chartOf(book), { workbook: book, sheet: 0, cells: calculation });
    assert.equal(series.length, 1);
    assert.equal(series[0]!.values?.values[0], 105.210801910481);
  }),
  calc('tdf134455.xlsx', imported(2, 1234), 'TIMEVALUE accepts elapsed minutes above 59',
    cells({ D5: '00:05', D6: '00:10', D7: '00:59', D8: '01:05', D9: '04:00' }, { display: true, formulas: true })),
  calc('tdf136364.xlsx', imported(2, 1109), 'SUM includes all three areas in a parenthesized union',
    cells({ E1: 27 }, { formulas: true })),
  calc('tdf160371.xlsx', imported(2, 791), 'A space between two INDIRECT calls intersects the resulting ranges',
    cells({ B4: 1 }, { formulas: true })),
  calc('tdf70455.xlsx', imported(3, 806), 'INDIRECT supplies the end of a range in a euro total',
    cells({ H8: '€780.00' }, { formulas: true, display: true })),
  calc('tdf85617.xlsx', imported(2, 1508), 'VLOOKUP uses cached data from an external sheet with a Cyrillic name',
    cells({ C3: 4.5 }, { formulas: true })),
  calc('tdf100154.xlsx', imported(1, 1690), 'A reference to a Cyrillic sheet name containing a dot resolves',
    cells({ A1: 5 }, { formulas: true })),
  calc('tdf137091.xlsx', imported(3, 769), 'A structured reference with a Turkish dotless i resolves',
    cells({ C2: '28/4' }, { formulas: true })),
  calc('tdf131424.xlsx', imported(2, 1336), 'Structured references to long column names use the current table row',
    cells({ C2: 35, C3: 58, C4: 81, C5: 104 }, { formulas: true })),
  // Calc expects an empty string in H15. The original cache and a generated Excel 2021
  // myData[#Totals] spill both give numeric zero there for the blank D15.
  calc('tdf162093.xlsx', imported(4, 149), 'Table header, data and totals references return arrays across columns',
    cells({ F4: 'Surname', G4: 'Count', H4: 'Region', F5: 'Murray', G5: 15, H5: 'North', F15: 'Total', G15: 296, H15: 0 },
      { formulas: ['F4', 'F5', 'F15'] })),
  calc('tdf131536.xlsx', imported(2, 1468), 'TEXT accepts an empty format string in comparisons of INDEX results',
    cells({ D8: 'L0001', E8: 'L0001', D9: '0001', E9: '0001', D10: true, E10: true }, { formulas: true })),
  calc('tdf153767.xlsx', imported(2, 252), 'NOT applied to IF returns TRUE and FALSE as booleans',
    cells({ H2: true, H3: false }, { formulas: true })),
  calc('tdf141495.xlsx', imported(3, 792), 'An imported EOMONTH add-in formula computes the month end', async (book) => {
    assert.equal(book.sheets[0]!.grid.cell(6, 11)?.formula, 'EOMONTH(L5,12)');
    await cells({ B5: 44255, L5: 44561, L7: 44926 }, { formulas: true })(book);
  }),
  calc('tdf115022.xlsx', imported(3, 897), 'SUBTOTAL still excludes filtered rows after forced recalculation',
    cells({ B9: 6 }, { formulas: true })),
  calc('tdf98481.xlsx', imported(3, 880), 'Lowercase sum formulas recalculate as numbers despite string caches',
    cells({ E2: 4, E3: 0, E4: 3, B5: 4, C5: 0, D5: 3 }, { formulas: true })),
  calc('tdf147955.xlsx', imported(4, 1114), 'Numeric formulas override stale cached zeros',
    cells({ B7: 892.75, B11: 130.25, B16: 10.98 }, { formulas: true })),
  calc('tdf164895.xlsx', imported(3, 1779), 'The defined names X and Cnt both evaluate',
    cells({ C8: 30, D8: 5 }, { formulas: true })),
  calc('tdf94627.xlsb', imported(5, 403), 'An XLSB defined name keeps its absolute reference and value', async (book) => {
    assert.equal(book.names.find((entry) => entry.name.toLowerCase() === 'name1')?.formula, 'Sheet1!$A$1');
    await cells({ A4: 2 }, { formulas: true })(book);
  }),
  calc('tdf142905.xlsx', imported(4, 1701), 'Cached formula text keeps leading and trailing spaces before recalculation', (book) => {
    const cell = book.sheets[0]!.grid.cell(0, 2);
    assert.ok(cell?.formula);
    assert.equal(cell.value, '     3M   ');
  }),
  calc('tdf144732.xls', imported(3, 1417), 'BIFF worksheet values include distinct boolean and blank cells',
    cells({ A1: 1, B1: 2, C1: 3, D1: undefined, A2: true, B2: false, C2: undefined, D2: 'sheetjs' })),
  calc('tdf72470.xls', imported(3, 859), 'Mixed Arabic and Latin text survives BIFF import',
    cells({ A1: 'name', A2: 'أسمي walid' })),
  calc('tdf155046.xlsx', imported(4, 1365), 'The imported boolean in C3 remains true', cells({ C3: true })),
  calc('tdf171828_fail_to_import_file.xlsx', imported(5, 567), 'The worksheet opens with its numeric value in G7', cells({ G7: 950 })),
  calc('tdf139934.xlsx', imported(1, 316), 'Imported dates display as calendar dates instead of serials',
    cells({ A3: '1/20/2021', A62: '11/25/2020' }, { display: true })),
  calc('tdf122336.xlsx', imported(5, 379), 'The date column retains its header and date format',
    cells({ A1: 'Uitvoeringsdatum', A2: '12/25/2018' }, { display: true })),
  calc('tdf100709.xlsx', imported(2, 1348), 'Dates and currency formats do not spread to plain numbers',
    cells({ B52: '218', A75: '218' }, { display: true })),
  // The Calc test expects CE784. Excel 2021 showed Reiwa 6 for serial 45440 in a generated
  // workbook and wrote the same pair of formatCode and x16r2:formatCode16 as the fixture.
  calc('tdf161301.xlsx', imported(2, 265), 'Use the Japanese era from Excel’s extended number format',
    cells({ B1: '令和6年5月28日', B2: '令和6年5月28日' }, { display: true })),
  calc('tdf165180_date1904.xlsx', exported(2, 1136), 'The 1904 date system and March 1 serial survive together', (book) => {
    assert.equal(book.calculation.date1904, true);
    assert.equal(book.sheets[0]!.grid.cell(0, 0)?.value, 60);
  }),

  calc('tdf104310.xlsx', imported(3, 1801), 'An x14 validation uses all five numbers in its referenced list',
    list('C1', [1, 2, 3, 4, 5])),
  // Excel 2021 with comma as the system list separator collapses these to four entries
  // on save. The source x12ac extension and the Calc test agree on three choices.
  calc('tdf104310-2.xlsx', imported(3, 1818), 'The x12ac list retains its quoted comma as one choice in TenOffice',
    list('A1', ['1', '2,3', '4'])),
  calc('tdf157689.xlsx', imported(5, 50), 'Each worksheet gets its own AutoFilter range', (book) => {
    assert.deepEqual(book.sheets.map((sheet) => sheet.filter?.range), ['A1:B4', 'A1:B5']);
  }),
  calc('tdf151505.xlsb', imported(5, 71), 'Both XLSB AutoFilter buttons remain visible', (book) => {
    const filter = book.sheets[0]!.filter;
    assert.equal(filter?.range, 'A1:B5');
    for (const column of [0, 1]) assert.ok(!filter.columns?.[column]?.hiddenButton);
  }),
  calc('tdf143068_top10filter.xlsx', exported(2, 687), 'A top four filter keeps its original column and count', (book) => {
    const rule = book.sheets[0]!.filter?.columns?.[0];
    assert.ok(rule?.type === 'top' && !rule.bottom && !rule.percent);
    assert.equal(rule.count, 4);
  }),
  calc('tdf123353.xlsx', exported(4, 755), 'The filter includes blank cells', (book) => {
    const rule = book.sheets[0]!.filter?.columns?.[0];
    assert.ok(rule?.type === 'values' && rule.blanks);
  }),
  calc('tdf142929.xlsx', exported(5, 69), 'A numeric less-than filter keeps its operator and threshold', (book) => {
    const rule = book.sheets[0]!.filter?.columns?.[0];
    assert.ok(rule?.type === 'custom');
    assert.deepEqual(rule.conditions, [{ operator: 'lessThan', value: '2' }]);
  }),
  calc('tdf95640.xlsx', exported(2, 533), 'A custom priority sort keeps its list and excludes the header', (book) => {
    const filter = book.sheets[0]!.filter;
    assert.equal(filter?.range, 'A1:B4');
    assert.equal(filter.sort?.keys[0]?.range, 'A2:A4');
    assert.equal(filter.sort?.keys[0]?.custom, 'Low,Medium,High');
  }),
  calc('tdf162963_TableWithTotalsEnabled.xlsx', exported(1, 1020), 'The myData table retains its totals row', (book) => {
    assert.equal(book.sheets[0]!.tables?.find((table) => table.name === 'myData')?.totals, true);
  }),
  calc('tdf41722.xlsx', exported(2, 722), 'All three conditional formats use the contains-text operator', (book) => {
    const rules = book.sheets[0]!.conditions;
    assert.equal(rules?.length, 3);
    for (const { rule } of rules) assert.ok(rule.type === 'text' && rule.operator === 'contains');
  }),
  calc('tdf113621.xlsx', exported(2, 735), 'Conditional formatting extends to the bottom of column A', (book) => {
    const ranges = book.sheets[0]!.conditions?.[0]?.ranges;
    assert.deepEqual(parseRange(ranges ?? ''), parseRange('A1:A1048576'));
  }),
  calc('tdf166413.xlsx', exported(5, 1265), 'Text conditions escape embedded quotes in all four Excel formulas', (book) => {
    const formulas = book.sheets[0]!.conditions?.map(({ ranges, rule }) =>
      [ranges, rule.type === 'text' && rule.formulas?.[0]]);
    assert.deepEqual(formulas, [
      ['A1:C1', 'NOT(ISERROR(SEARCH("""ABC""",A1)))'],
      ['A2:C2', 'ISERROR(SEARCH("""ABC""",A2))'],
      ['A3:C3', 'LEFT(A3,LEN("""ABC"""))="""ABC"""'],
      ['A4:C4', 'RIGHT(A4,LEN("""ABC"""))="""ABC"""'],
    ]);
  }),
  calc('tdf152581_bordercolorNotExportedToXLSX.xlsx', exported(4, 1224), 'Conditional borders retain their theme color', (book) => {
    assert.deepEqual(book.sheets[0]!.conditions?.[0]?.format?.borders?.left?.color, { theme: 'accent2' });
  }),
  calc('tdf166445.xls', imported(2, 940), 'The BIFF palette gives A1 a yellow fill', fill('FFFF00')),
  calc('tdf165080.xls', imported(2, 957), 'The BIFF palette gives A1 a silver fill', fill('C0C0C0')),
  calc('tdf123139_applyAlignment.xlsx', exported(4, 703), 'The two cells retain different horizontal alignments', (book) => {
    const sheet = book.sheets[0]!;
    assert.equal(formatAt(book, sheet, 0, 0).align?.horizontal, 'fill');
    assert.equal(formatAt(book, sheet, 1, 0).align?.horizontal, 'center');
  }),
  calc('tdf122945_TabColorProtectedSheet.xlsx', imported(2, 1939), 'A protected sheet keeps its red tab', (book) => {
    const sheet = book.sheets[0]!;
    assert.ok(sheet.protection && sheet.tabColor);
    assert.equal(hexOf(book)(sheet.tabColor), 'FF0000');
  }),
  calc('tdf118668.xlsx', imported(5, 391), 'The second worksheet remains visible alongside the first', (book) => {
    assert.deepEqual(book.sheets.map((sheet) => sheet.state ?? 'visible'), ['visible', 'visible']);
  }),
  calc('tdf105840_allRowsHidden.xlsx', exported(1, 965), 'Rows are hidden by default across the worksheet', (book) => {
    assert.equal(book.sheets[0]!.defaults?.zeroHeight, true);
  }),
  calc('tdf119190.xlsx', imported(3, 1299), 'The note on C1 opens with its caption visible', (book) => {
    assert.equal(book.sheets[0]!.comments?.find((comment) => comment.cell === 'C1')?.visible, true);
  }),
  calc('tdf117287_comment.xlsx', exported(1, 502), 'The hidden note on C9 retains its text', (book) => {
    const note = book.sheets[0]!.comments?.find((comment) => comment.cell === 'C9');
    assert.ok(note && !note.visible);
    assert.equal(plainText(note.text), 'visible comment');
  }),
  calc('tdf169496_hidden_graphic.xlsx', exported(4, 1132), 'Picture visibility follows the graphic name regardless of drawing order', (book) => {
    const drawings = book.sheets[0]!.drawings;
    const hidden = drawings?.find(({ drawing }) => drawing.name === 'Graphic 4');
    const visible = drawings?.find(({ drawing }) => drawing.name === 'Graphic 3');
    assert.ok(hidden?.drawing.hidden);
    assert.ok(visible && !visible.drawing.hidden);
  }),

  calc('tdf115159.xlsx', exported(2, 1294), 'The built-in print title name occurs once', (book) => {
    assert.deepEqual(book.names.map((entry) => entry.name), ['_xlnm.Print_Titles']);
  }),
  calc('tdf112567.xlsx', exported(2, 1332), 'A single print title name covers both the first column and row', (book) => {
    assert.deepEqual(book.names.map(({ name, formula }) => [name, formula]), [['_xlnm.Print_Titles', 'Munka1!$A:$A,Munka1!$1:$1']]);
  }),
  calc('tdf170201.xlsx', exported(2, 1306), 'An empty array item in a defined name becomes #N/A on save', async (book, stage) => {
    const array = book.names.find((entry) => entry.name === 'empty_array');
    assert.equal(array?.formula, stage === 'read' ? '{1,,3}' : '{1,#N/A,3}');
    const calc = await recalculate(book);
    assert.deepEqual([0, 1, 2].map((column) => calc.value(0, 0, column)), [1, stage === 'read' ? 0 : { error: '#N/A' }, 3]);
  }),
  calc('tdf121715.xlsx', exported(4, 493), 'The first page has a separate header and footer', (book) => {
    const parts = book.sheets[0]!.page?.headerFooter;
    assert.ok(parts?.differentFirst);
    assert.equal(parts.firstHeader, '&CFirst Page Header');
    assert.equal(parts.firstFooter, '&CFirst Page Footer');
  }),
  calc('tdf134459_HeaderFooterColor.xlsx', exported(4, 538), 'Page header and footer colors keep their section positions', (book) => {
    const parts = book.sheets[0]!.page?.headerFooter;
    const normalize = (text?: string) => text?.replace(/&K[0-9a-f]{6}/gi, (color) => color.toLowerCase());
    assert.equal(normalize(parts?.oddHeader), '&L&kc06040l&C&k4c3789c&Rr');
    assert.equal(normalize(parts?.oddFooter), '&Ll&C&k64cf5fc&R&kcd15aar');
  }),
  calc('tdf134817_HeaderFooterTextWith2Section.xlsx', exported(4, 553), 'A font change within a header or footer keeps both runs', (book) => {
    const parts = book.sheets[0]!.page?.headerFooter;
    assert.equal(parts?.oddHeader?.replaceAll(',Normál"', '"'), '&L&"Abadi"&11aaa&"Bembo"&20bbb');
    assert.equal(parts?.oddFooter?.replaceAll(',Normál"', '"'), '&R&"Cambria"&14camb&"Dante"&18dant');
  }),
  calc('tdf136721_letter_sized_paper.xlsx', exported(4, 1105), 'Page setup retains Excel paper size 70', (book) => {
    assert.equal(book.sheets[0]!.page?.paper, 70);
  }),
];
