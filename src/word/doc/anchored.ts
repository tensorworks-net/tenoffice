// What stands in the text at certain characters: where bookmarks, comments and permissions begin and end, the notes, the
// fields ([MS-DOC] 2.8).
import { Reader } from '../../core/image/reader.ts';
import { append } from '../../core/lists.ts';
import type { Embed } from '../../core/text/text.ts';
import type { BookmarkEnd, BookmarkStart, CommentEnd, CommentStart, Note, PermissionEnd, PermissionStart } from '../model.ts';
import { STORIES, type Fib, type Part, type Story } from './fib.ts';
import { readPlc, readStrings, type Plc } from './plc.ts';
import { matchFields, type Attached, type Field, type Marks } from './read-text.ts';

export type PartOf = (part: Part) => Uint8Array | undefined;

// The first character of each text.
export function storyStarts({ lengths }: Fib): Readonly<Record<Story, number>> {
  let at = 0;
  return Object.fromEntries(STORIES.map((story) => {
    const start = at;
    at += lengths[story];
    return [story, start];
  })) as Record<Story, number>;
}

// ---- ranges ----

export interface Range {
  readonly start: number;
  readonly end: number;
  readonly open: Embed;
  readonly close: Embed;
}

// The starts of ranges, each with the number of its end in the other list. `size`: of what is said about each start.
export function rangesOf(starts: Plc, ends: Plc, size: 2 | 4): { readonly start: number; readonly end: number; readonly bits: number }[] {
  return starts.entries.map((entry, i) => {
    const reader = new Reader(entry), index = size === 2 ? reader.u16() : reader.u32(), start = starts.positions[i]!;
    return { start, end: Math.max(start, ends.positions[index] ?? start), bits: reader.u16() };
  });
}

// Cells of a table that a range is limited to.
const columnsOf = (bits: number): { readonly columns?: readonly [number, number] } => (bits & 0x8000 ? { columns: [bits & 127, Math.max(0, ((bits >> 8) & 63) - 1)] } : {});

export const PICTURE_BULLETS = '_PictureBullets';
export interface Bookmarks {
  readonly ranges: readonly Range[];
  readonly pictureBullets?: { readonly start: number; readonly end: number }; // the pictures of lists, which are hidden in the text
}

export function readBookmarks(part: PartOf, count: { next: number }, codepage?: number): Bookmarks {
  const { texts } = readStrings(part('bookmarkNames'), codepage, codepage === undefined), ranges: Range[] = [];
  let pictureBullets: Bookmarks['pictureBullets'];
  rangesOf(readPlc(part('bookmarkStarts'), 4), readPlc(part('bookmarkEnds'), 0), 2).forEach(({ start, end, bits }, i) => {
    const name = texts[i];
    if (!name) return;
    if (name === PICTURE_BULLETS) {
      pictureBullets = { start, end };
      return;
    }
    const id = String(count.next++);
    ranges.push({ start, end, open: { type: 'bookmarkStart', id, name, ...columnsOf(bits) } as BookmarkStart, close: { type: 'bookmarkEnd', id } as BookmarkEnd });
  });
  return { ranges, ...(pictureBullets && { pictureBullets }) };
}

export const GROUPS: Readonly<Record<number, string>> = { 0xffff: 'everyone', 0xfffe: 'administrators', 0xfffd: 'contributors', 0xfffc: 'owners', 0xfffb: 'editors' };

// Strings whose count is a long one, with eight bytes each that begin with the number of a group or a user. Word puts a number of its own into
// the string; it may be empty.
function readWhom(names: Uint8Array | undefined): number[] {
  const all: number[] = [];
  if (names && names.length > 8) for (let at = 8; at + 2 < names.length; at += 8) {
    at += 2 + (names[at]! | (names[at + 1]! << 8)) * 2;
    if (at + 8 <= names.length) all.push(names[at]! | (names[at + 1]! << 8));
  }
  return all;
}

export function readPermissions(part: PartOf, count: { next: number }): Range[] {
  const users = readStrings(part('permissionUsers')).texts, whom = readWhom(part('permissionNames'));
  return rangesOf(readPlc(part('permissionStarts'), 6), readPlc(part('permissionEnds'), 0), 4).flatMap(({ start, end, bits }, i) => {
    const user = whom[i];
    if (user === undefined) return [];
    const id = String(count.next++), group = GROUPS[user], editor = users[user - 1];
    return [{ start, end, open: { type: 'permissionStart', id, ...(group ? { group } : editor && { editor }), ...columnsOf(bits) } as PermissionStart, close: { type: 'permissionEnd', id } as PermissionEnd }];
  });
}

// At one position what ends comes before what begins; of those that begin the ones that go on longest come first.
export function marksOf(ranges: readonly Range[]): Marks {
  const at = new Map<number, Embed[]>(), put = (position: number, ...marks: readonly Embed[]): void => {
    const list = at.get(position);
    if (list) append(list, marks);
    else at.set(position, [...marks]);
  };
  const full = ranges.filter(({ start, end }) => end > start), inOrder = [...full].sort((a, b) => a.start - b.start || b.end - a.end);
  for (const { end, close } of [...full].sort((a, b) => a.end - b.end || b.start - a.start)) put(end, close);
  for (const { start, end, open, close } of ranges) if (start === end) put(start, open, close);
  for (const { start, open } of inOrder) put(start, open);
  return { positions: [...at.keys()].sort((a, b) => a - b), at };
}

// ---- comments ----

export interface CommentPlace {
  readonly id: string;
  readonly start: number;                  // of its text
  readonly end: number;
  readonly initials: string;
  readonly author: string;
}

// The comments, their ranges in the text, and those that are at one point only.
export function readComments(part: PartOf, from: number, length: number, codepage?: number): { readonly comments: readonly CommentPlace[]; readonly ranges: readonly Range[]; readonly points: ReadonlyMap<number, string> } {
  const old = codepage !== undefined, marks = readPlc(part('commentMarks'), old ? 20 : 30), texts = readPlc(part('comments'), 0).positions;
  const authors = old ? [] : readNames(part('commentAuthors')), bookmarks = readStrings(part('commentBookmarks'));
  const starts = new Map<number, { readonly start: number; readonly end: number }>();
  rangesOf(readPlc(part('commentStarts'), 4), readPlc(part('commentEnds'), 0), 2).forEach((range, i) => {
    const extra = bookmarks.extras[i];
    if (extra && extra.length >= 6) starts.set(new Reader(extra).skip(2).u32(), range);
  });
  const comments: CommentPlace[] = [], ranges: Range[] = [], points = new Map<number, string>();
  marks.entries.forEach((entry, i) => {
    const start = texts[i], end = texts[i + 1];
    if (start === undefined || end === undefined || end > length) return;
    const id = String(comments.length), reader = new Reader(entry), count = old ? reader.u8() : reader.u16(), wide = old ? reader.bytes(9) : reader.bytes(18);
    const initials = old ? String.fromCharCode(...wide.subarray(0, Math.min(9, count))) : String.fromCharCode(...new Reader(wide).list(Math.min(9, count), 2, (inner) => inner.u16()));
    const author = authors[old ? -1 : reader.u16()] ?? '', range = starts.get(old ? -1 : reader.skip(4).u32());
    comments.push({ id, start: from + start, end: from + end, initials, author });
    if (range && range.end > range.start) ranges.push({ ...range, open: { type: 'commentStart', id } as CommentStart, close: { type: 'commentEnd', id } as CommentEnd });
    else points.set(marks.positions[i]!, id);
  });
  return { comments, ranges, points };
}

// Strings one after the other, each with its length.
function readNames(data: Uint8Array | undefined): string[] {
  const names: string[] = [], reader = new Reader(data ?? new Uint8Array());
  while (reader.left >= 2) names.push(String.fromCharCode(...reader.list(Math.min(reader.u16(), reader.left >> 1), 2, (inner) => inner.u16())));
  return names;
}

// ---- notes ----

export function readNotes(part: PartOf, starts: Readonly<Record<Story, number>>, lengths: Fib['lengths']): Attached['notes'] {
  const notes = new Map<number, { type: Note['type']; start: number; end: number; isNumbered: boolean }>();
  for (const [type, marks, texts, story] of [['footnote', 'footnoteMarks', 'footnotes', 'footnotes'], ['endnote', 'endnoteMarks', 'endnotes', 'endnotes']] as const) {
    const { positions, entries } = readPlc(part(marks), 2), borders = readPlc(part(texts), 0).positions;
    entries.forEach((entry, i) => {
      const start = borders[i], end = borders[i + 1];
      // Notes stand in the main text only; one in itself would have no end.
      if (start === undefined || end === undefined || end > lengths[story] || positions[i]! >= lengths.main) return;
      notes.set(positions[i]!, { type, start: starts[story] + start, end: starts[story] + end, isNumbered: (entry[0]! | entry[1]!) !== 0 });
    });
  }
  return notes;
}

// ---- fields ----

const PARTS_OF: Readonly<Partial<Record<Story, Part>>> = {
  main: 'fields', footnotes: 'footnoteFields', headers: 'headerFields', comments: 'commentFields', endnotes: 'endnoteFields', textBoxes: 'textBoxFields',
  headerTextBoxes: 'headerTextBoxFields',
};

export function readFields(text: string, starts: Readonly<Record<Story, number>>, { lengths }: Fib, part: PartOf): Pick<Attached, 'fields' | 'fieldFlags'> {
  const fields = new Map<number, Field>(), flags = new Map<number, number>();
  for (const story of STORIES) {
    const start = starts[story], own = PARTS_OF[story], { positions, entries } = readPlc(own && part(own), 2);
    matchFields(text, start, start + lengths[story], fields);
    entries.forEach((entry, i) => { if ((entry[0]! & 31) === 0x15) flags.set(start + positions[i]!, entry[1]!); });
  }
  return { fields, fieldFlags: new Map([...fields.values()].map(({ end }) => [end, flags.get(end) ?? 0])) };
}
