// What undoing takes back when others work in the same document: a test for each row of the table in docs/collaboration.md, and in
// each of the three applications where it is about something that all of them have. Ann does something, Bob goes on, Ann undoes.
import { expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../src/core/document/op.ts';
import { group, insert, move, shape, type DrawingSelection } from '../src/core/drawing/edit/index.ts';
import type { Editor, EditorOptions } from '../src/core/edit/index.ts';
import { select as selectText, typeText as typeInto } from '../src/core/text/edit/index.ts';
import { embeds, plainText, type Paragraph, type RichText } from '../src/core/text/text.ts';
import * as sheets from '../src/sheets/edit/index.ts';
import { createWorkbook, type Workbook } from '../src/sheets/index.ts';
import * as slides from '../src/slides/edit/index.ts';
import { createPresentation, type Presentation } from '../src/slides/index.ts';
import * as word from '../src/word/edit/index.ts';
import * as tables from '../src/word/edit/tables/index.ts';
import type { WordDocument } from '../src/word/index.ts';
import { at, document as text, shown } from '../src/word/edit/testing.ts';

type Command<D> = (document: D) => Pick<Edit<unknown>, 'ops'>;
class Person<D> {
  readonly editor: Editor<D>;
  readonly #others: Person<D>[];

  constructor(editor: Editor<D>, others: Person<D>[]) {
    this.editor = editor;
    this.#others = others;
    others.push(this);
  }

  does(command: Command<D>): void {
    this.editor.apply(command(this.editor.document).ops);
  }

  tells(): void {
    for (const { editor } of this.#others) editor.merge(this.editor.changes(editor.version));
  }
}

// Each of these does something and tells the other, unless it is done `atOnce`. Then Ann undoes. Returns what both have then, after
// she has done it again, and after she has undone that.
function story<D>(
  edit: (document: D, options: EditorOptions<D>) => Editor<D>, start: D, { ann, bob, atOnce = false }: { ann: readonly Command<D>[]; bob: readonly Command<D>[]; atOnce?: boolean },
): { readonly undone: D; readonly redone: D; readonly before: D; readonly ann: Editor<D> } {
  const people: Person<D>[] = [], one = new Person(edit(start, { client: 1 }), people), other = new Person(edit(start, { client: 2 }), people);
  for (const command of ann) one.does(command);
  if (!atOnce) one.tells();
  for (const command of bob) other.does(command);
  one.tells();
  other.tells();
  const before = one.editor.document, after = (act: () => void): D => {
    act();
    one.tells();
    expect(other.editor.document).toEqual(one.editor.document);
    return one.editor.document;
  };
  const undone = after(() => one.editor.undo()), redone = after(() => one.editor.redo());
  expect(after(() => one.editor.undo())).toEqual(undone);
  return { undone, redone, before, ann: one.editor };
}

const inWord = (start: WordDocument, what: Parameters<typeof story<WordDocument>>[2]) => story<WordDocument>(word.editDocument, start, what);
const inSheets = (start: Workbook, what: Parameters<typeof story<Workbook>>[2]) => story<Workbook>(sheets.editWorkbook, start, what);
const inSlides = (start: Presentation, what: Parameters<typeof story<Presentation>>[2]) => story<Presentation>(slides.editPresentation, start, what);

const types = (where: string, letters: string): Command<WordDocument> => (document) => word.typeText(document, at(document, where), letters);
const enters = (cell: string, what: string, sheet = 0): Command<Workbook> => (book) => sheets.enterText(book, sheets.select(sheet, cell), what);
const values = ({ sheets: all }: Workbook, sheet = 0): string => {
  const rows: string[][] = [];
  for (const [row, column, cell] of all[sheet]!.grid.cells()) (rows[row] ??= [])[column] = String(cell.formula ?? cell.value ?? '');
  return Array.from(rows, (row = []) => Array.from(row, (value = '') => value).join(',')).join('|');
};
const book = (rows: readonly (readonly (string | number)[])[]): Workbook => createWorkbook({ sheets: [{ name: 'One', rows }] });
const deck = (): Presentation => createPresentation({ slides: [{ title: 'one' }, { title: 'two' }] });
type Shape = Extract<Presentation['slides'][number]['shapes'][number], { type: 'shape' }>;
const said = (text: RichText | undefined): string => plainText(text ?? { blocks: [] });
const titles = ({ slides: all }: Presentation): string[] => all.map(({ shapes }) => shapes.map((one) => said((one as Shape).text)).filter(Boolean).join('+'));
const typesOn = (slide: number, index: number, letters: string): Command<Presentation> => (document) => {
  const path = ['slides', slide, 'shapes', index], opened = slides.openText(document, { path });
  return { ops: [...opened.ops, ...typeInto(document, selectText([...path, 'text'], 0), letters).ops] };
};
const boxOn = (slide: number, text = ''): Command<Presentation> => (document) =>
  insert(document, ['slides', slide, 'shapes'], [shape('rect', { x: 10, y: 10, width: 50, height: 50 }, { text })]);
const drawings = (slide: number, ...indexes: readonly number[]): DrawingSelection => ({ drawings: indexes.map((index) => ({ path: ['slides', slide, 'shapes', index] })) });

const placeOfTable = ({ body }: WordDocument): Path => [...embeds(body)].filter(({ embed }) => embed.type === 'table').map(({ offset }) => ['body', offset])[0]!;

const TESTS: Readonly<Record<string, () => void>> = {
  'I write, they write in the middle of it'() {
    const { undone, redone } = inWord(text('one two'), { ann: [types('one| two', ' and a half')], bob: [types('and| a', ' HERE')] });
    expect([shown(undone), shown(redone)]).toEqual(['one HERE two', 'one and HERE a half two']);
  },
  'I write, they delete some of it'() {
    const { undone, redone } = inWord(text('one two'), {
      ann: [types('one| two', ' and a half')], bob: [(document) => word.deleteSelection(document, at(document, 'and[ a half]'))],
    });
    expect([shown(undone), shown(redone)]).toEqual(['one two', 'one and two']);
  },
  'I delete a paragraph, a row, a slide or a sheet while they write in it'() {
    const { undone, before } = inWord(text('one\ntwo\nthree'), {
      ann: [(document) => word.deleteSelection(document, at(document, '[two', 'two\n]'))], bob: [types('tw|o', 'HERE')], atOnce: true,
    });
    expect([shown(before), shown(undone)]).toEqual(['one\nHEREthree', 'one\ntwHEREo\nthree']);

    const rows = inSheets(book([['a', 1], ['b', 2], ['c', 3]]), {
      ann: [(book) => sheets.deleteLines(book, sheets.select(0, 'A2:B2'), 'rows')], bob: [enters('B2', '20')], atOnce: true,
    });
    expect([values(rows.before), values(rows.undone)]).toEqual(['a,1|c,3', 'a,1|b,20|c,3']);

    const slide = inSlides(deck(), { ann: [(document) => slides.removeSlides(document, slides.selectSlides(1))], bob: [typesOn(1, 0, 'HERE ')], atOnce: true });
    expect([titles(slide.before), titles(slide.undone)]).toEqual([['one'], ['one', 'HERE two']]);

    const two = createWorkbook({ sheets: [{ name: 'One' }, { name: 'Two', rows: [['a']] }] });
    const sheet = inSheets(two, { ann: [(book) => sheets.deleteSheets(book, sheets.select(1, 'A1'))], bob: [enters('B1', 'HERE', 1)], atOnce: true });
    expect([sheet.before.sheets.length, values(sheet.undone, 1)]).toEqual([1, 'a,HERE']);
  },
  'I put in a table, a slide, a shape or a sheet, they write in it'() {
    const { undone, redone, before } = inWord(text('one\ntwo'), {
      ann: [types('one|', '!'), (document) => tables.insertTable(document, at(document, '|two'), 2, 2)],
      bob: [(document) => word.typeText(document, selectText(['body', 5, 'rows', 0, 'cells', 1, 'content'], 0), 'HERE')],
    });
    expect(shown(before)).toBe('one!\n[|HERE / |]\ntwo');
    expect(shown(undone)).toBe('one\n[|HERE / |]\ntwo'); // the step before it is undone instead
    expect(redone).toEqual(before);

    const slide = inSlides(deck(), { ann: [(document) => slides.addSlide(document, slides.selectSlides(1))], bob: [typesOn(2, 0, 'HERE')] });
    expect([titles(slide.undone), slide.ann.canUndo]).toEqual([['one', 'two', 'HERE'], false]);
    const box = inSlides(deck(), { ann: [boxOn(0)], bob: [typesOn(0, 1, 'HERE')] });
    expect(titles(box.undone)).toEqual(['one+HERE', 'two']);
    const sheet = inSheets(book([['a']]), { ann: [(book) => sheets.addSheet(book, sheets.select(0, 'A1'))], bob: [enters('A1', 'HERE', 1)] });
    expect(values(sheet.undone, 1)).toBe('HERE');
  },
  'the same, but they have only looked at it, or deleted what they wrote'() {
    const cell = selectText(['body', 4, 'rows', 0, 'cells', 1, 'content'], 0);
    const { undone } = inWord(text('one\ntwo'), {
      ann: [(document) => tables.insertTable(document, at(document, '|two'), 2, 2)],
      bob: [(document) => word.typeText(document, cell, 'x'), (document) => word.deleteSelection(document, selectText(cell.anchor.path, 0, 1))],
    });
    expect(shown(undone)).toBe('one\ntwo');
  },
  'I comment on something, they answer'() {
    const who = { author: 'Bob' }, thread = { author: 'Bob', text: 'Yes' }, answer = { author: { name: 'Bob' }, text: 'Yes' };
    const { undone } = inWord(text('one two'), {
      ann: [(document) => word.addComment(document, at(document, '[one]'), { author: 'Ann' }, 'Why?')],
      bob: [(document) => word.answerComment(document, Object.keys(document.comments)[0]!, who, 'Because')],
    });
    expect(Object.values(undone.comments).map(({ content }) => said(content))).toEqual(['Why?', 'Because']);
    const sheet = inSheets(book([['a']]), {
      ann: [(book) => sheets.addComment(book, sheets.select(0, 'A1'), { author: 'Ann', text: 'Why?' })], bob: [(book) => sheets.addComment(book, sheets.select(0, 'A1'), thread)],
    });
    expect(sheet.undone.sheets[0]!.comments).toHaveLength(2);
    const slide = inSlides(deck(), {
      ann: [(document) => slides.addComment(document, { path: ['slides', 0] }, { author: { name: 'Ann' }, text: 'Why?' })],
      bob: [(document) => slides.replyToComment(document, { comment: { path: ['slides', 0, 'comments', 0] } }, answer)],
    });
    expect(slide.undone.slides[0]!.comments).toHaveLength(2);
  },
  'I put in several things at once, they write in one of them'() {
    const table = tables.insertTable(text('x'), at(text('x'), '|x'), 1, 2), from = applyAll(text('x'), table.ops);
    const pasted = word.copy(from, word.selectAll(from, at(from, '|x')))!;
    const { undone, redone, before } = inWord(text('one two'), {
      ann: [(document) => word.paste(document, at(document, 'one| two'), pasted)],
      bob: [(document) => word.typeText(document, selectText([...placeOfTable(document), 'rows', 0, 'cells', 0, 'content'], 0), 'HERE')],
    });
    expect([shown(undone), redone]).toEqual(['one\n[HERE|]\n two', before]);

    const slide = inSlides(deck(), {
      ann: [(document) => slides.pasteSlides(document, slides.selectSlides(1), slides.copySlides(document, slides.selectSlides(0, 1))!)], bob: [typesOn(3, 0, 'HERE ')],
    });
    expect([titles(slide.before), titles(slide.undone), titles(slide.redone)]).toEqual([['one', 'two', 'one', 'HERE two'], ['one', 'two', 'HERE two'], ['one', 'two', 'one', 'HERE two']]);
    const rows = inSheets(book([['a'], ['b']]), { ann: [(book) => sheets.insertLines(book, sheets.select(0, 'A2:A4'), 'rows')], bob: [enters('B3', 'HERE')] });
    expect([values(rows.before), values(rows.undone), values(rows.redone)]).toEqual(['a||,HERE||b', 'a|,HERE|b', 'a||,HERE||b']);
  },
  'I put in a column of a table, they write in one of its cells'() {
    const cell = (row: number, column: number) => ['body', 0, 'rows', row, 'cells', column, 'content'];
    const start = applyAll(text('x'), tables.insertTable(text('x'), at(text('x'), '|x'), 2, 1).ops);
    const { undone } = inWord(start, {
      ann: [(document) => tables.insertColumns(document, selectText(cell(0, 0), 0))], bob: [(document) => word.typeText(document, selectText(cell(1, 1), 0), 'HERE')],
    });
    expect(shown(undone)).toBe('[| / |HERE]\nx');
  },
  'I group drawings, or make a table of some text, they write in it'() {
    const { undone } = inSlides(applyAll(deck(), [...boxOn(0, 'a')(deck()).ops, ...boxOn(0, 'b')(deck()).ops]), {
      ann: [(document) => group(document, drawings(0, 1, 2))], bob: [(document) => typeInto(document, selectText(['slides', 0, 'shapes', 1, 'children', 0, 'text'], 0), 'HERE ')],
    });
    expect(undone.slides[0]!.shapes.map(({ type }) => type)).toEqual(['shape', 'group']);
    const table = inWord(text('a\tb'), {
      ann: [(document) => tables.textToTable(document, word.selectAll(document, selectText(['body'], 0)))],
      bob: [(document) => word.typeText(document, selectText(['body', 0, 'rows', 0, 'cells', 0, 'content'], 0), 'HERE ')],
    });
    expect(shown(table.undone)).toBe('[HERE a|b]\n');
  },
  'I set something, they set it to something else'() {
    const { undone, ann } = inSheets(book([['a', 1]]), { ann: [enters('A1', 'before'), enters('B1', '2')], bob: [enters('B1', '3')] });
    expect([values(undone), ann.canUndo]).toEqual(['a,3', false]); // the step before it is undone instead
  },
  'I format something, they write in the middle of it'() {
    const { undone, before } = inWord(text('one two three'), {
      ann: [(document) => word.toggleText(document, at(document, '[one two three]'), 'bold')],
      bob: [types('two| three', ' HERE'), (document) => word.toggleText(document, at(document, '[three]'), 'italic')],
    });
    const looks = ({ body: { blocks: [block] } }: WordDocument): unknown => (block as Paragraph).content.map(({ text, props }) => [text, ...Object.keys(props).filter((key) => !key.endsWith('Complex'))]);
    expect([looks(before), looks(undone)]).toEqual([[['one two HERE ', 'bold'], ['three', 'bold', 'italic']], [['one two HERE '], ['three', 'italic']]]);
  },
  'I move something, they write in it'() {
    const slide = inSlides(deck(), { ann: [(document) => slides.moveSlides(document, slides.selectSlides(1), 0)], bob: [typesOn(0, 0, 'HERE ')] });
    expect([titles(slide.before), titles(slide.undone)]).toEqual([['HERE two', 'one'], ['one', 'HERE two']]);
    const box = inSlides(applyAll(deck(), boxOn(0)(deck()).ops), { ann: [(document) => move(document, drawings(0, 1), [100, 0])], bob: [typesOn(0, 1, 'HERE')] });
    expect([titles(box.undone), box.undone.slides[0]!.shapes[1]!.frame]).toEqual([['one+HERE', 'two'], { x: 10, y: 10, width: 50, height: 50 }]);
    const rows = inSheets(book([['a', 1], ['b', 2], ['c', 3]]), { ann: [(book) => sheets.moveLines(book, sheets.select(0, 'A1'), 'rows', 3)], bob: [enters('B3', '10')] });
    expect([values(rows.before), values(rows.undone)]).toEqual(['b,2|c,3|a,10', 'a,10|b,2|c,3']);
  },
  'I move something, they move it elsewhere'() {
    const three = createPresentation({ slides: [{ title: 'one' }, { title: 'two' }, { title: 'three' }] });
    const slide = inSlides(three, { ann: [(document) => slides.moveSlides(document, slides.selectSlides(0), 2)], bob: [(document) => slides.moveSlides(document, slides.selectSlides(1), 3)] });
    expect([titles(slide.before), titles(slide.undone)]).toEqual([['two', 'three', 'one'], ['two', 'three', 'one']]);
  },
  'I replace a word, they replace mine'() {
    const over = (from: string, to: string): Command<WordDocument> => (document) => word.typeText(document, at(document, `[${from}]`), to);
    const { undone, redone } = inWord(text('a cat here'), { ann: [over('cat', 'dog')], bob: [over('dog', 'bird')] });
    expect([shown(undone), shown(redone)]).toEqual(['a bird here', 'a bird here']);
  },
  'I replace all of something, they change one of them'() {
    const { undone } = inWord(text('cat, cat and cat'), {
      ann: [(document) => word.replace(document, word.selectAll(document, selectText(['body'], 0)), word.find(document, { text: 'cat' }), { text: 'dog' })],
      bob: [(document) => word.typeText(document, at(document, ', [dog] and'), 'bird')],
    });
    expect(shown(undone)).toBe('cat, bird and cat');
  },
  'I sort, they change one of the values'() {
    const rows = inSheets(book([['c', 3], ['a', 1], ['b', 2]]), { ann: [(book) => sheets.sortCells(book, sheets.select(0, 'A1:B3'), [{ at: 0 }])], bob: [enters('B1', '10')] });
    expect([values(rows.before), values(rows.undone)]).toEqual(['a,10|b,2|c,3', 'c,3|a,10|b,2']);
  },
};

for (const [name, run] of Object.entries(TESTS)) test(name, run);
