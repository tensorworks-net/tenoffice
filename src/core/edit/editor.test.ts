import { expect, test, vi } from 'vitest';
import type { Op, TextPosition } from '../document/op.ts';
import { plainText, richText } from '../text/text.ts';
import { Editor } from './editor.ts';
import { outcome, spelled } from './testing.ts';

const start = { body: richText('hello'), slides: [{ name: 'a' }, { name: 'b' }] };
type Doc = typeof start;
interface Selection { readonly anchor: TextPosition; readonly focus: TextPosition }

const at = (offset: number): TextPosition => ({ path: ['body'], offset });
const caret = (offset: number): Selection => ({ anchor: at(offset), focus: at(offset) });
const type = (offset: number, text: string): Op => ({ path: ['body'], delta: [{ retain: offset }, { insert: text }] });
const open = (client = 1) => new Editor<Doc, Selection>(start, { client });
const text = (editor: Editor<Doc, Selection>) => plainText(editor.document.body);

test('undo and redo of an edit made without a selection keep the current caret with its text', () => {
  const writer = open();
  writer.apply(type(1, 'xyz'));
  const ui = open();
  ui.merge(writer.changes({}));
  expect(ui.resume(JSON.parse(JSON.stringify(writer.session)))).toBe(true);
  ui.selection = caret(7);
  ui.undo();
  expect(ui.selection).toEqual(caret(4));
  ui.redo();
  expect(ui.selection).toEqual(caret(7));
});

test('a word replaced while others type on both sides stays between them in either delivery order', () => {
  for (const who of [1, 4]) {
    const editor = open(who), left = open(2), right = open(3);
    editor.apply({ path: ['body'], delta: [{ delete: 5 }, { insert: 'world' }] });
    left.apply(type(0, 'hello '));
    right.apply(type(5, '!'));
    for (const edits of [[left, editor, right], [right, editor, left]]) {
      const copy = open(5);
      for (const source of edits) expect(copy.merge(source.changes({}))).toEqual([]);
      expect(text(copy)).toBe('hello world!');
      expect(outcome(start, copy.changes({}))).toEqual(spelled({ ...start, body: richText('hello world!') }));
    }
    editor.merge([...left.changes({}), ...right.changes({})]);
    expect(text(editor)).toBe('hello world!');
    editor.undo();
    expect(text(editor)).toBe('hello hello!');
    editor.redo();
    expect(text(editor)).toBe('hello world!');
  }
});

test('typing is one step, and undo brings back the selection', () => {
  const editor = open();
  editor.selection = caret(5);
  for (const [i, c] of [...' you'].entries()) editor.apply(type(5 + i, c), { join: 'typing', selection: caret(6 + i) });
  editor.apply({ path: ['body'], delta: [{ delete: 1 }, { insert: 'H' }] });
  expect(text(editor)).toBe('Hello you');
  editor.undo();
  expect(text(editor)).toBe('hello you');
  expect(editor.selection).toEqual(caret(9));
  editor.undo();
  expect(text(editor)).toBe('hello');
  expect(editor.selection).toEqual(caret(5));
  expect(editor.canUndo).toBe(false);
  editor.redo();
  editor.redo();
  expect(text(editor)).toBe('Hello you');
  expect(editor.canRedo).toBe(false);
});

test('moving the selection or waiting begins a new step', () => {
  vi.useFakeTimers();
  try {
    const editor = open();
    editor.apply(type(0, 'a'), { join: 'typing' });
    vi.advanceTimersByTime(1500);
    editor.apply(type(1, 'b'), { join: 'typing' });
    editor.selection = caret(0);
    editor.apply(type(0, 'c'), { join: 'typing' });
    editor.undo();
    expect(text(editor)).toBe('abhello');
    editor.undo();
    expect(text(editor)).toBe('ahello');
  } finally {
    vi.useRealTimers();
  }
});

test('an edit after undo forgets what could be redone', () => {
  const editor = open();
  editor.apply(type(0, 'a'));
  editor.undo();
  editor.apply(type(0, 'b'));
  expect(editor.canRedo).toBe(false);
  editor.redo();
  expect(text(editor)).toBe('bhello');
});

test('the selection stays where it is through other people’s changes', () => {
  const ann = open(1), bob = open(2);
  ann.selection = { anchor: at(1), focus: at(4) };
  bob.apply(type(0, 'Oh, '));
  ann.merge(bob.changes(ann.version));
  expect(ann.selection).toEqual({ anchor: at(5), focus: at(8) });
  expect(bob.restore(ann.keep(ann.selection!))).toEqual(ann.selection);
});

test('a selection of things follows them, and is gone when they are', () => {
  const ann = new Editor<Doc, { shapes: { path: (string | number)[] }[] }>(start, { client: 1 }), bob = open(2);
  ann.selection = { shapes: [{ path: ['slides', 1] }] };
  bob.apply({ path: ['slides'], at: 0, remove: 0, insert: [{ name: 'new' }] });
  ann.merge(bob.changes());
  expect(ann.selection).toEqual({ shapes: [{ path: ['slides', 2] }] });
  bob.apply({ path: ['slides'], at: 2, remove: 1, insert: [] });
  ann.merge(bob.changes(ann.version));
  expect(ann.selection).toBeUndefined();
});

test('listeners hear what happened; subscribers get the document at once and after each change', () => {
  const ann = open(1), bob = open(2);
  const origins: string[] = [], seen: Doc[] = [];
  ann.on(({ origin }) => origins.push(origin));
  const stop = ann.subscribe((document) => seen.push(document));
  ann.apply(type(0, 'x'));
  ann.undo();
  ann.redo();
  bob.apply(type(0, 'y'));
  ann.merge(bob.changes());
  ann.merge(bob.changes());
  stop();
  ann.apply(type(0, 'z'));
  expect(origins).toEqual(['edit', 'undo', 'redo', 'remote', 'edit']);
  expect(seen).toHaveLength(5);
  expect(seen[0]).toBe(start);
});

test('someone who comes later catches up from the changes', () => {
  const ann = open(1);
  ann.apply(type(0, 'x'));
  ann.apply({ path: ['slides'], at: 0, remove: 1, insert: [] });
  ann.undo();
  expect(new Editor(start, { changes: ann.changes() }).document).toEqual(ann.document);
});

test('an edit without operations still moves the selection', () => {
  const editor = open();
  editor.selection = caret(5);
  editor.apply([], { selection: caret(2) });
  expect(editor.selection).toEqual(caret(2));
  expect(editor.canUndo).toBe(false);
});

test('what a command did is told also if it gives a selection in what is not there', () => {
  const editor = open(), gone: Selection = { anchor: { path: ['slides', 5, 'text'], offset: 0 }, focus: at(0) }, told: unknown[] = [];
  editor.on(({ document }) => told.push(document));
  editor.apply(type(0, 'x'), { selection: gone });
  expect(told).toEqual([editor.document]);
  editor.apply(type(0, 'y'));
  editor.undo();
  expect([editor.selection, text(editor)]).toEqual([undefined, 'xhello']);
});

test('undoing the insertion of a picture leaves its file, which others may have come to use', () => {
  const book = { media: {} as Record<string, unknown>, slides: [] as unknown[] };
  const ann = new Editor(book, { client: 1 }), bob = new Editor(book, { client: 2 });
  ann.apply([{ path: ['media', 'x.png'], set: { data: 'x' } }, { path: ['slides'], at: 0, remove: 0, insert: ['x.png'] }]);
  bob.merge(ann.changes());
  bob.apply({ path: ['slides'], at: 1, remove: 0, insert: ['x.png'] });
  ann.undo();
  ann.merge(bob.changes());
  expect(ann.document).toEqual({ media: { 'x.png': { data: 'x' } }, slides: ['x.png'] });
  expect(ann.canUndo).toBe(false);
});

test('a session can arrive after the editor opens, only with its changes and on its own client', () => {
  const ann = open(1), bob = open(2);
  ann.apply(type(5, '!'));
  bob.merge(ann.changes());
  bob.apply(type(0, 'Oh, '));
  const reader = open(1);
  expect(reader.resume(ann.session)).toBe(false);
  reader.merge(bob.changes());
  expect(reader.resume(bob.session)).toBe(false);
  expect(reader.resume(ann.session)).toBe(true);
  expect(reader.resume(ann.session)).toBe(false);
  reader.undo();
  expect(text(reader)).toBe('Oh, hello');
  reader.redo();
  expect(text(reader)).toBe('Oh, hello!');
});

test('whoever comes back can go on undoing and redoing what they did before', () => {
  const ann = open(1), bob = open(2);
  ann.selection = caret(5);
  ann.apply(type(5, ' you'), { selection: caret(9) });
  ann.apply(type(9, '!'), { selection: caret(10) });
  ann.undo();
  bob.merge(ann.changes());
  const session = JSON.parse(JSON.stringify(ann.session)) as typeof ann.session;
  bob.apply(type(0, 'Oh, '));

  const again = new Editor<Doc, Selection>(start, { changes: bob.changes(), session });
  expect([again.version, again.canUndo, again.canRedo]).toEqual([bob.version, true, true]);
  again.redo();
  expect([text(again), again.selection]).toEqual(['Oh, hello you!', caret(14)]);
  again.undo();
  again.undo();
  expect([text(again), again.selection, again.canUndo]).toEqual(['Oh, hello', caret(9), false]);
  bob.merge(again.changes(bob.version));
  expect(bob.document).toEqual(again.document);
});

test('nobody makes a change a second time under the same number', () => {
  const ann = open(1);
  ann.apply(type(0, 'a'));
  const { session } = ann, saved = ann.changes();
  ann.apply(type(0, 'b'));
  // Something was done after the session was kept, or some of it was never sent.
  for (const changes of [ann.changes(), []]) {
    const again = new Editor<Doc, Selection>(start, { changes, session });
    again.apply(type(0, 'c'));
    expect(again.changes().at(-1)!.client).not.toBe(1);
  }
  // Under another number one can only undo that if this is allowed, as for numbers of the same person.
  const samePerson = (who: number, whose: number) => who % 100 === whose % 100;
  const [stranger, self] = [102, 101].map((client) => new Editor<Doc, Selection>(start, { client, changes: saved, session, mayUndo: samePerson }));
  expect([stranger!.canUndo, self!.canUndo]).toEqual([false, true]);
  self!.undo();
  expect(self!.document).toEqual(start);
  // The number of steps that a document from another epoch has is none.
  expect(new Editor(start, { epoch: 5, session }).canUndo).toBe(false);
});

test('undo passes over what someone else has already undone', () => {
  const rules = { mayUndo: (who: number) => who === 9 }, ann = new Editor<Doc>(start, { client: 1, ...rules });
  ann.apply(type(0, 'a'));
  ann.apply(type(1, 'b'));
  const judge = new Editor<Doc>(start, { client: 9, changes: ann.changes(), ...rules });
  judge.revert([[1, 2, 1]]);
  ann.merge(judge.changes(ann.version));
  ann.undo();
  expect(ann.document).toEqual(start);
  ann.redo();
  expect([plainText(ann.document.body), ann.canRedo]).toEqual(['ahello', false]);
});
