import assert from 'node:assert/strict';
import { child, elements, parseXml } from '../../src/core/package/xml.ts';
import { isRichText, plainText } from '../../src/core/text/text.ts';
import { wordsIn } from '../../src/sheets/layout/testing.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import type { Example } from './example.ts';

// These 2014 templates in the ooxml-strict directory use the 2006 Transitional
// spreadsheet namespace. Excel's own Strict notes are tested in xlsx/comments.test.ts.
const source = 'https://github.com/SheetJS/libreoffice_test-files/blob/5b50cc20b7b642a32b589e2366ee3a55451ce799/';
type Sample = Example<Workbook>;
const template = (name: string, title: string, check: Sample['check']): Sample => {
  const part = 'ooxml-strict/' + (name.startsWith('test-') || name.includes('/') ? name : 'calc/templates/' + name) + '.xlsx';
  return { file: 'sheetjs-libreoffice/' + part, issue: 'LibreOffice OOXML templates', source: source + part, title, check };
};
const scenarios = (name: string, current: number, inputs: string[]) =>
  template(name, 'Preserve the selected scenario and every market-share input for C6', (book) => {
    const list = child(parseXml(book.sheets[0]!.extra!), 'x:scenarios');
    assert.equal(list?.attributes['current'], String(current));
    assert.equal(list?.attributes['show'], String(current));
    assert.deepEqual([...elements(list, 'x:scenario')].map((scenario) =>
      [...elements(scenario, 'x:inputCells')].find((cell) => cell.attributes['r'] === 'C6')?.attributes['val']), inputs);
  });

export const sheetStrict: readonly Sample[] = [
  template('autofilter', 'The B3:D12 filter leaves the title above the column labels', (book) => {
    const { grid, filter } = book.sheets[0]!;
    assert.equal(filter?.range, 'B3:D12');
    assert.deepEqual([1, 2, 3].map((column) => grid.cell(2, column)?.value), ['Name', 'Star', 'Score']);
    assert.equal(grid.cell(0, 0)?.value, 'Autofilter');
    assert.equal(grid.cell(11, 3)?.value, 7);
  }),
  template('bookviews', 'Keep the visible three-sheet window and its saved tab ratio', (book) => {
    const view = child(parseXml(book.extra!), 'x:bookViews', 'x:workbookView')!;
    assert.equal(view.attributes['tabRatio'], '600');
    assert.equal(view.attributes['showSheetTabs'], 'true');
    assert.equal(view.attributes['windowWidth'], '16384');
    assert.equal(view.attributes['windowHeight'], '8192');
    assert.equal(book.sheets.length, 3);
  }),
  template('breaks', 'Break after row 25 and column E at a print scale of 96 percent', (book) => {
    const page = book.sheets[0]!.page!;
    assert.deepEqual(page.rowBreaks, [25]);
    assert.deepEqual(page.columnBreaks, [5]);
    assert.equal(page.scale, 0.96);
  }),
  template('calcpr', 'Keep A1 mode, calculate-on-save and two requested calculation threads', (book) => {
    const props = child(parseXml(book.extra!), 'x:calcPr')!.attributes;
    assert.equal(props['refMode'], 'A1');
    assert.equal(props['calcOnSave'], 'true');
    assert.equal(props['concurrentManualCount'], '2');
  }),
  template('col', 'Best-fit column widths extend one column past IV', (book) => {
    const grid = book.sheets[0]!.grid;
    for (const column of [0, 255, 256]) {
      assert.equal(grid.column(column)?.bestFit, true);
      assert.equal(grid.column(column)?.width, 11.6745098039216);
    }
    assert.equal(grid.column(257)?.bestFit, undefined);
  }),
  template('commentpr', 'The note on D12 uses its VML anchor from E12 to F13', (book) => {
    const [note] = book.sheets[0]!.comments!;
    assert.equal(note!.cell, 'D12');
    assert.equal(plainText(note!.text), 'comment');
    assert.deepEqual(note!.box, { from: { cell: 'E12', dx: 9.75, dy: 3 }, to: { cell: 'F13', dx: 42, dy: 6.75 } });
  }),
  template('comments', 'The three lines of the note belong to C7', (book) => {
    const [note] = book.sheets[0]!.comments!;
    assert.equal(note!.cell, 'C7');
    assert.equal(plainText(note!.text).trim(), 'Note1\nNote2\nNote3');
  }),
  template('datavalidation', 'D5 has a separate prompt between two ranges with the same decimal limits', (book) => {
    const rules = book.sheets[0]!.validations!;
    assert.deepEqual(rules.map(({ ranges }) => ranges), ['D4 D6:D15', 'E5:E14', 'D5']);
    for (const rule of [rules[0]!, rules[2]!]) {
      assert.equal(rule.type, 'decimal');
      assert.deepEqual(rule.formulas, ['10', '20']);
      assert.equal(rule.error?.message, 'Ten to twenty only');
    }
    assert.equal(rules[1]!.operator, 'lessThan');
    assert.equal(rules[2]!.prompt?.message, '10 to 20');
  }),
  template('definednames', 'The Name, Age and Salary ranges refer to three adjacent columns', (book) => {
    for (const [name, letter] of [['Name', 'B'], ['Age', 'C'], ['Salary', 'D']]) {
      assert.equal(book.names.find((n) => n.name === name)?.formula.trim(), 'Sheet1!$' + letter + '$4:$' + letter + '$5');
    }
    assert.equal(book.names.find((n) => n.name === 'Name')?.comment, 'Simple Comment');
  }),
  template('fileversion', 'A workbook marked as written by Calc opens with all three sheets and its shared string', (book) => {
    assert.deepEqual(book.sheets.map((sheet) => sheet.name), ['Sheet1', 'Sheet2', 'Sheet3']);
    assert.equal(book.sheets[0]!.grid.cell(0, 0)?.value, 'workbookPr');
  }),
  template('headerfooter', 'Replace the sheet name and page number fields on the printed page', async (_book, _stage, pages) => {
    const words = wordsIn((await pages())[0]!.scene).join('');
    assert.match(words, /muthusubaSheet1/);
    assert.match(words, /Page 1/);
  }),
  template('headerfooter2', 'Even pages have separate text and headers keep their own scale and margins', (book) => {
    const header = book.sheets[0]!.page!.headerFooter!;
    assert.equal(header.differentOddEven, true);
    assert.equal(header.alignWithMargins, false);
    assert.equal(header.scaleWithDocument, false);
    assert.match(header.evenHeader!, /muthusuba-even/);
    assert.match(header.evenFooter!, /Pageeven &P/);
  }),
  template('headerfooter3', 'The first page uses the first header and footer ahead of odd and even text', async (book, _stage, pages) => {
    const header = book.sheets[0]!.page!.headerFooter!;
    assert.equal(header.differentFirst, true);
    assert.equal(header.differentOddEven, true);
    assert.match(wordsIn((await pages())[0]!.scene).join(''), /muthusuba-firstSheet1Pagefirst 1/);
  }),
  template('hyperlinks', 'The label and the URL in column B lead to different external targets', (book) => {
    assert.deepEqual(book.sheets[0]!.links?.map(({ range, link, text }) => [range, link.url, text]), [
      ['B4', 'http://www.novell.com/', 'hyperlink'], ['B5', 'http://www.go-oo.org/', 'http://www.go-oo.org/'],
    ]);
  }),
  scenarios('inputcells', 1, ['0.5', '0.3']),
  template('page-setup-a4', 'Despite the filename, paperSize 1 requests portrait Letter', async (book, _stage, pages) => {
    assert.equal(book.sheets[0]!.page?.paper, 1);
    const [page] = await pages();
    assert.deepEqual([page!.width, page!.height], [612, 792]);
  }),
  template('page-setup-custom-size', 'The specified 253 mm square paper determines both printed dimensions', async (_book, _stage, pages) => {
    const [page] = await pages();
    for (const side of [page!.width, page!.height]) assert.ok(Math.abs(side * 25.4 / 72 - 253) < 0.001);
  }),
  template('pagesetuppr', 'Keep automatic break display off and leave fit-to-page disabled', (book) => {
    const sheet = book.sheets[0]!;
    assert.equal(child(parseXml(sheet.extra!), 'x:sheetPr', 'x:pageSetUpPr')?.attributes['autoPageBreaks'], 'false');
    assert.equal(sheet.page?.fitWidth, undefined);
    assert.equal(sheet.page?.fitHeight, undefined);
  }),
  template('printoptions', 'Print the cells without headings, grid lines or centering', (book) => {
    const page = book.sheets[0]!.page!;
    assert.ok(!page.headings && !page.gridLines && !page.centerHorizontally && !page.centerVertically);
    assert.equal(book.sheets[0]!.grid.cell(1, 4)?.value, 'page setup');
  }),
  scenarios('scenario', 2, ['0.5', '0.3', '0.7', '0.3']),
  template('selection', 'The top-left pane starts at A1, independently of its populated second row', (book) => {
    const sheet = book.sheets[0]!;
    assert.equal(sheet.view?.topLeft, 'A1');
    assert.equal(sheet.view?.active ?? 'A1', 'A1');
    assert.equal(sheet.grid.cell(1, 4)?.value, 'page margins');
  }),
  template('sheetpr', 'Keep the C3 synchronization reference with both axes disabled', (book) => {
    const props = child(parseXml(book.sheets[0]!.extra!), 'x:sheetPr')!.attributes;
    assert.equal(props['syncRef'], 'C3');
    assert.equal(props['syncHorizontal'], 'false');
    assert.equal(props['syncVertical'], 'false');
  }),
  template('sheetview', 'Scrolling to B2 leaves both pane labels in column A', (book) => {
    const { grid, view } = book.sheets[0]!;
    assert.equal(view?.topLeft, 'B2');
    assert.equal(grid.cell(2, 0)?.value, 'Pane 1');
    assert.equal(grid.cell(20, 0)?.value, 'Pane 2');
  }),
  template('workbookpr', 'Keep the privacy flag and the rule for updating external links', (book) => {
    const props = child(parseXml(book.extra!), 'x:workbookPr')!.attributes;
    assert.equal(props['filterPrivacy'], 'true');
    assert.equal(props['updateLinks'], 'userSet');
    assert.equal(props['saveExternalLinkValues'], 'false');
  }),
  template('test-refmode', 'R1C1 display mode leaves the stored A1 formula and the active cell intact', (book) => {
    assert.equal(child(parseXml(book.extra!), 'x:calcPr')!.attributes['refMode'], 'R1C1');
    assert.equal(book.sheets[0]!.view?.active, 'A3');
    assert.equal(book.sheets[0]!.grid.cell(1, 0)?.formula, 'A1*2');
    assert.equal(book.sheets[0]!.grid.cell(1, 0)?.value, 246);
  }),
  template('sml_tests/templates/test-sst', 'Six shared strings keep the space and styling of the second run', (book) => {
    const pairs = Array.from({ length: 6 }, (_, row) => {
      const value = book.sheets[0]!.grid.cell(row, 0)?.value;
      assert.ok(isRichText(value));
      const first = value.blocks[0]!;
      assert.ok(first.type === 'paragraph' && 'content' in first);
      const [a, b] = first.content;
      assert.ok(a?.text?.endsWith(' ') && b?.text);
      return b.props;
    });
    assert.deepEqual([pairs[0]!.underline, pairs[1]!.strike, pairs[2]!.outline, pairs[3]!.size, pairs[4]!.font?.latin, pairs[5]!.script],
      ['single', 'single', true, 12, 'Courier Std', 'super']);
  }),
];
