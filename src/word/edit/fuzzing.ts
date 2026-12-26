// For the tests that try commands at random: documents to begin with, and the commands with random choices for what they ask.
import { applyAll, get, samePath, type Op } from '../../core/document/op.ts';
import { pick, type Dice } from '../../../test/dice.ts';
import { caret, isCaret, mapSelection, select, textsIn, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { Editor } from '../../core/edit/editor.ts';
import { equal } from '../../core/equal.ts';
import { entryOf } from '../../core/entries.ts';
import { embedded, isParagraph, isRichText, locate, paragraph, richText, run, textLength, type Block, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { ControlStart, FieldStart, Note, Ruby, Table, WordDocument } from '../model.ts';
import * as whole from './document/index.ts';
import * as fields from './fields/index.ts';
import * as writing from './index.ts';
import * as objects from './objects/index.ts';
import * as pages from './pages/index.ts';
import * as tables from './tables/index.ts';
import { validate } from './check.ts';
import { fits } from './fits.ts';
import { document, shown, table } from './testing.ts';
import { tracked } from './track.ts';

const edit = { ...writing, ...tables, ...objects, ...fields, ...pages, ...whole };

type Command = (document: WordDocument, selection: TextSelection, roll: Dice) => TextEdit;

const png = { type: 'image/png', data: new Uint8Array([137, 80, 78, 71]) }, who = { author: 'Bee' };
const marker = (type: string, more: object = {}, block = false): Embed => ({ type, ...more, ...(block && { block }) }) as Embed;
const inline = (type: string, more: object = {}) => embedded(marker(type, more));
const line = (text: string): RichText => ({ blocks: [{ ...paragraph(text), open: true }] });
const block = (type: string, more: object = {}): Block => marker(type, more, true) as Block;

const box = (): Inline[] => [inline('fieldStart', { instruction: 'FORMCHECKBOX', form: { type: 'checkbox' } } satisfies Partial<FieldStart>), inline('fieldEnd')];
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
  // Every paragraph and mark with a look of its own, and three sections.
  () => document([
    paragraph([run('one '), run('red', { color: { rgb: 'FF0000' } })], { align: 'center' }, { bold: true }), paragraph('ends', { section: { ...document('').section, columns: { count: 2, gap: 20 } } }, { italic: true }),
    paragraph('two', { indentStart: 20 }, { size: 20 }), paragraph('', { spaceAfter: 9 }, { size: 8 }), paragraph([run('three', { bold: true })], { align: 'end', section: document('').section }), paragraph('last', { spaceBefore: 5 }, { italic: true }),
  ]),
  // Boxes of an old form, which are fields that show nothing.
  () => document([paragraph([...box(), run(' yes')]), table([[{ blocks: [paragraph(box())] }, 'no'], ['x', { blocks: [paragraph([run('or '), ...box()])] }]]), paragraph(box())]),
];

// One of everything that a selection can begin or end in, or go over.
export const everything = (): WordDocument => document([
  paragraph([run('before '), inline('footnote', { content: { blocks: [paragraph([inline('noteMark'), run(' the note')])] } } satisfies Partial<Note>), run(' it '), run('unseen', { hidden: true }), run(' and on')]),
  table([[{ text: 'wide', props: { span: 2 } }, 'c'], [{ text: 'tall', props: { merge: 'start' } }, 'e', { blocks: [paragraph('deep'), table([['in one', 'in two']]), paragraph('below')] }], [{ props: { merge: 'continue' } }, 'half', 'last']]),
  paragraph([run('fill '), inline('controlStart', { kind: 'text', id: '7' } satisfies Partial<ControlStart>), run('this in'), inline('controlEnd'), run(' or '), inline('controlStart', { kind: 'richText', id: '8', placeholder: true } satisfies Partial<ControlStart>),
    run('choose', { style: 'PlaceholderText' }), inline('controlEnd'), run(' page '), inline('fieldStart', { instruction: 'PAGE' } satisfies Partial<FieldStart>), run('3'), inline('fieldEnd'), run('.')]),
  block('controlStart', { kind: 'richText', id: '9' } satisfies Partial<ControlStart>), paragraph('around'), table([['held']]), paragraph('it'), block('controlEnd'),
  paragraph([run('shape '), inline('drawing', { drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 20, height: 20 }, text: richText('written') } }), run(' after')]),
], { headers: { h: richText('header') }, section: { ...document('').section, headers: { default: 'h' } } });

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
const onComment = (command: (document: WordDocument, selection: TextSelection, id: string, roll: Dice) => TextEdit): Command => (document, selection, roll) => {
  const all = edit.commentsIn(document).flatMap(({ id, answers }) => [id, ...answers.map((answer) => answer.id)]);
  return all.length ? command(document, selection, pick(roll, all), roll) : still(selection);
};
const UNITS = ['letter', 'word', 'paragraph', 'text'] as const;

// Somewhere in any of the texts; now and then from one cell to another, or from any text into any other.
const anywhere: Command = (document, _, roll) => {
  const all = [...textsIn(document)].filter(({ path }) => path[0] !== 'styles'), { path, text } = pick(roll, all), at = (): number => roll(textLength(text) + 1), other = path.at(-3) === 'cells' && roll(2) === 0 ? pick(roll, all) : undefined;
  if (roll(8) === 0) {
    const [a, b] = [pick(roll, all), pick(roll, all)].map(({ path, text }) => ({ path, offset: roll(textLength(text) + 1) }));
    return still({ anchor: a!, focus: b! });
  }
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
  replaceAll: (document, selection, roll) => edit.replaceAll(document, selection, { text: pick(roll, ['e', '[a-c]', '\\n']), regex: true }, { text: pick(roll, ['', 'E', '$&$&']) }),
  style: (document, selection, roll) => edit.applyStyle(document, selection, pick(roll, ['Heading1', 'Heading2', 'Quote', 'Strong', 'Normal'])),
  newStyle: (document, selection) => edit.createStyle(document, selection, 'Mine'),
  removeStyle: (document, selection) => (Object.hasOwn(document.styles, 'Mine') ? edit.removeStyle(document, selection, 'Mine') : still(selection)),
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
  noHeader: (document, selection, roll) => edit.removeHeader(document, selection, { section: roll(edit.sectionsOf(document).length), kind: 'headers', variant: 'default' }),
  picture: (document, selection) => edit.insertPicture(document, selection, png),
  textBox: (document, selection) => edit.insertTextBox(document, selection, { width: 50, height: 50 }, 'box'),
  link: (document, selection, roll) => edit.setLink(document, selection, roll(3) ? { url: 'http://b' } : null),
  bookmark: (document, selection, roll) => edit.addBookmark(document, selection, pick(roll, ['one', 'two'])),
  noBookmark: (document, selection) => (edit.findBookmark(document, 'one') ? edit.removeBookmark(document, selection, 'one') : still(selection)),
  note: (document, selection, roll) => edit.insertNote(document, selection, pick(roll, ['footnote', 'endnote'])),
  notes: (document, selection, roll) => edit.convertNotes(document, selection, pick(roll, ['footnote', 'endnote'])),
  comment: (document, selection) => edit.addComment(document, selection, { ...who, text: 'said' }),
  answer: onComment((document, selection, id) => edit.replyToComment(document, selection, id, { ...who, text: 'so' })),
  resolve: onComment((document, selection, id, roll) => edit.resolveComment(document, selection, id, roll(2) === 0)),
  noComment: onComment(edit.removeComment),
  noComments: (document, selection, roll) => (roll(5) ? still(selection) : edit.removeAllComments(document, selection)),
  field: (document, selection, roll) => edit.insertField(document, selection, pick(roll, ['PAGE', 'NUMWORDS', '= 1 + 2']), { result: pick(roll, ['', '1']) }),
  refresh: (document, selection) => edit.refreshFields(document, selection, {}, 'document'),
  unlink: (document, selection, roll) => edit.unlinkFields(document, selection, pick(roll, ['document', 'selection'])),
  entry: (document, selection, roll) => edit.markIndexEntry(document, selection, { everywhere: roll(2) === 0 }),
  index: (document, selection) => edit.insertIndex(document, selection, 2, { paginate: () => ({ pages: 1, pageOf: () => undefined }) }),
  cover: (document, selection, roll) => edit.setCoverPage(document, selection, roll(3) ? edit.coverPage(document) : null),
  formula: (document, selection) => edit.insertFormula(document, selection),
  caption: (document, selection) => edit.insertCaption(document, selection, 'Figure', 'x'),
  control: (document, selection, roll) => edit.insertControl(document, selection, { kind: pick(roll, ['text', 'richText', 'checkbox', 'date']) }),
  noControl: (document, selection, roll) => { const at = edit.controlsAt(document, selection).at(-1); return at ? edit.removeControl(document, selection, at.path, roll(2) === 0) : still(selection); },
  equation: (document, selection) => edit.insertEquation(document, selection, '<m:r/>'),
  dropCap: (document, selection, roll) => edit.setDropCap(document, selection, roll(3) ? { lines: 3 } : null),
  watermark: (document, selection, roll) => edit.setWatermark(document, selection, roll(3) ? { text: 'W' } : null),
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

// ---- whether all is well ----

export const problems = (document: WordDocument): string[] => validate(document).map(({ message, path }) => `${message} at ${path.join('/')}`);
export const isThere = (document: WordDocument, { anchor, focus }: TextSelection): boolean => [anchor, focus].every(({ path, offset }) => {
  const text = get(document, path);
  return isRichText(text) && offset >= 0 && offset <= textLength(text);
});
export const told = ({ anchor, focus }: TextSelection): string => `${anchor.path.join('/')}:${anchor.offset} to ${focus.path.join('/')}:${focus.offset}`;

// What is wrong with a command at a selection: done, undone, recorded as a change, and that accepted and rejected.
export function wrongWith(name: string, document: WordDocument, selection: TextSelection, roll: Dice): string[] {
  const wrong: string[] = [], check = (what: string, value: WordDocument, at?: TextSelection): WordDocument => {
    wrong.push(...problems(value).map((problem) => `${what}: ${problem} in ${JSON.stringify(shown(value))}`), ...(at && !isThere(value, at) ? [`${what}: nothing at ${told(at)}`] : []));
    return value;
  };
  try {
    const command = entryOf(COMMANDS, name)!(document, selection, roll), recorded = tracked(document, selection, command, { author: 'A', date: '2024-01-01T00:00:00Z' }), editor = new Editor<WordDocument, TextSelection>(document, { fits });
    const meant = check('done', applyAll(document, command.ops), command.selection), after = check('recorded', applyAll(document, recorded.ops), recorded.selection);
    editor.apply(command.ops);
    if (!equal(editor.document, meant)) wrong.push('an editor makes something else of it');
    editor.undo();
    // Files stay, for others may use them by now.
    if (!equal({ ...editor.document, media: document.media }, document)) wrong.push('undone, it is not what it was');
    if (recorded === command) return wrong;
    const [accepted, rejected] = [edit.acceptRevisions, edit.rejectRevisions].map((settle) => check(settle.name, applyAll(after, settle(after, recorded.selection).ops))) as [WordDocument, WordDocument];
    wrong.push(...misrecorded(name, selection, { before: document, meant, accepted, rejected }));
  } catch (error) { wrong.push(String((error as Error).stack).split('\n').slice(0, 6).join(' ')); }
  return wrong;
}

// ---- what a document says, and what it looks like ----

// How one document differs from another, by an example, or not at all. Loosely: empty paragraphs do not count.
export function difference(one: WordDocument, other: WordDocument, by: 'looks' | 'words' | 'words, loosely' = 'looks'): string | undefined {
  const [is, was] = [one, other].map((document) => {
    const lines = linesOf(document, by === 'looks' ? looksIn : wordsIn);
    return (by === 'words, loosely' ? lines.map((line) => line.filter((one) => one !== '¶')) : lines).map((line) => line.join('\n'));
  }) as [string[], string[]];
  const at = Array.from({ length: Math.max(is.length, was.length) }).findIndex((_, i) => is[i] !== was[i]);
  if (at < 0) return undefined;
  const [a = '(no such text)', b = '(no such text)'] = [is[at], was[at]];
  let from = 0;
  while (from < a.length && a[from] === b[from]) from++;
  const part = (line: string): string => JSON.stringify(line.slice(Math.max(0, from - 40), from + 60));
  return `text ${at}: ${part(a)} for ${part(b)}`;
}

// Each text by itself, a line to a paragraph and object, without what no program records as a change: comments, permissions and bookmarks,
// which may be left with nothing in them when their text goes. What is made gets another id each time.
const PLACES = new Set(['bookmarkStart', 'bookmarkEnd', 'commentStart', 'commentEnd', 'permissionStart', 'permissionEnd']);
function linesOf(document: WordDocument, describe: (block: Block) => string): string[][] {
  const lists: string[] = [], number = (_: string, id: string): string => {
    if (!lists.includes(id)) lists.push(id);
    return `"list":{"id":"${lists.indexOf(id)}"`;
  };
  return [...textsIn(document)].filter(({ path }) => path[0] !== 'styles' && path[0] !== 'comments').map(({ text }) =>
    text.blocks.filter(({ type }) => !PLACES.has(type)).map((block) => describe(block).replace(/"Mine\w+"/g, '"Mine"').replace(/"header\w{5,7}"/g, '"a header"').replace(/"list":\{"id":"([^"]*)"/g, number)));
}

const inlinesOf = ({ content }: Paragraph): Inline[] => content.filter(({ embed }) => !embed || !PLACES.has(embed.type));
const signOf = ({ type, instruction }: { readonly type: string; readonly instruction?: unknown }): string => `<${type}${typeof instruction === 'string' ? ` ${instruction}` : ''}>`;
const wordsIn = (block: Block): string => (isParagraph(block) ? `${inlinesOf(block).map(({ text, embed }) => text ?? signOf(embed!)).join('')}¶`
  : block.type === 'table' ? `[${(block as Table).rows.map(({ cells }) => cells.length).join('/')}]` : signOf(block));

// Properties say the same in any order.
const inOrder = (value: unknown): string => JSON.stringify(value, (_, one: unknown) => (typeof one === 'object' && one !== null && !Array.isArray(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one));

function looksIn(block: Block): string {
  if (!isParagraph(block)) return block.type === 'table' ? inOrder({ ...block, rows: (block as Table).rows.map(({ props, cells }) => [props, cells.map(({ props }) => props)]) }) : signOf(block);
  let line = '';
  const inlines = inlinesOf(block);
  for (const [i, { text, embed, props }] of inlines.entries()) line += (text ?? signOf(embed!)) + (text !== undefined && inlines[i + 1]?.text !== undefined && equal(inlines[i + 1]!.props, props) ? '' : listed(props));
  return `${line}¶${listed(block.mark ?? {})}${listed(block.props)}`;
}
const listed = (props: object): string => (Object.keys(props).length ? inOrder(props) : '');

// ---- what tracked changes come to ----

// What is not as it should be once they are accepted, where it has to be `meant`, or rejected, where it is `was`. `before` is
// what the command was done to, at a selection.
export function misrecorded(name: string, { anchor, focus }: TextSelection, { before, was = before, meant, accepted, rejected }:
  Readonly<Record<'before' | 'meant' | 'accepted' | 'rejected', WordDocument>> & { readonly was?: WordDocument }): readonly string[] {
  const text = get(before, focus.path) as RichText, last = text.blocks.at(-1), isWithinOne = samePath(anchor.path, focus.path) && locate(text, anchor.offset).index === locate(text, focus.offset).index;
  // Where several paragraphs go and new ones come, theirs may be the look of another. A break may have got a paragraph of its own.
  // Text without a mark at its end keeps the one it has got.
  const kept = difference(accepted, meant, isWithinOne && !['replace', 'replaceAll', 'section', 'inColumns', 'index'].includes(name) ? 'looks' : 'words, loosely'), 
    back = Object.hasOwn(APART, name) ? undefined : difference(rejected, was, isParagraph(last) && last.open ? 'words, loosely' : 'looks');
  return [...(kept ? [`accepted, ${kept}`] : []), ...(back ? [`rejected, ${back}`] : [])];
}

// Commands of which rejecting does not take back everything, for neither do files have a word for it nor does Word record it.
export const APART: Readonly<Record<string, string>> = {
  header: 'headers that are made or removed', noHeader: 'the same', watermark: 'the same, for it is in the header', cover: 'a cover page is in a control',
  control: 'the edges of controls', noControl: 'the same', unlink: 'fields that become text', distribute: 'widths of columns', width: 'the same', refresh: 'what fields say, which they would say again',
  notes: 'whether notes are at the foot or at the end', noSection: 'that a section ends with a paragraph that stays',
};
