// The same assertions apply on import, a native ODS save, and conversion to XLSX.
import assert from 'node:assert/strict';
import { validChoices } from '../../src/sheets/edit/conditions.ts';
import { formatAt } from '../../src/sheets/format.ts';
import { recalculate as uncached } from './calc.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import { formatValue } from '../../src/sheets/number/format.ts';
import type { Example } from './example.ts';

const revision = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';
const qa = 'sc/qa/unit/', charts = 'chart2/qa/extras/';
const imported = (suite: number, line: number) => qa + 'subsequent_filters_test' + (suite === 1 ? '' : suite) + '.cxx#L' + line;
const exported = (suite: number, line: number) => qa + 'subsequent_export_test' + (suite === 1 ? '' : suite) + '.cxx#L' + line;

function ods(id: number, test: string, title: string, check: Example<Workbook>['check'], name = 'tdf' + id): Example<Workbook> {
  return {
    file: 'libreoffice/' + (test.startsWith(charts) ? charts : qa) + 'data/ods/' + name + '.ods',
    source: revision + test, issue: 'tdf#' + id, office: true, title, check,
  };
}

function pivotOf(book: Workbook) {
  const tables = book.sheets.flatMap((sheet) => sheet.pivots ?? []);
  assert.equal(tables.length, 1);
  const pivot = tables[0]!, cache = book.pivotCaches?.[pivot.cache ?? ''];
  assert.ok(cache?.source, 'Missing cell source for ' + pivot.name);
  return { pivot, cache };
}

function chartOf(book: Workbook) {
  const drawing = book.sheets[0]!.drawings?.find((item) => item.drawing.type === 'chart')?.drawing;
  assert.ok(drawing?.type === 'chart', 'Missing chart on first sheet');
  return drawing.chart;
}

async function recalculate(book: Workbook) {
  const calculation = await uncached(book);
  return (row: number, column = 0) => {
    assert.ok(book.sheets[0]!.grid.cell(row, column)?.formula, 'Missing formula in row ' + (row + 1));
    return calculation.value(0, row, column);
  };
}

export const openDocument: readonly Example<Workbook>[] = [
  ods(158921, exported(4, 372), 'The item groups in a DataPilot table remain part of the pivot cache', (book) => {
    const { pivot, cache } = pivotOf(book);
    assert.deepEqual(pivot.rowFields, [0]);
    assert.deepEqual(pivot.columnFields, [2]);
    assert.equal(pivot.dataFields?.[0]?.field, 1);
    assert.deepEqual(cache.fields[2]?.group, { by: 'items', of: 0, items: [0, 0, 1] });
    assert.deepEqual(cache.fields[2]?.items, ['Group1', 'Group2']);
    assert.equal(pivot.options?.totalCaption, 'All Values Combined');
  }),
  ods(121612, exported(2, 1065), 'The vehicle summary keeps its pivot and source fields', (book) => {
    const { pivot, cache } = pivotOf(book);
    assert.equal(cache.fields[pivot.rowFields![0]!]!.name, 'Karosserie');
    assert.equal(cache.fields[pivot.columnFields![0]!]!.name, 'Fabrikat');
    assert.equal(cache.fields[pivot.dataFields![0]!.field]!.name, 'Wert');
  }),
  ods(124651, qa + 'pivottable_filters_test.cxx#L2278', 'The pivot measure has the nonempty caption required by Excel', (book) => {
    const { pivot, cache } = pivotOf(book);
    assert.equal(pivot.dataFields?.[0]?.name, 'Sum - num');
    assert.equal(cache.fields[2]?.dates, true);
  }, 'tdf124651_simplePivotTable'),
  ods(123923, qa + 'pivottable_filters_test.cxx#L2243', 'An error in the first pivot cache field remains a reference error', (book) => {
    assert.deepEqual(pivotOf(book).cache.fields[0]?.items, [{ error: '#REF!' }]);
  }, 'pivot-table-err-in-cache'),
  ods(123939, qa + 'pivottable_filters_test.cxx#L2257', 'Pivot caches distinguish text mixed with errors from dates mixed with errors', (book) => {
    const first = Object.values(book.pivotCaches ?? {}).map((cache) => cache.fields[0]);
    assert.equal(first.length, 2);
    assert.deepEqual(first[0]?.items, ['s', { error: '#N/A' }]);
    assert.deepEqual(first[1]?.items, [43532, { error: '#N/A' }]);
    assert.ok(first[1]?.dates);
  }, 'pivot-table-str-and-err-in-data'),
  ods(123225, qa + 'PivotTable_FieldsAndItemsExport.cxx#L46', 'The pivot retains eight rows and five columns including totals', (book) => {
    const { body } = pivotOf(book).pivot;
    assert.equal(body?.rows.length, 8);
    assert.equal(body.columns.length, 5);
    assert.equal(body.rows.at(-1)?.kind, 'grand');
    assert.equal(body.columns.at(-1)?.kind, 'grand');
  }, 'tdf123225_pivotTable_row_col_items'),

  ods(76310, imported(1, 492), 'Line breaks inside a formula survive conversion and recalculation', async (book) => {
    assert.equal(book.sheets[0]!.grid.cell(0, 0)?.formula, '1\n+\n2');
    assert.equal((await recalculate(book))(0), 3);
  }),
  ods(76949, exported(2, 439), 'The Excel chi-square distribution function keeps its arguments', async (book) => {
    assert.equal(book.sheets[0]!.grid.cell(0, 0)?.formula, 'CHISQ.DIST(1,1,1)');
    const actual = (await recalculate(book))(0);
    assert.ok(typeof actual === 'number' && Math.abs(actual - 0.682689492137086) < 1e-14);
  }),
  ods(125099, imported(2, 1215), 'Recalculated time differences round to the correct second', async (book) => {
    const at = await recalculate(book);
    const shown = [0, 1].map((row) => formatValue(at(row), formatAt(book, book.sheets[0]!, row, 0).number).text);
    assert.deepEqual(shown, ['03:53:46', '03:24:00']);
  }),
  ods(144740, imported(3, 1326), 'COUNTIF returns one match after recalculating its cell criterion', async (book) => {
    assert.equal((await recalculate(book))(0, 1), 1);
  }),
  ods(151958, imported(4, 1086), 'COUNTIF over four columns counts all twelve text criteria', async (book) => {
    const at = await recalculate(book);
    assert.deepEqual(Array.from({ length: 12 }, (_, i) => at(i + 3, 6)), [17, 6, 6, 6, 5, 5, 4, 4, 4, 3, 3, 3]);
  }),
  ods(75702, exported(2, 1347), 'A line break within a text cell survives both formats', (book) => {
    assert.equal(book.sheets[0]!.grid.cell(0, 0)?.value, 'line1\nline2');
  }, 'tdf75702_textLineBreak'),

  ods(151484, exported(4, 253), 'The validation drop-down retains all four choices', (book) => {
    assert.deepEqual(validChoices(book, { path: ['sheets', 0], ranges: 'B1', active: 'B1' }), ['1', '2', '3', '4']);
  }),
  ods(126305, exported(4, 825), 'Stop, warning and information validations retain distinct alert styles', (book) => {
    const rules = book.sheets[0]!.validations;
    assert.deepEqual(rules?.map(({ error }) => error?.show && (error.style ?? 'stop')), ['stop', 'warning', 'information']);
  }),
  ods(130108, exported(2, 423), 'The conditional style keeps its white bold text and dark red background', (book) => {
    const format = book.sheets[0]!.conditions?.[0]?.format;
    assert.equal(format?.font?.bold, true);
    assert.equal(format.font.italic, false);
    assert.equal(format.font.size, 10);
    assert.deepEqual(format.font.color, { rgb: 'FFFFFF' });
    assert.ok(format.fill?.type === 'pattern' && format.fill.pattern === 'solid');
    assert.deepEqual(format.fill.color, { rgb: 'CC0000' });
  }),
  ods(128895, exported(1, 993), 'The 1,017 hidden empty columns start at H and stop at column 1,024', (book) => {
    const { grid } = book.sheets[0]!;
    assert.ok(!grid.column(6)?.hidden && !grid.column(1024)?.hidden);
    for (let i = 7; i < 1024; i++) assert.ok(grid.column(i)?.hidden);
  }, 'tdf128895_emptyHiddenCols'),
  ods(122331, exported(4, 464), 'The second column remains filtered across all 761 rows', (book) => {
    const filter = book.sheets[0]!.filter;
    assert.equal(filter?.range, 'A1:B761');
    assert.equal(filter.columns?.[1]?.type, 'values');
  }),
  ods(112567, exported(2, 1502), 'A single print title uses the Excel union of repeated rows and columns', (book) => {
    assert.deepEqual(book.names.map(({ name, formula }) => [name, formula]), [['_xlnm.Print_Titles', 'Sheet1!$A:$A,Sheet1!$1:$1']]);
  }),
  ods(121718, exported(4, 568), 'The first worksheet starts on page ten and the second uses automatic numbering', (book) => {
    assert.deepEqual(book.sheets.map((sheet) => sheet.page?.firstPage), [10, undefined]);
  }, 'tdf121718_UseFirstPageNumber'),
  ods(114969, exported(2, 1202), 'Internal hyperlinks target both cells on a sheet with dots in its name', (book) => {
    assert.deepEqual(book.sheets[0]!.links?.map(({ link }) => link.anchor), ["'1.1.1.1'!C1", "'1.1.1.1'!C2"]);
  }, 'sheet_name_with_dots'),
  ods(129969, exported(4, 1052), 'A literal hash in a hyperlink directory stays distinct from the target fragment', (book) => {
    assert.ok(book.sheets[0]!.links?.[0]?.link.url?.endsWith('/%23folder/test.ods#Sheet2.B10'));
  }, 'external_hyperlink'),

  ods(121260, exported(2, 350), 'Both chart series refer to their original sheet and column', (book) => {
    assert.deepEqual(chartOf(book).series.map((s) => s.values?.formula?.replaceAll('$', '')), ['Sheet1!A1:A2', 'Sheet1!B1:B2']);
  }),
  ods(132076, charts + 'chart2export2.cxx#L1526', 'The category axis uses its own two-digit day format', (book) => {
    const axis = chartOf(book).axes.find(({ type }) => type === 'category');
    assert.equal(axis?.format, 'dd');
    assert.equal(axis.formatLinked, false);
  }),
  ods(59857, charts + 'chart2export2.cxx#L1421', 'The grey chart floor stays borderless and the back wall keeps its grey outline', (book) => {
    const chart = chartOf(book);
    assert.deepEqual(chart.floor?.fill, { type: 'solid', color: { rgb: 'CCCCCC' } });
    assert.deepEqual(chart.floor?.line?.fill, { type: 'none' });
    assert.deepEqual(chart.backWall?.line?.fill, { type: 'solid', color: { rgb: 'B3B3B3' } });
  }),
  ods(96161, charts + 'chart2export3.cxx#L641', 'The line chart keeps a uniform series color', (book) => {
    const plot = chartOf(book).plots[0];
    assert.ok(plot?.type === 'line' && !plot.varyColors);
  }),
];
