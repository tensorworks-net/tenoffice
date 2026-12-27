import assert from 'node:assert/strict';
import { textsIn } from '../../src/sheets/layout/testing.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import type { Example } from './example.ts';

const folder = 'assets/sc/testdocs/';
const apache = 'https://github.com/apache/openoffice-org/blob/b5b515c1facf4994f92e6f0544459c895bd595e5/';

// Apache Calc's six versions of the same sheet-type test. The chart is the fourth sheet.
// For the XML and XLSB pair marked 11 we can also check its title and legend against
// the archived Excel 2021 print of the XLSB. Excel uses the saved chart width on Letter.
const types = (suffix: string, checkPrint = false): Example<Workbook> => {
  const path = folder + 'sheettypes_import_' + suffix;
  return {
    file: 'openoffice-org/' + path, issue: 'Apache Calc sheet types', source: apache + path,
    title: 'Two macro sheets, a chart linked to the worksheet and a dialog retain their order', office: true,
    async check(book, _stage, pages) {
      assert.deepEqual(book.sheets.map((s) => [s.name, s.type ?? 'worksheet']), [
        ['Worksheet', 'worksheet'], ['Macrosheet', 'macro'], ['Int Macrosheet', 'macro'], ['Chartsheet', 'chartsheet'], ['Dialogsheet', 'dialog'],
      ]);
      const item = book.sheets[3]!.drawings?.[0];
      assert.ok(item?.drawing.type === 'chart');
      const series = item.drawing.chart.series[0]!;
      assert.equal(series.name?.formula, 'Worksheet!$A$3');
      assert.equal(series.values?.formula, 'Worksheet!$A$4:$A$5');
      if (!checkPrint) return;
      assert.deepEqual(item.anchor, { x: 0, y: 0, width: 725.25, height: 442.5 });
      const sheets = book.sheets.map((s) => ({ ...s, page: { ...s.page, paper: 1, skip: s.type !== 'chartsheet' } }));
      const [page] = await pages({ ...book, sheets });
      const labels = textsIn(page!.scene).filter(({ text }) => text === 'Chartsheet');
      assert.ok(labels.some(({ x, y }) => Math.abs(x - 394.6) < 2 && Math.abs(y - 92.1) < 2));
      assert.ok(labels.some(({ x, y }) => Math.abs(x - 728.5) < 2 && Math.abs(y - 306.9) < 2));
    },
  };
};

export const sheetTypes: readonly Example<Workbook>[] = [
  types('biff5.xls'), types('biff8_11.xls'), types('biff12_11.xlsb', true), types('biff12_12.xlsb'),
  types('xml_11.xlsm', true), types('xml_12.xlsm'),
];
