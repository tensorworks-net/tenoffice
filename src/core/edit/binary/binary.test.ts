import { describe, expect, test } from 'vitest';
import { paragraph, plainText, richText } from '../../text/text.ts';
import { decodeChanges, decodeDocument, encodeChanges, encodeDocument, readChanges } from './index.ts';
import type { Change } from '../change.ts';
import { Replica } from '../replica.ts';

const both = (changes: readonly Change[]): Change[] => decodeChanges(encodeChanges(changes));
const START = { text: richText([paragraph('Hello')]), list: ['a', 'b', 'c'], more: { x: 1 } as Record<string, unknown> };

test('every kind of change comes back as it was', () => {
  const me = new Replica(START, 7), other = new Replica(START, 4_000_000_000);
  me.commit([{ path: ['text'], delta: [{ retain: 2 }, { insert: 'é😀', props: { bold: true } }, { delete: 1 }] }]);
  me.commit([{ path: ['text'], delta: [{ retain: 3, props: { italic: true, size: null } }] }]);
  other.merge(me.changes());
  other.commit([
    { path: ['list'], at: 1, remove: 1, insert: ['x', { y: [null, true, false, -3, 0.1, 1e300, ''] }] },
    { path: ['list'], move: 0, count: 1, to: 2 },
  ]);
  other.commit([{ path: ['text'], move: 1, count: 2, to: 0 }, { path: ['text'], move: 0, count: 1, to: 3 }]);
  other.commit([{ path: ['more', 'x'], set: undefined }, { path: ['more', '__proto__'], set: 1 }]);
  me.merge(other.changes());
  me.toggle([[me.client, 1, 1]], true);
  me.toggle([[me.client, 1, 1]], false);
  const changes = me.changes();
  expect(both(changes)).toEqual(changes);
  const late = new Replica(START, 9);
  late.merge(both(changes));
  expect(late.document).toEqual(me.document);
});

test('rows and cells', () => {
  const object = '/sheets#0/grid', change: Change = { client: 5, seq: 1, after: {}, ops: [
    { object: `${object}/rows`, after: [0, 3], before: [0, 4], add: 2 },
    { object, cells: [[[5, 1], [0, 3], { content: { value: 1 } }], [[5, 2], [0, 3], { content: null, format: { bold: true } }]] },
    { object, carry: [[[0, 7, 1], [0, 0, 16_384], [5, 1, 1], [0, 0, 16_384]], [[5, 1, 1], [0, 0, 16_384], [0, 7, 1], [0, 0, 16_384]]] },
    { object: `${object}/rows`, delete: [[0, 1, 3], [5, 1, 1]] },
    { object: `${object}/rows`, format: [[0, 0], [0, 1_048_575]], props: { height: 20 } },
  ] };
  expect(both([change])).toEqual([change]);
});

test('typing takes about a byte for each letter, also when two people type at once', () => {
  const [ann, bob] = [new Replica(START, 1), new Replica(START, 2)], text = 'The quick brown fox jumps over the lazy dog';
  for (const [i, letter] of [...text].entries()) {
    ann.commit([{ path: ['text'], delta: [{ retain: i }, { insert: letter, props: { bold: true } }] }]);
    bob.commit([{ path: ['text'], delta: [{ retain: 5 + i }, { insert: letter }] }]);
  }
  ann.merge(bob.changes());
  const changes = ann.changes(), bytes = encodeChanges(changes);
  expect(decodeChanges(bytes)).toEqual(changes);
  expect(bytes.length).toBeLessThan(2 * text.length + 120);
});

test('and not many more when two hear of each other’s letters as they type', () => {
  const [ann, bob] = [new Replica(START, 4_000_000_001), new Replica(START, 4_000_000_002)], text = 'The quick brown \u{1f98a} jumps';
  for (const [i, letter] of [...text].entries()) {
    const at = [...text].slice(0, i).join('').length;
    bob.merge(ann.commit([{ path: ['text'], delta: [{ retain: at }, { insert: letter }] }]).changes);
    ann.merge(bob.commit([{ path: ['text'], delta: [{ retain: 2 * at + letter.length + 5 }, { insert: letter }] }]).changes);
  }
  const changes = ann.changes(), bytes = encodeChanges(changes);
  expect(decodeChanges(bytes)).toEqual(changes);
  expect(bytes.length / (2 * [...text].length)).toBeLessThan(9);
});

test('letters after a pause in which others wrote are not taken for the same run', () => {
  const [ann, bob] = [new Replica(START, 1), new Replica(START, 2)];
  const type = (at: number): void => void ann.commit([{ path: ['text'], delta: [{ retain: at }, { insert: 'x' }] }]);
  type(0);
  type(1);
  bob.commit([{ path: ['text'], delta: [{ insert: 'y' }] }]);
  ann.merge(bob.changes());
  type(1);
  type(4);
  ann.commit([{ path: ['text'], delta: [{ retain: 1 }, { insert: 'xx' }] }]);
  type(3);
  expect(both(ann.changes())).toEqual(ann.changes());
  expect(plainText(ann.document.text)).toHaveLength(13);
});

test('pictures are carried as they are, and half a character too', () => {
  const picture = Uint8Array.from({ length: 300 }, (_, i) => i % 256);
  const change = (set: unknown): Change =>
    ({ client: 1, seq: 1, after: { 3: 4 }, ops: [{ object: '/media', key: 'a.png', set }] });
  const bytes = encodeChanges([change(picture)]);
  expect(decodeChanges(bytes)).toEqual([change(picture)]);
  expect(bytes.length).toBeLessThan(340);
  expect(both([change('a\ud83d')])).toEqual([change('a\ud83d')]);
});

describe('damaged bytes', () => {
  const me = new Replica(START, 7);
  me.commit([
    { path: ['text'], delta: [{ insert: 'abc', props: { bold: true } }] },
    { path: ['list'], at: 1, remove: 1, insert: [{ y: 1.5 }] },
  ]);
  const bytes = encodeChanges(me.changes());

  test('that end early are refused', () => {
    for (let length = 2; length < bytes.length; length++) expect(() => decodeChanges(bytes.slice(0, length))).toThrow();
  });

  test('end in an error or in some changes, and soon', () => {
    for (let at = 0; at < bytes.length; at++) {
      for (const value of [0, 1, 127, 128, 255]) {
        const damaged = bytes.slice();
        damaged[at] = value;
        try {
          expect(decodeChanges(damaged)).toBeInstanceOf(Array);
        } catch (error) {
          expect(error).toBeInstanceOf(Error);
        }
      }
    }
  });
});

test('a small message that comes to a lot is refused', () => {
  const me = new Replica(START, 7);
  me.commit([{ path: ['list'], at: 0, remove: 0, insert: [Array.from({ length: 1000 }, () => null)] }]);
  const bytes = encodeChanges(me.changes());
  expect([...readChanges(bytes, 1100)]).toEqual(me.changes());
  expect(() => [...readChanges(bytes, 1000)]).toThrow(RangeError);
});

test('a document comes back as it was, and what is there twice is the same thing twice', () => {
  const look = { bold: true, size: 1.5 }, bytes = new Uint8Array([1, 2]);
  const document = { a: [{ text: 'x', look }, { text: 'x', look }], b: { bytes, again: bytes, ['__proto__']: null }, c: [undefined, -0, -3, NaN, null], d: undefined };
  const back = decodeDocument(encodeDocument(document)) as typeof document;
  expect(back).toEqual(document);
  expect([back.a[0]!.look === back.a[1]!.look, back.b.bytes === back.b.again, 'd' in back]).toEqual([true, true, true]);
  expect(() => decodeChanges(encodeDocument(document))).toThrow(); // where strangers send, nothing is shared
  expect(() => encodeDocument({ grid: new Map() })).toThrow('not plain data');
});

test('a document can be encoded up to the byte budget of a cache', () => {
  for (const value of [null, new Uint8Array(4096), Array.from({ length: 8192 }, (_, i) => i / 10)]) {
    const encoded = encodeDocument(value);
    expect(encodeDocument(value, encoded.length)).toEqual(encoded);
    expect(decodeDocument(encoded)).toEqual(value);
    expect(() => encodeDocument(value, encoded.length - 1)).toThrow(RangeError);
  }
});
