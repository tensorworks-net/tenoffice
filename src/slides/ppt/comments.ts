// Comments, which PowerPoint 2002 added (Comment10Container, MS-PPT 2.5.18): who, what, when and where.
import { entryOf, setEntry } from '../../core/entries.ts';
import { bytes, findRecord, records, utf16, writeContainer, writeRecord, type OleRecord } from '../../core/ole/records.ts';
import { plainText, richText } from '../../core/text/text.ts';
import type { CommentAuthor, SlideComment } from '../model.ts';
import { points, T, units } from './names.ts';
import { stringAt } from './tags.ts';

// Authors are known by their names; each gets a number the first time.
export class Authors {
  readonly list: Record<string, CommentAuthor> = {};
  readonly #ids = new Map<string, string>();

  id(name: string, initials: string): string {
    let id = this.#ids.get(name);
    if (id === undefined) {
      this.#ids.set(name, id = String(this.#ids.size));
      setEntry(this.list, id, { name, ...(initials && { initials }), color: Number(id) });
    }
    return id;
  }
}

// `added` is what PowerPoint 2002 has added to the slide.
export function readComments(added: readonly OleRecord[], authors: Authors): SlideComment[] {
  return added.filter(({ type }) => type === T.Comment).flatMap((record): SlideComment[] => {
    const parts = records(record), data = findRecord(parts, T.CommentAtom)?.data;
    if (!data || data.length < 28) return [];
    const view = new DataView(data.buffer, data.byteOffset), author = authors.id(stringAt(parts, 0) ?? '', stringAt(parts, 2) ?? ''), date = readTime(view, 4);
    return [{
      id: `${author}.${view.getInt32(0, true)}`, author, ...(date && { date }), x: points(view.getInt32(20, true)), y: points(view.getInt32(24, true)),
      text: richText((stringAt(parts, 1) ?? '').replace(/\r\n?/g, '\n')),
    }];
  });
}

// A SYSTEMTIME: year, month, day of the week, day, hour, minute, second and milliseconds.
function readTime(view: DataView, at: number): string | undefined {
  const [year, month, , day, hour, minute, second, thousandths] = Array.from({ length: 8 }, (_, i) => view.getUint16(at + i * 2, true)) as [number, number, number, number, number, number, number, number];
  if (!month || month > 12 || !day || day > 31 || hour > 23 || minute > 59 || second > 59) return undefined;
  const two = (value: number, length = 2): string => String(value).padStart(length, '0');
  return `${two(year, 4)}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}:${two(second)}.${two(thousandths, 3)}`;
}

// Answers are comments like others here.
export function writeComments(comments: readonly SlideComment[], authors: Readonly<Record<string, CommentAuthor>>): Uint8Array[] {
  const last = new Map<string, number>();
  return comments.map((comment) => {
    const { author, id, date = '', x = 0, y = 0 } = comment, { name = '', initials = '' } = entryOf(authors, author) ?? {};
    const said = Number(/\.(\d+)$/.exec(id)?.[1] ?? Number.NaN), index = Number.isFinite(said) ? said : (last.get(author) ?? 0) + 1;
    last.set(author, Math.max(index, last.get(author) ?? 0));
    const [year = 1601, month = 1, day = 1, hour = 0, minute = 0, second = 0, thousandths = 0] = date.split(/\D+/).filter(Boolean).map(Number);
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 0;
    return writeContainer(T.Comment, [
      writeRecord(T.String, utf16(name)), writeRecord(T.String, utf16(plainText(comment.text).replaceAll('\n', '\r')), { instance: 1 }), writeRecord(T.String, utf16(initials), { instance: 2 }),
      writeRecord(T.CommentAtom, bytes('i4 u2 u2 u2 u2 u2 u2 u2 u2 i4 i4', index, year, month, weekday, day, hour, minute, second, thousandths, units(x), units(y))),
    ]);
  });
}
