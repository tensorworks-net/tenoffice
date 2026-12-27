// Reproduce the operations in the corresponding release's QA test on the actual attachment.
import assert from 'node:assert/strict';
import { plainText } from '../../src/core/text/text.ts';
import { read, write } from '../../src/index.ts';
import { deleteLines, editWorkbookAlone, mergeCells, select } from '../../src/sheets/edit/index.ts';
import { seekGoal } from '../../src/sheets/formula/analysis/goal.ts';
import { Calculation } from '../../src/sheets/formula/calculation.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

const base = 'https://github.com/LibreOffice/core/blob/';
const seven = 'libreoffice-7.3.7.2/sc/qa/uitest/data/';
const qa7 = base + 'e114eadc50a9ff8d8c8a0567d6da8f454beeb84f/sc/qa/uitest/';

function controls(tag: string, revision: string, test: string): Example<Workbook> {
  return {
    file: tag + '/sc/qa/unit/data/xlsx/tdf120301_xmlSpaceParsing.xlsx', issue: 'tdf#120301',
    source: base + revision + '/sc/qa/unit/' + test,
    title: 'No indentation or line breaks from the VML in either form caption',
    check(book) {
      const items = book.sheets[0]!.drawings!;
      assert.equal(items.length, 2);
      for (const [i, caption] of ['Check Box 1', 'Option Button 2'].entries()) {
        const { control, drawing } = items[i]!;
        assert.match(control!, i ? /objectType="Radio"/ : /objectType="CheckBox"/);
        assert.ok(drawing.type === 'shape' && drawing.text);
        assert.equal(plainText(drawing.text), caption);
      }
    },
  };
}

export const sheetReleases: readonly Example<Workbook>[] = [
  {
    file: seven + 'tdf123877.xlsx', issue: 'tdf#123877', source: qa7 + 'calc_tests9/tdf123877.py#L29-L47',
    title: 'Keep all nine editable ranges in XLSX and report the limits of the ODS export',
    async check(book) {
      const sheet = book.sheets[0]!;
      assert.ok(sheet.protection);
      // Two different names point at the same cells. Both must remain in the Excel file.
      assert.deepEqual(sheet.protectedRanges?.map(({ name, ranges }) => name + '=' + ranges).sort(), [
        'Range1=B8:B39', 'Range2=D8:I38', 'Range3=K8:M38', 'Range4=O8:T38', 'Range5=O8:T38',
        'Range6=V8:Z38', 'Range7=AD8:AD38', 'Range8=AF8:AF38', 'Range9=D41:AE49',
      ]);
      const warnings: string[] = [];
      const data = await write(book, 'ods', { onWarning: ({ where, message }) => { if (where === sheet.name) warnings.push(message); } });
      const reopened = await read(data, { name: 'ranges.ods' });
      assert.ok(reopened.kind === 'sheets' && reopened.sheets[0]?.protection);
      assert.ok(warnings.some((message) => message.startsWith('The password of the protection')));
      assert.ok(warnings.some((message) => message.startsWith('Ranges of a protected sheet')));
    },
  },
  {
    file: 'libreoffice-24.8.7.2/sc/qa/extras/testdocuments/tdf131562.xlsm', issue: 'tdf#131562',
    source: 'https://bugs.documentfoundation.org/show_bug.cgi?id=131562',
    title: 'Keep the module code name and the attached VBA project as data without running the macro',
    check(book) {
      assert.equal(book.sheets[0]?.code, 'Munka1');
      const parts = Object.values(book.kept?.parts ?? {}).filter(({ from }) => from?.type === 'vbaProject');
      assert.equal(parts.length, 1);
      assert.equal(parts[0]!.data.length, 13312);
    },
  },
  controls('libreoffice-6.2.8.2', 'f82ddfca21ebc1e222a662a32b25c0c9d20169ee', 'subsequent_filters-test.cxx#L4203-L4218'),
  controls('libreoffice', '3522c0c1d1b0d1ef3ab59d1e3b5622731611688c', 'subsequent_filters_test3.cxx#L609'),
  {
    file: seven + 'tdf99386.ods', issue: 'tdf#99386', source: qa7 + 'calc_tests4/tdf99386.py#L17-L26', office: true,
    title: 'Undoing a merge refreshes the reference in B2 without a full recalculate',
    async check(book) {
      const editor = editWorkbookAlone(book);
      const calc = new Calculation(editor.document, { all: true });
      await calc.finish();
      assert.equal(calc.value(0, 1, 1), 'This');
      editor.on(({ document, ops }) => calc.update(document, ops));
      editor.apply(mergeCells(editor.document, select(0, 'A1:B1')).ops);
      await calc.finish();
      assert.deepEqual(editor.document.sheets[0]!.merges, ['A1:B1']);
      assert.equal(calc.value(0, 0, 0), 'This');
      assert.equal(calc.value(0, 1, 1), 0);
      editor.undo();
      await calc.finish();
      assert.equal(calc.value(0, 1, 1), 'This');
    },
  },
  {
    file: seven + 'tdf91217.ods', issue: 'tdf#91217', source: qa7 + 'calc_tests9/tdf91217.py#L20-L35', office: true,
    title: 'Delete 1,050 rows of Daily, undo and redo, preserving the first sheet',
    check(book) {
      const editor = editWorkbookAlone(book);
      const daily = () => editor.document.sheets[2]!;
      assert.equal(daily().name, 'Daily');
      const before = daily().grid.cell(1124, 0)?.formula;
      assert.ok(before);
      const verify = (removed: boolean) => {
        assert.equal(editor.document.sheets[0]!.grid.cell(0, 0)?.value, 'Dist');
        assert.equal(daily().grid.cell(1124, 0)?.formula, removed ? undefined : before);
        assert.ok(daily().grid.cell(74, 0)?.formula);
      };
      editor.apply(deleteLines(editor.document, select(2, 'A76:A1125'), 'rows').ops);
      verify(true);
      editor.undo();
      verify(false);
      editor.redo();
      verify(true);
    },
  },
  {
    file: 'libreoffice-24.8.7.2/sc/qa/uitest/data/tdf43693.ods', issue: 'tdf#43693', office: true,
    source: base + 'e07d0a63a46349d29051da79b1fde8160bab2a89/sc/qa/uitest/goalSeek/tdf43693.py#L19-L34',
    title: 'Goal Seek finds the rate in H5 that leaves no balance in K248',
    async check(book) {
      const calc = await recalculate(book);
      const found = seekGoal(calc, {
        cell: { sheet: 0, row: 247, column: 10 }, changing: { sheet: 0, row: 4, column: 7 }, target: 0,
      });
      assert.ok(found?.reached);
      assert.equal(found.value, 0.04);
      assert.equal(found.result, 0);
    },
  },
];
