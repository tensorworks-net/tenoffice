import { expect, test } from 'vitest';
import type { Op } from '../document/op.ts';
import { toDelta } from '../text/delta.ts';
import { plainText, richText } from '../text/text.ts';
import type { Change } from './change.ts';
import { Editor } from './editor.ts';
import { Replica } from './replica.ts';

const START = { body: richText('one\ntwo'), list: ['a'] as readonly unknown[] };
const write = (retain: number, ...insert: readonly string[]): Op => ({ path: ['body'], delta: [{ retain }, ...insert.map((text) => ({ insert: text }))] });
const copyOf = (changes: readonly Change[]) => {
  const copy = new Replica(START, 9);
  expect(copy.merge(changes).refused).toEqual([]);
  return copy.document;
};

test('what is large becomes several changes, which come to the same and are one step to undo', () => {
  const editor = new Editor<typeof START>(START, { client: 1, shared: (document, options) => new Replica(document, { ...options, piece: 3 }) });
  editor.apply([
    write(1, 'some\n', 'words\n', 'and more\n', 'and more\n'), { path: ['list'], at: 1, remove: 0, insert: ['b', 'c', 'd', 'e', 'f'] },
    { path: ['body'], delta: [{ delete: 2 }, { retain: 4, props: { bold: true } }, { retain: 2 }, { retain: 3, props: { bold: true } }] },
  ]);
  const { document } = editor, changes = editor.changes();
  expect(plainText(document.body)).toBe('ome\nwords\nand more\nand more\nne\ntwo');
  expect(changes.length).toBeGreaterThan(6);
  expect(copyOf(changes)).toEqual(document);
  editor.undo();
  expect(editor.document).toEqual(START);
  expect([editor.canUndo, copyOf(editor.changes())]).toEqual([false, START]);
  editor.redo();
  expect([editor.document, copyOf(editor.changes())]).toEqual([document, document]);
});

test('a text of many letters is cut, but not between the halves of one', () => {
  const text = '😀'.repeat(150), me = new Replica(START, { client: 1, piece: 2 }), { changes } = me.commit([write(3, text)]);
  expect(changes.length).toBe(3);
  for (const { ops: [op] } of changes) expect(op && 'write' in op && op.write.every(({ insert }) => typeof insert === 'string' && insert.isWellFormed())).toBe(true);
  expect(copyOf(changes)).toEqual(me.document);
});

test('of what two do at the same time all of one is on top, in however many changes', () => {
  const list = Array.from({ length: 12 }, (_, i) => String(i)), start = { ...START, props: Object.fromEntries(list.map((key) => [key, 'x'])) };
  const [ann, bob] = [1, 2].map((client) => new Replica(start, { client, piece: 3 })) as [Replica<typeof start>, Replica<typeof start>];
  ann.commit([write(0, 'a')]);
  ann.commit([write(2, 'b')]);             // she has made more of them
  ann.commit(list.map((key) => ({ path: ['props', key], set: 'ann' })));
  bob.commit(list.toReversed().map((key) => ({ path: ['props', key], set: 'bob' })));
  bob.merge(ann.changes());
  ann.merge(bob.changes());
  expect(ann.document).toEqual(bob.document);
  expect(new Set(Object.values(ann.document.props)).size).toBe(1);
});

test('nothing is left of what fails in the middle', () => {
  const me = new Replica(START, { client: 1, piece: 2 });
  expect(() => me.commit([write(0, 'a\n', 'b\n', 'c\n'), { path: ['list'], at: 7, remove: 0, insert: ['x'] }])).toThrow(RangeError);
  expect([me.document, me.changes()]).toEqual([START, []]);
  me.commit([write(0, 'a')]);
  expect(toDelta(me.document.body)[0]).toEqual({ insert: 'aone' });
});
