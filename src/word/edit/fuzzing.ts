// For the tests that try commands at random: documents to begin with, and the commands with random choices for what they ask.
import { applyAll, get, samePath, type Op } from '../../core/document/op.ts';
import { pick, type Dice } from '../../../test/dice.ts';
import { caret, isCaret, mapSelection, select, textsIn, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { embedded, paragraph, richText, run, textLength, type Block, type Embed, type RichText } from '../../core/text/text.ts';
import type { ControlStart, FieldStart, Note, Ruby, WordDocument } from '../model.ts';
import * as whole from './document/index.ts';
import * as fields from './fields/index.ts';
import * as writing from './index.ts';
import * as objects from './objects/index.ts';
import * as pages from './pages/index.ts';
import * as tables from './tables/index.ts';
import { document, table } from './testing.ts';

const edit = { ...writing, ...tables, ...objects, ...fields, ...pages, ...whole };

type Command = (document: WordDocument, selection: TextSelection, roll: Dice) => TextEdit;

const png = { type: 'image/png', data: new Uint8Array([137, 80, 78, 71]) }, who = { author: 'Bee' };
const marker = (type: string, more: object = {}, block = false): Embed => ({ type, ...more, ...(block && { block }) }) as Embed;
const inline = (type: string, more: object = {}) => embedded(marker(type, more));
const line = (text: string): RichText => ({ blocks: [{ ...paragraph(text), open: true }] });
const block = (type: string, more: object = {}): Block => marker(type, more, true) as Block;

export const STARTS: readonly (() => WordDocument)[] = [
  () => document(''),
  () => document('One two\nthree four, five.\n\nsix'),
  () => document([table([['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']])]),
  () => document([paragraph('x', { style: 'Heading1' }), table([['a', { text: 'b', props: { span: 2 } }], [{ text: 'c', props: { merge: 'start' } }, 'd', 'e'], [{ props: { merge: 'continue' } }, 'f\ng', 'h']]), paragraph('y z')]),
  () => document([
    paragraph([run('see '), inline('fieldStart', { instruction: 'PAGE' } satisfies Partial<FieldStart>), run('12', { bold: true }), inline('fieldEnd'), run(' and')]),
    paragraph([inline('bookmarkStart', { id: 'b', name: 'mark' }), run('mar'), run('ked', { italic: true }), inline('bookmarkEnd', { id: 'b' }), inline('commentStart', { id: 'c' }), run('noted'), inline('commentEnd', { id: 'c' })]),
    block('controlStart', { kind: 'richText', id: '5' } satisfies Partial<ControlStart>), paragraph('in it'), table([['q', 'r']]), paragraph('still'), block('controlEnd'), paragraph(''),
  ], { comments: { c: { ...who, content: richText('why') } } }),
  () => document([
    paragraph([run('note'), inline('footnote', { content: { blocks: [paragraph([inline('noteMark'), run(' at the foot')])] } } satisfies Partial<Note>), run(' after')], { list: { id: 'l', level: 0 } }),
    paragraph([run('link', { link: { url: 'http://a' } }), inline('controlStart', { kind: 'text', id: '6' }), run('to fill'), inline('controlEnd')], { list: { id: 'l', level: 1 } }), paragraph('end', { section: document('').section }), paragraph('last'),
  ], { lists: { l: { definition: 'd' } }, listDefinitions: { d: { levels: edit.numberLevels() } } }),
  () => document([paragraph([run('so '), inline('ruby', { base: line('base'), text: line('over it') } satisfies Partial<Ruby>), inline('fieldStart', { instruction: 'TC x', code: line('TC x') } satisfies Partial<FieldStart>), inline('fieldEnd')]), paragraph('and')]),
];

// As several people may leave them: with text that has no mark of its own before a table, or at the end of a body or a cell.
export const LEFT: readonly (() => WordDocument)[] = [
  () => document([line('One two').blocks[0]!, table([['a', 'b'], ['c', 'd']]), paragraph('three')]),
  () => document([paragraph('x'), table([['a', 'b'], ['c', 'd']]), line('four five').blocks[0]!]),
  () => document([paragraph('x y'), { ...table([['', 'b'], ['c', 'd']]), rows: [
    { cells: [{ content: line('in it'), props: {} }, { content: { blocks: [line('out').blocks[0]!, table([['q', 'r']]), line('there').blocks[0]!] }, props: {} }], props: {} },
    { cells: [{ content: richText('c'), props: {} }, { content: { blocks: [paragraph('d'), ...line('e f').blocks] }, props: {} }], props: {} },
  ] } as Block, paragraph('z')]),
  () => document([line('before').blocks[0]!, block('controlStart', { kind: 'richText', id: '5' } satisfies Partial<ControlStart>), line('in').blocks[0]!, table([['q', 'r']]), paragraph('still'), block('controlEnd'), line('so').blocks[0]!,
    table([['s']]), paragraph('')]),
];

const still = (selection: TextSelection): TextEdit => ({ ops: [], selection });
const only = (command: (document: WordDocument, selection: TextSelection, roll: Dice) => readonly Op[]): Command => (document, selection, roll) => {
  const ops = command(document, selection, roll), after = mapSelection(selection, ops, document), left = applyAll(document, ops);
  return { ops, selection: [after.anchor, after.focus].every(({ path }) => get(left, path)) ? after : caret(['body'], 0) };
};
const UNITS = ['letter', 'word', 'paragraph', 'text'] as const;

// Somewhere in any of the texts; now and then from one cell to another.
const anywhere: Command = (document, _, roll) => {
  const all = [...textsIn(document)], { path, text } = pick(roll, all), at = (): number => roll(textLength(text) + 1), other = path.at(-3) === 'cells' && roll(2) === 0 ? pick(roll, all) : undefined;
  if (other && other.path.length === path.length && samePath(other.path.slice(0, -5), path.slice(0, -5))) return still({ anchor: { path, offset: at() }, focus: { path: other.path, offset: 0 } });
  return still(roll(2) ? caret(path, at()) : select(path, at(), at()));
};

export const COMMANDS: Readonly<Record<string, Command>> = {
  anywhere, again: anywhere, elsewhere: anywhere, somewhere: anywhere,
  all: (_, selection) => still({ anchor: { path: ['body'], offset: 0 }, focus: selection.focus }),
  move: (document, selection, roll) => still(edit.move(document, selection, pick(roll, UNITS), roll(2) ? 1 : -1, roll(2) === 0)),
  type: (document, selection, roll) => edit.typeText(document, selection, pick(roll, ['x', ' ', 'yz', '\n', 'a\nb', '- '])),
  overtype: (document, selection) => edit.overtype(document, selection, 'o'),
  enter: edit.enter,
  tab: (document, selection, roll) => edit.tab(document, selection, roll(2) === 0),
  back: (document, selection, roll) => edit.backspace(document, selection, pick(roll, UNITS)),
  delete: (document, selection, roll) => edit.deleteForward(document, selection, pick(roll, UNITS)),
  erase: edit.deleteSelection,
  rule: (document, selection) => edit.inputRule(document, selection) ?? still(selection),
  pageBreak: edit.insertPageBreak,
  bold: (document, selection) => edit.toggleText(document, selection, 'bold'),
  size: (document, selection, roll) => edit.resizeText(document, selection, roll(2) ? 1 : -1),
  align: (document, selection, roll) => edit.formatParagraphs(document, selection, { align: pick(roll, ['end', 'center', null]) }),
  clear: (document, selection) => edit.clearFormatting(document, selection),
  paint: (document, selection, roll) => {
    const look = edit.copyLook(document, anywhere(document, selection, roll).selection);
    return look ? edit.applyLook(document, selection, look) : still(selection);
  },
  case: (document, selection) => edit.changeCase(document, selection, 'upper'),
  indent: (document, selection, roll) => edit.indentParagraphs(document, selection, roll(2) ? 1 : -1),
  replace: (document, selection, roll) => edit.replace(document, selection, edit.find(document, { text: pick(roll, ['e', '[a-c]', '\\n']), regex: true }), { text: pick(roll, ['', 'E', '$&$&']), regex: true }),
  style: (document, selection, roll) => edit.applyStyle(document, selection, pick(roll, ['Heading1', 'Heading2', 'Quote', 'Strong', 'Normal'])),
  newStyle: (document, selection) => edit.createStyle(document, selection, 'Mine'),
  removeStyle: only((document) => edit.removeStyle(document, 'Mine')),
  list: (document, selection, roll) => edit.toggleList(document, selection, pick(roll, ['bullet', 'number'])),
  listLevel: (document, selection, roll) => edit.indentList(document, selection, roll(2) ? 1 : -1),
  restart: (document, selection) => edit.restartList(document, selection),
  continue: edit.continueList,
  table: (document, selection, roll) => edit.insertTable(document, selection, 1 + roll(3), 1 + roll(3)),
  noTable: edit.deleteTable,
  twoTables: edit.splitTable,
  toTable: (document, selection, roll) => edit.textToTable(document, selection, { separator: pick(roll, ['\t', '\n', ' ']) }),
  toText: (document, selection, roll) => edit.tableToText(document, selection, pick(roll, ['\t', '\n'])),
  rows: (document, selection, roll) => edit.insertRows(document, selection, pick(roll, ['above', 'below'])),
  noRows: edit.deleteRows,
  moveRows: (document, selection, roll) => edit.moveRows(document, selection, roll(4)),
  columns: (document, selection, roll) => edit.insertColumns(document, selection, pick(roll, ['before', 'after'])),
  noColumns: edit.deleteColumns,
  moveColumns: (document, selection, roll) => edit.moveColumns(document, selection, roll(4)),
  merge: edit.mergeCells,
  fewerCells: (document, selection, roll) => edit.deleteCells(document, selection, pick(roll, ['left', 'up'])),
  moreCells: (document, selection, roll) => edit.insertCells(document, selection, pick(roll, ['right', 'down'])),
  joinTables: edit.joinTables,
  split: (document, selection, roll) => edit.splitCell(document, selection, 1 + roll(3), 1 + roll(3)),
  unmerge: edit.unmergeCells,
  borders: (document, selection, roll) => edit.setBorders(document, selection, pick(roll, ['all', 'outside', 'inside', 'top']), roll(2) ? { style: 'single', width: 1 } : null),
  width: (document, selection, roll) => edit.setColumnWidth(document, selection, 20 + roll(100)),
  distribute: edit.distributeColumns,
  sort: (document, selection, roll) => edit.sort(document, selection, [{ descending: roll(2) === 0 }]),
  chapter: (document, selection, roll) => {
    const all = edit.outlineOf(document);
    return all.length ? edit.moveChapter(document, selection, pick(roll, all), pick(roll, [undefined, ...all])) : still(selection);
  },
  level: (document, selection, roll) => edit.shiftHeadings(document, selection, roll(2) ? 1 : -1, roll(2) === 0),
  moveParagraphs: (document, selection, roll) => edit.moveParagraphs(document, selection, roll(2) ? 1 : -1),
  section: (document, selection, roll) => edit.insertSectionBreak(document, selection, pick(roll, ['nextPage', 'continuous'])),
  noSection: edit.removeSectionBreak,
  inColumns: (document, selection) => edit.setColumns(document, selection, { count: 2, gap: 10 }),
  turn: (document, selection, roll) => edit.setOrientation(document, selection, roll(2) === 0),
  header: (document, _, roll) => edit.openHeader(document, { section: roll(edit.sectionsOf(document).length), kind: 'headers', variant: 'default' }),
  noHeader: only((document, _, roll) => edit.removeHeader(document, { section: roll(edit.sectionsOf(document).length), kind: 'headers', variant: 'default' })),
  picture: (document, selection) => edit.insertPicture(document, selection, png),
  textBox: (document, selection) => edit.insertTextBox(document, selection, { width: 50, height: 50 }, 'box'),
  link: (document, selection, roll) => edit.setLink(document, selection, roll(3) ? { url: 'http://b' } : null),
  bookmark: (document, selection, roll) => edit.addBookmark(document, selection, pick(roll, ['one', 'two'])),
  noBookmark: only((document) => edit.removeBookmark(document, 'one')),
  note: (document, selection, roll) => edit.insertNote(document, selection, pick(roll, ['footnote', 'endnote'])),
  notes: only((document, _, roll) => edit.convertNotes(document, pick(roll, ['footnote', 'endnote']))),
  comment: (document, selection) => edit.addComment(document, selection, who, 'said'),
  answer: only((document, _, roll) => { const all = edit.commentsIn(document); return all.length ? edit.answerComment(document, pick(roll, all).id, who, 'so').ops : []; }),
  noComment: only((document, _, roll) => { const all = edit.commentsIn(document); return all.length ? edit.deleteComments(document, pick(roll, all).id) : []; }),
  field: (document, selection, roll) => edit.insertField(document, selection, pick(roll, ['PAGE', 'NUMWORDS', '= 1 + 2']), { result: pick(roll, ['', '1']) }),
  refresh: (document, selection) => edit.refreshFields(document, selection, {}, 'document'),
  unlink: (document, selection, roll) => edit.unlinkFields(document, selection, pick(roll, ['document', 'selection'])),
  entry: (document, selection, roll) => edit.markIndexEntry(document, selection, { everywhere: roll(2) === 0 }),
  index: (document, selection) => edit.insertIndex(document, selection, 2, { paginate: () => ({ pages: 1, pageOf: () => undefined }) }),
  cover: only((document, _, roll) => edit.setCoverPage(document, roll(3) ? edit.coverPage(document) : null)),
  formula: (document, selection) => edit.insertFormula(document, selection),
  caption: (document, selection) => edit.insertCaption(document, selection, 'Figure', 'x'),
  control: (document, selection, roll) => edit.insertControl(document, selection, { kind: pick(roll, ['text', 'richText', 'checkbox', 'date']) }),
  noControl: only((document, selection, roll) => { const at = edit.controlsAt(document, selection).at(-1); return at ? edit.removeControl(document, at.path, roll(2) === 0) : []; }),
  equation: (document, selection) => edit.insertEquation(document, selection, '<m:r/>'),
  dropCap: (document, selection, roll) => edit.setDropCap(document, selection, roll(3) ? { lines: 3 } : null),
  watermark: only((document, _, roll) => edit.setWatermark(document, roll(3) ? { text: 'W' } : null)),
  paste: (document, selection, roll) => {
    const from = pick(roll, STARTS)(), part = edit.copy(from, anywhere(from, selection, roll).selection);
    return part ? edit.paste(document, selection, part, pick(roll, ['keepLook', 'useStyles', 'merge', 'text'])) : still(selection);
  },
  pasteRows: (document, selection, roll) => edit.pasteRows(document, selection, pick(roll, STARTS)(), pick(roll, ['above', 'below'])),
  duplicate: (document, selection, roll) => {
    const part = edit.copy(document, anywhere(document, selection, roll).selection);
    return part ? edit.paste(document, selection, part) : still(selection);
  },
  drop: (document, selection, roll) => edit.drop(document, selection, anywhere(document, selection, roll).selection.focus, roll(2) === 0),
  drag: (document, selection) => {
    if (isCaret(selection)) return still(selection);
    const { fragment, edit: gone } = edit.cut(document, selection);
    return fragment ? gone : still(selection);
  },
};
