import { expect, test, vi } from 'vitest';
import type { Op, TextPosition } from '../document/op.ts';
import { plainText, richText } from '../text/text.ts';
import { Editor } from './editor.ts';

const start = { body: richText('hello'), slides: [{ name: 'a' }, { name: 'b' }] };
type Doc = typeof start;
interface Selection { readonly anchor: TextPosition; readonly focus: TextPosition }

const at = (offset: number): TextPosition => ({ path: ['body'], offset });
const caret = (offset: number): Selection => ({ anchor: at(offset), focus: at(offset) });
const type = (offset: number, text: string): Op => ({ path: ['body'], delta: [{ retain: offset }, { insert: text }] });
const open = (client = 1) => new Editor<Doc, Selection>(start, { client });
const text = (editor: Editor<Doc, Selection>) => plainText(editor.document.body);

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
