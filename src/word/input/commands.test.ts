import { expect, test } from 'vitest';
import { get, type Path } from '../../core/document/op.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Commands, KeyPress, Press } from '../../core/text/edit/input/index.ts';
import { select } from '../../core/text/edit/index.ts';
import { embedded, paragraph, plainText, richText, run, type RichText } from '../../core/text/text.ts';
import { deleteSelection, editDocument, typeText } from '../edit/index.ts';
import { lay, wordDocument } from '../layout/testing.ts';
import type { Anchor, InlineDrawing, WordDocument } from '../model.ts';
import { Drawn, wordCommands } from './commands.ts';
import { keepsPlace, onText, type WordSelection } from './selection.ts';

const box = (id: string, more: object = {}): Drawing => ({ type: 'shape', id, frame: { x: 0, y: 0, width: 20, height: 20 }, ...more }) as Drawing;
const floats: Anchor = { x: { relativeTo: 'column', offset: 30 }, y: { relativeTo: 'paragraph', offset: 20 }, wrap: 'none' } as Anchor;
const holding = (drawing: Drawing, anchor?: Anchor) => embedded({ type: 'drawing', drawing, ...(anchor && { anchor }) } as InlineDrawing);
const letter = (...drawings: readonly ReturnType<typeof holding>[]): WordDocument => wordDocument([paragraph([run('ab'), ...drawings, run('cd')])]);
const drawn = (...paths: Path[]): WordSelection => ({ drawings: paths.map((path) => ({ path })) });
const FIRST: Path = ['body', 2, 'drawing'], SECOND: Path = ['body', 3, 'drawing'];

// Somebody at a document: each call does what a key would, and what comes of it is kept.
async function sit(document: WordDocument, selection: WordSelection) {
  const editor = editDocument<WordSelection>(document);
  editor.selection = selection;
  let layout = lay(document);
  const options = { editor, layout: () => layout, pointAt: ({ clientX, clientY }: MouseEvent) => ({ page: 0, x: clientX, y: clientY }), zoom: () => 1 }, drawn = new Drawn(options);
  const commands = wordCommands(options, drawn) as Required<Commands<WordDocument, WordSelection>>;
  const done = (edit: ReturnType<typeof commands.press>): boolean => {
    if (!edit) return false;
    if (edit.ops.length) editor.apply(edit.ops, { selection: edit.selection });
    else editor.selection = edit.selection;
    layout = layout.update(editor.document).finish();
    return true;
  };
  await drawn.load();
  return {
    editor, done, commands,
    // From one place to others, and let go of at the last.
    drag(places: readonly (readonly [x: number, y: number])[], { clicks = 1, ...keys }: { readonly clicks?: number; readonly shiftKey?: boolean; readonly ctrlKey?: boolean } = {}) {
      const eventAt = ([clientX, clientY]: readonly [number, number]) => ({ shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, clientX, clientY, ...keys }) as MouseEvent;
      const down = eventAt(places[0]!), before = editor.selection, tell = (place: readonly [number, number], phase: 'down' | 'drag' | 'up') => { done(commands.point(editor.document, editor.selection!, { event: eventAt(place), phase, clicks, down, before })); };
      tell(places[0]!, 'down');
      for (const place of places.slice(1)) tell(place, 'drag');
      tell(places.at(-1)!, 'up');
    },
    shown: () => drawn.pointer!.shown(editor.document, editor.selection!),
    press: (...presses: readonly (Press | Press['does'])[]) => presses.map((press) => done(commands.press(editor.document, editor.selection!, (typeof press === 'string' ? { does: press } : press) as Press))).at(-1),
    key: (event: Partial<KeyPress>) => done(commands.key(editor.document, editor.selection!, event as KeyPress)),
    type: (text: string) => done(commands.type(editor.document, editor.selection!, { from: 0, to: 0, text, select: [0, 0] })),
    input: (input: Parameters<typeof commands.input>[2]) => done(commands.input(editor.document, editor.selection!, input)),
    drawing: (path: Path = FIRST) => get(editor.document, path) as Drawing & { readonly text?: RichText },
    said: () => plainText(editor.document.body),
  };
}
const ARROW = { does: 'move', to: 'right', extend: false } as const;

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
