// How cells look since 1-2-3 97, whole areas at a time. The records walk through the sheets, the columns and the rows: one goes a
// level deeper, one comes back up, and one moves so many further on the level that it is on. What an area is like follows then.
import type { Reader } from '../../core/ole/biff/bytes.ts';
import type { Book } from './book.ts';
import { DEFAULT, numberOf } from './numbers.ts';

const RECORD = { deeper: 0x106, back: 0x107, columns: 0x295, name: 0x204, move: 0x800, look: 0x801 } as const;
const VERSION_98 = 0x1005, TWIPS = 20;
const MOST_LEVELS = 16, MOST_COLUMNS = 256;

interface Stretch { readonly from: number; readonly to: number }
interface Level extends Stretch { readonly inside: Level[]; readonly number?: string | undefined }

export class Areas {
  readonly #levels: Stretch[] = [];
  readonly #root: Level = { from: 0, to: 0, inside: [] };
  readonly #names: string[] = [];
  readonly #book: Book;
  #isOfColumns = false;

  constructor(book: Book) { this.#book = book; }

  read(type: number, record: Reader, version: number, textOf: (record: Reader) => string): void {
    if (type === RECORD.deeper && this.#levels.length < MOST_LEVELS) this.#levels.push({ from: 0, to: 0 });
    else if (type === RECORD.back) this.#levels.pop();
    else if (type === RECORD.move) {
      const count = record.left >= 4 ? record.u32() : record.u16(), last = this.#levels.pop();
      if (last) this.#levels.push({ from: last.to, to: last.to + count });
    } else if (type === RECORD.columns) this.#isOfColumns = !this.#isOfColumns;
    else if (type === RECORD.name && record.left >= 14) this.#names.push(textOf(record.skip(8).sub(record.u16())));
    else if (type === RECORD.look && record.left === 4) this.#addNumber(laterNumber(record));
    else if (type === RECORD.look && record.left === 12 && this.#isOfColumns) this.#addWidth(record, version >= VERSION_98);
  }

  // The areas come in order, so that they can be found by halves.
  #addNumber(number: string | undefined): void {
    const [, sheets, columns, rows] = this.#levels;
    if (!sheets || !columns || !rows) return;
    let level: Level | undefined = this.#root;
    for (const stretch of [sheets, columns]) level = level && deeper(level, stretch);
    if (level && isAfter(level, rows)) level.inside.push({ ...rows, inside: [], number });
  }

  #addWidth(record: Reader, inTwips: boolean): void {
    const [, sheets, columns] = this.#levels, flags = record.skip(2).u16(), length = inTwips ? record.u16() / TWIPS : record.skip(1).u16();
    if (!sheets || !columns) return;
    const isHidden = (flags & 2) !== 0;
    if (!isHidden && !((flags & 1) && length)) return;
    const info = isHidden ? { hidden: true } : { width: this.#book.points(length) };
    const lastSheet = Math.min(sheets.to, this.#book.count), lastColumn = Math.min(columns.to, MOST_COLUMNS);
    for (let sheet = sheets.from; sheet < lastSheet; sheet++) {
      const count = this.#book.repeat(Math.max(0, lastColumn - columns.from));
      for (let i = 0; i < count; i++) this.#book.page(sheet).column(columns.from + i, info);
    }
  }

  numberAt(sheet: number, row: number, column: number): string | undefined {
    let level: Level | undefined = this.#root;
    for (const at of [sheet, column, row]) level = level && around(level.inside, at);
    return level?.number;
  }

  // Some versions name the sheets only here, one after the other.
  done(): void {
    this.#names.slice(0, this.#book.count).forEach((name, index) => { this.#book.page(index).name ??= name; });
  }
}

// The byte that cells had before. Where it says nothing there are later formats, by number: of what these look like only the kind is known.
const LATER = 0x80, DATES = 0x63, TIMES = 0x7a;
function laterNumber(record: Reader): string | undefined {
  const byte = record.u8() & DEFAULT, which = record.skip(1).u8(), isLater = record.u8() & LATER && byte < 0x10;
  return !isLater ? numberOf(byte) : which >= TIMES ? 'h:mm:ss AM/PM' : which >= DATES ? 'mm/dd/yy' : numberOf(0x20 + byte);
}

const isAfter = ({ inside }: Level, { from, to }: Stretch): boolean => to > from && from >= (inside.at(-1)?.to ?? 0);

function deeper(level: Level, stretch: Stretch): Level | undefined {
  const last = level.inside.at(-1);
  if (last?.from === stretch.from && last.to === stretch.to) return last;
  if (!isAfter(level, stretch)) return undefined;
  const next: Level = { ...stretch, inside: [] };
  level.inside.push(next);
  return next;
}

function around(levels: readonly Level[], at: number): Level | undefined {
  let low = 0, high = levels.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (levels[middle]!.to <= at) low = middle + 1; else high = middle;
  }
  const level = levels[low];
  return level && level.from <= at ? level : undefined;
}
