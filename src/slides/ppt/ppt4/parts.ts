// The parts of a presentation of PowerPoint 4 or 3, which are in one stream with a table of where each begins. That of
// PowerPoint 3 is the file itself. Microsoft never described these versions; what is known here comes from looking at files, of Windows and of the Macintosh. Those of the
// Macintosh have the high byte first, and what is packed in bits begins at the other end.
import { DocumentError } from '../../../core/document/document.ts';

export const STREAM = 'PP40';

// Whether a file is such a stream itself, in either order of the bytes.
export const isStream = (data: Uint8Array): boolean => [true, false].some((isMac) => new Part(data, isMac).u32(0) === SIGN);

export interface Rect { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

// Numbers are 0 where a part is shorter than it should be.
export class Part {
  readonly data: Uint8Array;
  readonly isMac: boolean;
  readonly #view: DataView;

  constructor(data: Uint8Array, isMac: boolean) {
    this.data = data;
    this.isMac = isMac;
    this.#view = new DataView(data.buffer, data.byteOffset, data.length);
  }

  get length(): number { return this.data.length; }

  u8(at: number): number { return this.data[at] ?? 0; }
  u16(at: number): number { return this.#has(at, 2) ? this.#view.getUint16(at, !this.isMac) : 0; }
  i16(at: number): number { return this.#has(at, 2) ? this.#view.getInt16(at, !this.isMac) : 0; }
  u32(at: number): number { return this.#has(at, 4) ? this.#view.getUint32(at, !this.isMac) : 0; }

  // Some of the bits of a number of so many bytes, `first` counted from where they begin.
  bits(at: number, size: 1 | 2 | 4, first: number, count: number): number {
    const value = size === 1 ? this.u8(at) : size === 2 ? this.u16(at) : this.u32(at);
    return (value >>> (this.isMac ? size * 8 - first - count : first)) & ((1 << count) - 1);
  }

  // Across and down; the Macintosh says it the other way round.
  point(at: number): readonly [x: number, y: number] { return this.isMac ? [this.i16(at + 2), this.i16(at)] : [this.i16(at), this.i16(at + 2)]; }

  // Not in order: a line goes from one corner to the other.
  rect(at: number): Rect {
    const [left, top] = this.point(at), [right, bottom] = this.point(at + 4);
    return { left, top, right, bottom };
  }

  from(at: number, length = this.length - at): Part { return new Part(this.data.subarray(at, at + Math.max(0, length)), this.isMac); }

  #has(at: number, length: number): boolean { return at >= 0 && at + length <= this.data.length; }
}

const SIGN = 0x0baddeed, VERSION_AT = 4, OLDEST = 3, TABLE_AT = 8, COUNT_AT = 12, DOCUMENT_AT = 22, ENTRY = 8, LENGTH = 0xffffff;

export class Parts {
  readonly document: Part;
  readonly version: number;
  isCut = false;                           // whether something lies beyond the end of the file
  readonly #all: Part;
  readonly #taken = new Set<number>();

  constructor(stream: Uint8Array) {
    const isMac = new Part(stream, true).u32(0) === SIGN;
    if (!isMac && new Part(stream, false).u32(0) !== SIGN) throw new DocumentError('damaged', 'There is no presentation in the file');
    this.#all = new Part(stream, isMac);
    this.version = this.#all.u32(VERSION_AT);
    if (this.version < OLDEST) throw new DocumentError('unsupported', 'The file is a presentation of PowerPoint 2 or older');
    this.document = this.part(this.#all.u16(DOCUMENT_AT));
    if (!this.document.length) throw new DocumentError('damaged', 'Nothing of the presentation can be read');
  }

  // Empty if there is none of this number.
  part(number: number): Part {
    const at = this.#all.u32(TABLE_AT) + number * ENTRY, from = this.#all.u32(at + 4), length = number < this.#all.u16(COUNT_AT) ? this.#all.u32(at) & LENGTH : 0;
    this.isCut ||= length > 0 && from + length > this.#all.length;
    return this.#all.from(from, length);
  }

  // One that belongs to a single place. In a damaged file many may want the same, which could go on for hours.
  take(number: number): Part {
    if (this.#taken.has(number)) return this.#all.from(0, 0);
    this.#taken.add(number);
    return this.part(number);
  }

  // The members of a list, each behind the number of its uses.
  list(number: number): readonly Part[] {
    const list = this.part(number), size = list.u16(ITEM_SIZE_AT), count = size ? Math.min(list.u16(ITEMS_AT), Math.floor((list.length - LIST_HEAD) / (size + 2))) : 0;
    return Array.from({ length: count }, (_, i) => list.from(LIST_HEAD + i * (size + 2) + 2, size));
  }
}
const ITEMS_AT = 6, ITEM_SIZE_AT = 12, LIST_HEAD = 18;
