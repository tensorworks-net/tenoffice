import { expect, test, vi } from 'vitest';
import { get, type Path } from '../../core/document/op.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { rangeOf, select, type TextEdit } from '../../core/text/edit/index.ts';
import { paragraph, plainText, richText, run } from '../../core/text/text.ts';
import { deleteSelection, editDocument, insertEmbed, typeText } from '../edit/index.ts';
import { deleteTable, mergeCells } from '../edit/tables/index.ts';
import { table } from '../edit/testing.ts';
import { wordDocument } from '../layout/testing.ts';
import type { InlineDrawing, WordDocument } from '../model.ts';
import { keepsPlace, onText, textAt, type WordSelection } from './selection.ts';
import { box, drawn, FIRST, floats, holding, letter, SECOND, sit } from './testing.ts';

const ARROW = { does: 'move', to: 'right', extend: false } as const;

test('a number and Tab make a list, as with a space', async () => {
  const { editor, type, press, said } = await sit(wordDocument([paragraph('')]), select(['body'], 0));
  type('1.');
  press({ does: 'tab', back: false });
  expect([said(), Object.keys(editor.document.lists)]).toEqual(['', [expect.any(String)]]);
});

test('from the text to its drawings and back', async () => {
  const { editor, press } = await sit(letter(holding(box('1')), holding(box('2'), floats)), select(['body'], 3));
  press('drawings');
  expect(editor.selection).toEqual(drawn(SECOND));             // the first after the caret
  press({ does: 'tab', back: false });
  expect(editor.selection).toEqual(drawn(FIRST));
  press('escape');
  expect(editor.selection).toEqual(select(['body'], 2));
  expect(press('escape')).toBe(false);                         // for the application, to close something
});

test('a drawing beside the text is moved, sized and turned by the arrows', async () => {
  const { press, key, drawing, editor } = await sit(letter(holding(box('1'), floats)), drawn(FIRST));
  press(ARROW);
  expect((get(editor.document, ['body', 2]) as InlineDrawing).anchor).toMatchObject({ x: { relativeTo: 'column', offset: 36 } });
  press({ ...ARROW, extend: true });
  expect(drawing().frame).toMatchObject({ x: 0, y: 0, width: 26, height: 20 });
  key({ key: 'ArrowRight', altKey: true });
  expect(drawing().frame).toMatchObject({ x: 0, y: 0, rotation: 15 });
  expect(editor.selection).toEqual(drawn(FIRST));
});

test('who types while a shape is selected writes in it, and Escape selects it again', async () => {
  const { type, press, input, drawing, editor } = await sit(letter(holding(box('1'))), drawn(FIRST));
  type('Hel');
  type('lo');
  expect(plainText(drawing().text!)).toBe('Hello');
  press('escape');
  expect(editor.selection).toEqual(drawn(FIRST));
  input({ does: 'enter' });
  type('!');
  expect(plainText(drawing().text!)).toBe('Hello!');
  expect((await sit(letter(holding(box('1', { type: 'picture' }))), drawn(FIRST))).type('x')).toBe(false);
});

test('Delete takes a drawing out of the text, and one in a group out of that', async () => {
  const { press, said, editor } = await sit(letter(holding(box('1'))), drawn(FIRST));
  press({ does: 'delete', back: false });
  expect([said(), editor.selection]).toEqual(['abcd', select(['body'], 2)]);
  editor.undo();
  expect(editor.selection).toEqual(drawn(FIRST));
  const group = { type: 'group', id: '1', frame: { x: 0, y: 0, width: 40, height: 20 }, inner: { x: 0, y: 0, width: 40, height: 20 }, children: [box('2'), box('3', { frame: { x: 20, y: 0, width: 20, height: 20 } })] } as Drawing;
  const other = await sit(letter(holding(group)), drawn(FIRST));
  other.press('edit', { does: 'tab', back: false });
  expect(other.editor.selection).toEqual(drawn([...FIRST, 'children', 1]));
  other.press({ does: 'delete', back: false });
  expect(other.drawing()).toMatchObject({ frame: { width: 20 }, children: [{ id: '2' }] });
});

test('a command on text does nothing to drawings, or formats what is written in them', async () => {
  const { input, done, drawing, editor } = await sit(letter(holding(box('1', { text: richText('x') }))), drawn(FIRST));
  input({ does: 'toggle', what: 'bold' });
  expect(drawing().text!.blocks[0]).toMatchObject({ content: [{ props: { bold: true } }] });
  expect(editor.selection).toEqual(drawn(FIRST));
  expect(done(onText(() => { throw new Error('nothing to put it in'); })(editor.document, editor.selection!))).toBe(false);
});

test('a click selects a drawing, and beside it the text', async () => {
  const { drag, editor } = await sit(letter(holding(box('1', { fill: { type: 'solid', color: { rgb: 'FF0000' } } }), floats)), select(['body'], 0));
  drag([[45, 35]]);
  expect(editor.selection).toEqual(drawn(FIRST));
  drag([[16, 15]]);
  expect(editor.selection).toEqual(select(['body'], 1));
});

const RED = { fill: { type: 'solid', color: { rgb: 'FF0000' } } };
test('dragging moves what floats, by its middle, and sizes it by its corner', async () => {
  const { drag, drawing, editor } = await sit(letter(holding(box('1', RED), floats)), select(['body'], 0));
  drag([[45, 35], [50, 40], [55, 45]]);
  expect((get(editor.document, ['body', 2]) as InlineDrawing).anchor).toMatchObject({ x: { relativeTo: 'column', offset: 40 }, y: { offset: 30 } });
  drag([[70, 60], [80, 65]]);
  expect(drawing().frame).toMatchObject({ x: 0, y: 0, width: 30, height: 25 });
  editor.undo();
  editor.undo();
  expect((get(editor.document, ['body', 2]) as InlineDrawing).anchor).toEqual(floats);
});

test('what stands in the line goes to another place in the text', async () => {
  const { drag, said, editor } = await sit(letter(holding(box('1', RED))), select(['body'], 0));
  drag([[25, 20], [30, 20], [48, 25]]);
  expect(editor.selection).toEqual(drawn(['body', 4, 'drawing']));
  expect(said().replace('\ufffc', '#')).toContain('abcd');
});

test('a double click goes into the text of a shape', async () => {
  const { drag, editor } = await sit(letter(holding(box('1', { ...RED, frame: { x: 0, y: 0, width: 60, height: 40 } }))), select(['body'], 0));
  drag([[25, 20]]);
  drag([[25, 20]], { clicks: 2 });
  expect(editor.selection).toEqual(select([...FIRST, 'text'], 0));
});

test('with Ctrl a copy is moved', async () => {
  const { drag, editor } = await sit(letter(holding(box('1', RED), floats)), select(['body'], 0));
  drag([[45, 35], [50, 40], [55, 45]], { ctrlKey: true });
  expect(editor.selection).toEqual(drawn(SECOND));
  expect([2, 3].map((at) => (get(editor.document, ['body', at]) as InlineDrawing).anchor!.x.offset)).toEqual([30, 40]);
});

test('a finger drags the drawing that is selected, two make it larger, and over all else they scroll', async () => {
  const { commands, editor, drawing, done } = await sit(letter(holding(box('1', RED), floats)), drawn(FIRST)), at = (clientX: number, clientY: number) => ({ clientX, clientY }) as MouseEvent;
  const grabs = (x: number, y: number) => commands.grabs(editor.document, editor.selection!, at(x, y));
  expect([grabs(50, 40), grabs(16, 15)]).toEqual([true, false]);
  const from = [at(45, 35), at(65, 35)] as const;
  for (const [phase, to] of [['down', from], ['drag', [at(35, 35), at(75, 35)]], ['up', [at(35, 35), at(75, 35)]]] as const) done(commands.pinch(editor.document, editor.selection!, { phase, from, to }));
  expect(drawing().frame!.width).toBeCloseTo(40);
  editor.selection = select(['body'], 0);
  expect(grabs(50, 40)).toBe(false);
});

test('a knob goes from letter to letter, also right after the tap that has selected a word', async () => {
  const { drag, editor, commands, fingers, layout } = await sit(wordDocument([paragraph('one two three'), paragraph('four')]), select(['body'], 4, 7)), at = (clientX: number, clientY: number) => ({ clientX, clientY }) as MouseEvent;
  commands.grabs(editor.document, editor.selection!, at(0, 0));
  await vi.waitFor(() => { expect(fingers.marks(editor.selection!, 0, {})).not.toEqual([]); });
  const [, end] = (await import('./knobs.ts')).knobsOf(layout(), editor.selection!, 1), [x, y] = end!.at, letter = 5;
  drag([[x, y], [x + 2 * letter, y]], { clicks: 2, touch: 'drag' });
  expect(rangeOf(editor.document, textAt(editor.selection!))).toMatchObject({ from: 4, to: 9 });
});

test('undoing a table inserted without a selection leaves an editable body when its cell disappears', () => {
  const editor = editDocument<WordSelection>(wordDocument([paragraph('end')]));
  editor.apply(insertEmbed(editor.document, select(['body'], 0), table([['a']])).ops);
  editor.selection = select(['body', 0, 'rows', 0, 'cells', 0, 'content'], 1);
  const changed = keepsPlace(editor);
  editor.undo();
  changed();
  expect(editor.selection).toEqual(select(['body'], 0));
});

test('when somebody else deletes the drawing that is selected, the caret is where it was', () => {
  const start = letter(holding(box('1'))), mine = editDocument<WordSelection>(start), other = editDocument(start), changed = keepsPlace(mine);
  mine.selection = drawn(FIRST);
  changed();
  other.apply(typeText(other.document, select(['body'], 0), 'x').ops);
  other.apply(deleteSelection(other.document, select(['body'], 3, 4)).ops);
  mine.merge(other.changes(mine.version));
  expect(plainText(mine.document.body)).toBe('xabcd');
  expect(mine.selection).toBeUndefined();
  changed();
  expect(mine.selection).toEqual(select(['body'], 3));
});

test('when somebody else merges the cell that the caret is in, or deletes the table, it goes where that is seen', () => {
  const start = wordDocument([table([['a', 'b'], ['c', 'd']]), paragraph('end')]), cell = (row: number, column: number): Path => ['body', 0, 'rows', row, 'cells', column, 'content'];
  const after = (edit: (document: WordDocument) => TextEdit): WordSelection | undefined => {
    const mine = editDocument<WordSelection>(start), other = editDocument(start), changed = keepsPlace(mine);
    mine.selection = select(cell(1, 1), 1);
    changed();
    other.apply(edit(other.document).ops);
    mine.merge(other.changes(mine.version));
    changed();
    return mine.selection;
  };
  const merged = (row: number, column: number) => after((document) => mergeCells(document, { anchor: { path: cell(row, column), offset: 0 }, focus: { path: cell(1, 1), offset: 0 } }));
  expect([merged(0, 1), merged(1, 0)]).toEqual([select(cell(0, 1), 3), select(cell(1, 0), 3)]);
  expect(after((document) => deleteTable(document, select(cell(0, 0), 0)))).toEqual(select(['body'], 0));
});
