// Writes what is about a stretch of the text: bookmarks, comments and who may edit it. Each is a list of what they are, one
// of where they begin and one of where they end: the counterpart of anchored.ts ([MS-DOC] 2.8.10, 2.8.12).
import { entryOf } from '../../core/entries.ts';
import { crc32 } from '../../core/package/checksum.ts';
import type { BookmarkStart, Comment, PermissionStart, WordDocument } from '../model.ts';
import { GROUPS } from './anchored.ts';
import { Bytes } from './bytes.ts';
import type { Part } from './fib.ts';
import { writePlc, writeStrings } from './plc.ts';
import { writeDate } from './values.ts';
import type { Place, TextWriter } from './write-text.ts';

const MISSING: Comment = { author: '', content: { blocks: [] } };
const COLUMNS = 0x80, BOOKMARK = 0x100, LONGEST_AUTHOR = 55, NONE = 0xffffffff;

export interface Target {
  readonly writer: TextWriter;
  readonly total: number;                  // characters in the whole file
  readonly positionOf: (place: Place) => number;
  readonly put: (part: Part, content: Uint8Array) => void;
}

interface Range<T> {
  readonly from: number;
  readonly to: number;
  readonly what: T;
  readonly columns?: readonly [number, number]; // in a table, which are meant
}

// Both lists are in the order of their positions, so each start says which end is its own. `isLong`: it has two bytes more.
// What the ranges are has to follow in the order that is returned. `most`: the last position that one may have.
function putRanges<T>({ put }: Target, starts: Part, ends: Part, ranges: readonly Range<T>[], most: number, isLong = false): readonly T[] {
  const sorted = [...ranges].sort((a, b) => a.from - b.from), byEnd = [...sorted.keys()].sort((a, b) => sorted[a]!.to - sorted[b]!.to), placeOf = new Map(byEnd.map((index, place) => [index, place]));
  put(starts, writePlc([...sorted.map(({ from }) => from), most + 1], sorted.map(({ columns }, i) => {
    const entry = new Bytes().u16(placeOf.get(i)!).bytes(columns ? [columns[0] & 127, ((columns[1] + 1) & 63) | COLUMNS] : [0, 0]);
    return (isLong ? entry.u16(0) : entry).take();
  })));
  put(ends, writePlc([...byEnd.map((index) => sorted[index]!.to), most + 1]));
  return sorted.map(({ what }) => what);
}

function rangesOf<T extends BookmarkStart | PermissionStart>({ positionOf }: Target, marks: ReadonlyMap<string, { readonly what: T; readonly start: Place; readonly end?: Place }>): Range<T>[] {
  return [...marks.values()].map(({ what, start, end }) => {
    const from = positionOf(start);
    return { what, from, to: Math.max(from, positionOf(end ?? start)), ...(what.columns && { columns: what.columns }) };
  });
}

// Names have at most 40 characters. Longer ones, as other programs have them, are cut off, and told apart by a number. A link
// with an address is to a place in another file.
const LONGEST_NAME = 40, MOST_BOOKMARKS = 0x3ffb, NAMED = /^(\s*(?:(?:REF|PAGEREF|NOTEREF|GOTOBUTTON)\s+|HYPERLINK\s+(?:""\s+)?(?:\\\w\s+(?:"[^"]*"\s+)?)*?\\l\s+)"?)([^\s"]+)/i;
const shortName = (name: string): string => (name.length <= LONGEST_NAME ? name : `${name.slice(0, LONGEST_NAME - 9)}_${crc32(new TextEncoder().encode(name)).toString(16).padStart(8, '0')}`);
// The code of a field that refers to a bookmark, by the name that it has in the file.
export const withShortName = (instruction: string): string => instruction.replace(NAMED, (_, before: string, name: string) => before + shortName(name));

export function writeBookmarks(target: Target): void {
  // Each name stands for one, the first.
  const { writer, put } = target, names = new Set<string>(), found = rangesOf(target, writer.bookmarks).filter(({ what }) => {
    const name = shortName(what.name).toLowerCase(), isNew = name !== '' && !names.has(name) && names.size < MOST_BOOKMARKS;
    names.add(name);
    return isNew;
  });
  if (found.length) put('bookmarkNames', writeStrings(putRanges(target, 'bookmarkStarts', 'bookmarkEnds', found, target.total).map(({ name }) => shortName(name))));
}

export function writePermissions(target: Target): void {
  const { writer, put } = target;
  if (!writer.permissions.size) return;
  const users: string[] = [], numberOf = ({ editor = '', group = editor ? undefined : 'everyone' }: PermissionStart): number => {
    if (group !== undefined) return Number(Object.keys(GROUPS).find((number) => GROUPS[Number(number)] === group) ?? 0xffff);
    if (!users.includes(editor)) users.push(editor);
    return users.indexOf(editor) + 1;
  };
  const all = putRanges(target, 'permissionStarts', 'permissionEnds', rangesOf(target, writer.permissions), target.total, true), names = new Bytes().u16(0xffff).u32(all.length).u16(8);
  for (const permission of all) names.u16(0, numberOf(permission), 1, 0, 0); // without the 1 Word does not open the file
  put('permissionNames', names.take());
  put('permissionUsers', writeStrings(users));
}

// `starts`: where the text of each begins, in the order of `writer.comments`.
export function writeComments(target: Target, comments: WordDocument['comments'], starts: readonly number[]): void {
  const { writer, put, positionOf } = target, all = [...writer.comments].map(([id, place]) => ({ id, ...place, ...(entryOf(comments, id) ?? MISSING) }));
  if (!all.length) return;
  const names = [...new Set(all.map(({ author }) => author.slice(0, LONGEST_AUTHOR)))], owners = new Bytes(), extras = new Bytes(), order = new Map(all.map(({ id }, i) => [id, i]));
  put('commentMarks', writePlc([...all.map(({ at }) => at), writer.stories.main.length], all.map(({ initials = '', author, start }, i) => {
    const short = initials.slice(0, 9);
    return new Bytes().u16(short.length).text(short.padEnd(9, '\0')).u16(names.indexOf(author.slice(0, LONGEST_AUTHOR)), 0, 0).u32(start ? i : NONE).take();
  })));
  const { length } = writer.stories.comments;
  put('comments', writePlc([...starts, length - 1, length]));
  for (const name of names) owners.u16(name.length).text(name);
  put('commentAuthors', owners.take());
  all.forEach(({ date, parent }, i) => {
    const above = parent === undefined ? undefined : order.get(parent);
    extras.u32(writeDate(date)).u16(0).u32(above === undefined ? 0 : 1, above === undefined ? 0 : above - i, 0);
  });
  put('commentExtras', extras.take());
  const ranges = all.flatMap(({ start, end }, what) => (start && end ? [{ what, from: positionOf(start), to: Math.max(positionOf(start), positionOf(end)) }] : []));
  if (!ranges.length) return;
  const inOrder = putRanges(target, 'commentStarts', 'commentEnds', ranges, writer.stories.main.length);
  put('commentBookmarks', writeStrings(inOrder.map(() => ''), inOrder.map((number) => new Bytes().u16(BOOKMARK).u32(number, NONE).take())));
}
