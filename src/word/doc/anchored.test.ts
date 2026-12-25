import { expect, it } from 'vitest';
import type { BookmarkEnd } from '../model.ts';
import { marksOf, readBookmarks, readFields, readNotes, storyStarts } from './anchored.ts';
import { Bytes } from './bytes.ts';
import type { Fib, Part } from './fib.ts';

const start = (id: string): never => ({ type: 'bookmarkStart', id }) as never, end = (id: string): never => ({ type: 'bookmarkEnd', id }) as never;

it('reads the bookmarks of Word 6, whose entries are as long as those of Word 97', () => {
  const parts: Partial<Record<Part, Uint8Array>> = {
    bookmarkNames: new Bytes().u16(5).u8(2).bytes([0x61, 0x62]).take(), bookmarkStarts: new Bytes().u32(3, 20).u16(0, 0).take(), bookmarkEnds: new Bytes().u32(7, 20).take(),
  };
  expect(readBookmarks((name) => parts[name], { next: 0 }, 1252).ranges).toMatchObject([{ start: 3, end: 7, open: { name: 'ab' } }]);
});
it('puts what ends at a position before what begins there, and longer ranges around shorter ones', () => {
  const range = (id: string, from: number, to: number): { start: number; end: number; open: never; close: never } => ({ start: from, end: to, open: start(id), close: end(id) });
  const { at } = marksOf([range('short', 5, 6), range('long', 5, 9), range('before', 1, 5), range('point', 5, 5)]);
  expect(at.get(5)!.map((mark) => `${mark.type.replace('bookmark', '')} ${(mark as BookmarkEnd).id}`)).toEqual(['End before', 'Start point', 'End point', 'Start long', 'Start short']);
});
it('leaves out what would have no end: notes in notes, and fields in very many others', () => {
  const lengths = { main: 9000, footnotes: 100, headers: 0, macros: 0, comments: 0, endnotes: 0, textBoxes: 0, headerTextBoxes: 0 }, starts = storyStarts({ lengths } as Fib);
  const parts: Partial<Record<Part, Uint8Array>> = { footnoteMarks: new Bytes().u32(5, 9010, 9100).u16(1, 1).take(), footnotes: new Bytes().u32(0, 50, 100).take() };
  expect([...readNotes((name) => parts[name], starts, lengths).keys()]).toEqual([5]);
  const { fields, fieldFlags } = readFields('\x13'.repeat(4000) + '\x15'.repeat(4000), starts, { lengths } as Fib, () => undefined);
  expect(fields.size).toBe(40);
  expect(fields.get(0)).toEqual({ end: 7999 });
  expect(fieldFlags.has(4000)).toBe(false);
});
