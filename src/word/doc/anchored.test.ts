import { expect, it } from 'vitest';
import type { BookmarkEnd } from '../model.ts';
import { marksOf, readBookmarks } from './anchored.ts';
import { Bytes } from './bytes.ts';
import type { Part } from './fib.ts';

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
