// The characters of a file and the formatting that is stored for them. The text is in pieces, each somewhere in the
// WordDocument stream ([MS-DOC] 2.4.1); formatting goes by where in the stream the characters are, and stands there in
// pages of 512 bytes (2.4.6.1, 2.4.6.2).
import { Reader } from '../../core/image/reader.ts';
import { decodeText } from '../../core/package/codepage.ts';
import type { Fib, Part } from './fib.ts';
import { lastBefore, readPlc } from './plc.ts';
import { readPrls, type Prl } from './sprm.ts';

export interface Streams {
  readonly main: Uint8Array;
  readonly table: Uint8Array;
  readonly data: Uint8Array;
}

// What differs before Word 97: see word6.ts and word2.ts.
export interface Dialect {
  readonly prls: (grpprl: Uint8Array) => readonly Prl[];
  readonly characterPrls: (chpx: Uint8Array) => readonly Prl[];
  readonly pageNumberSize: 2 | 4;
  readonly heightSize: number;             // of what stands with each paragraph in a page beside where its formatting is
  readonly paragraphHead: number;          // bytes before the modifications of a paragraph, of which the first are its style
  readonly sectionSize: 6 | 12;            // of what the list of sections has for each
  readonly sectionHead: 1 | 2;             // bytes of the length of the modifications of a section
  readonly rawText: boolean;               // characters of one byte are to be decoded by their font
}
export const WORD_97: Dialect = { prls: readPrls, characterPrls: readPrls, pageNumberSize: 4, heightSize: 12, paragraphHead: 2, sectionSize: 12, sectionHead: 2, rawText: false };

interface Piece {
  readonly start: number;                  // the first character
  readonly end: number;
  readonly offset: number;                 // in the stream
  readonly size: 1 | 2;                    // bytes to a character
  readonly prls: readonly Prl[];
}

// Formatting of the bytes from `from` to `to`.
interface Stretch {
  readonly from: number;
  readonly to: number;
  readonly style: number;
  readonly data: Uint8Array;
  prls?: readonly Prl[];
}

export interface Run {
  readonly start: number;
  readonly end: number;
  readonly prls: readonly Prl[];           // the same object for the same formatting
}

const PAGE = 512, NO_PRLS: readonly Prl[] = [], NO_DATA = new Uint8Array();
const KIND_PARAGRAPH = 1, KIND_CHARACTER = 2, KIND_TABLE = 5;
const kindOf = (code: number): number => (code >> 10) & 7;
// Each byte as the character of the same number: the decoder for Latin-1 has other characters from 0x80 to 0x9f.
function asBytes(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x2000) text += String.fromCharCode(...bytes.subarray(at, at + 0x2000));
  return text;
}
const HUGE = 0x6646, TABLE_PROPS = 0x646b;

export class Characters {
  readonly text: string;                   // of all texts. In raw text a character stands for a byte
  readonly #streams: Streams;
  readonly #dialect: Dialect;
  readonly #pieces: readonly Piece[];
  readonly #characters: readonly Stretch[];
  readonly #paragraphs: readonly Stretch[];
  readonly #combined = new Map<readonly Prl[], Map<readonly Prl[], readonly Prl[]>>();

  constructor(streams: Streams, fib: Fib, dialect: Dialect, warn: (message: string) => void) {
    this.#streams = streams;
    this.#dialect = dialect;
    this.#pieces = this.#readPieces(fib, warn);
    const { main } = streams, decoded = this.#pieces.map(({ start, end, offset, size }) => {
      const bytes = main.subarray(offset, offset + (end - start) * size);
      return size === 2 ? decodeText(bytes, 1200) : dialect.rawText ? asBytes(bytes) : decodeText(bytes, 1252);
    });
    // XML cannot represent these noncharacters. Keep a place for each so formatting and anchors still line up.
    const text = decoded.join('');
    this.text = text.replace(/[\ufffe\uffff]/g, '\ufffd');
    if (this.text !== text) warn('Replaced noncharacters in the document text with U+FFFD');
    this.#characters = this.#readPages(fib, 'characters');
    this.#paragraphs = this.#readPages(fib, 'paragraphs');
  }

  part(fib: Fib, name: Part): Uint8Array | undefined {
    const [offset, length] = fib.parts.get(name) ?? [0, 0];
    // The levels of lists come after the lists, which is not counted in the length.
    return length && offset < this.#streams.table.length ? this.#streams.table.subarray(offset, name === 'lists' ? undefined : offset + length) : undefined;
  }

  // Runs of the characters from `start` to `end` that have the same formatting.
  *runs(start: number, end: number): Generator<Run> {
    const pieces = this.#pieces, stretches = this.#characters;
    for (let i = Math.max(0, lastBefore(pieces.length, start, (index) => pieces[index]!.start)); i < pieces.length && pieces[i]!.start < end; i++) {
      const piece = pieces[i]!, last = Math.min(end, piece.end);
      let at = Math.max(start, piece.start);
      let next = lastBefore(stretches.length, piece.offset + (at - piece.start) * piece.size, (index) => stretches[index]!.from);
      while (at < last) {
        const fc = piece.offset + (at - piece.start) * piece.size, stretch = stretches[next];
        const isIn = stretch !== undefined && fc < stretch.to, border = isIn ? stretch.to : stretches[next + 1]?.from ?? Infinity;
        const to = Math.min(last, Math.max(at + 1, piece.start + Math.ceil((border - piece.offset) / piece.size)));
        yield { start: at, end: to, prls: this.#with(isIn ? this.#prlsOf(stretch, this.#dialect.characterPrls) : NO_PRLS, piece, KIND_CHARACTER) };
        at = to;
        next++;
      }
    }
  }

  // The style and the formatting of the paragraph that ends with a character.
  paragraph(position: number): { readonly style: number; readonly prls: readonly Prl[] } {
    const pieces = this.#pieces, piece = pieces[lastBefore(pieces.length, position, (index) => pieces[index]!.start)];
    if (!piece || position >= piece.end) return { style: 0, prls: NO_PRLS };
    const fc = piece.offset + (position - piece.start) * piece.size, stretches = this.#paragraphs;
    const stretch = stretches[lastBefore(stretches.length, fc, (index) => stretches[index]!.from)];
    if (!stretch || fc >= stretch.to) return { style: 0, prls: this.#with(NO_PRLS, piece, KIND_PARAGRAPH) };
    return { style: stretch.style, prls: this.#with(this.#prlsOf(stretch, this.#dialect.prls), piece, KIND_PARAGRAPH) };
  }

  #prlsOf(stretch: Stretch, prlsOf: (data: Uint8Array) => readonly Prl[]): readonly Prl[] {
    return (stretch.prls ??= this.#unfold(prlsOf(stretch.data), 0));
  }

  // Long lists of modifications stand in the Data stream.
  #unfold(prls: readonly Prl[], depth: number): readonly Prl[] {
    const at = prls.findIndex(({ code }) => code === HUGE || code === TABLE_PROPS);
    if (at < 0 || depth > 8) return prls;
    const { data } = this.#streams, offset = new Reader(prls[at]!.value).u32();
    if (offset + 2 > data.length) return prls.slice(0, at);
    const length = data[offset]! | (data[offset + 1]! << 8);
    return [...prls.slice(0, at), ...this.#unfold(this.#dialect.prls(data.subarray(offset + 2, offset + 2 + length)), depth + 1)];
  }

  // With what the piece says about all of its text.
  #with(prls: readonly Prl[], piece: Piece, kind: number): readonly Prl[] {
    if (!piece.prls.length) return prls;
    let known = this.#combined.get(piece.prls);
    if (!known) this.#combined.set(piece.prls, (known = new Map()));
    let result = known.get(prls);
    if (!result) {
      const more = piece.prls.filter(({ code }) => kindOf(code) === kind || (kind === KIND_PARAGRAPH && kindOf(code) === KIND_TABLE));
      known.set(prls, (result = more.length ? [...prls, ...more] : prls));
    }
    return result;
  }

  // ---- pieces ----

  #readPieces(fib: Fib, warn: (message: string) => void): Piece[] {
    const clx = this.part(fib, 'pieces'), { main } = this.#streams;
    const total = Object.values(fib.lengths).reduce((sum, length) => sum + length, 0) + 1;
    const pieces: Piece[] = [];
    if (clx && (fib.isWord97 || fib.isComplex)) {
      const { groups, table } = this.#readClx(clx, fib.isWord2);
      const { positions, entries } = readPlc(table, 8);
      let room = main.length;              // a file that repeats itself has no more characters than bytes
      entries.forEach((entry, i) => {
        const reader = new Reader(entry), bits = reader.skip(2).u32(), prm = reader.u16();
        const isSmall = fib.isWord97 ? (bits & 0x40000000) !== 0 : !fib.isWide;
        const offset = !fib.isWord97 ? bits : isSmall ? (bits & 0x3fffffff) >>> 1 : bits & 0x3fffffff, size = isSmall ? 1 : 2;
        const start = pieces.at(-1)?.end ?? 0, length = Math.min(positions[i + 1]! - positions[i]!, Math.floor((main.length - offset) / size), room);
        if (length < positions[i + 1]! - positions[i]!) warn('Some of the text is missing');
        if (length <= 0) return;
        room -= length;
        pieces.push({ start, end: start + length, offset, size, prls: prm & 1 ? groups[prm >> 1] ?? NO_PRLS : this.#small(prm) });
      });
    }
    if (pieces.length) return pieces;
    // All in one piece.
    const size = fib.isWide ? 2 : 1, offset = Math.min(fib.textStart, main.length), room = Math.floor((main.length - offset) / size);
    const length = Math.min(room, fib.isWord97 ? total : Math.max(total - 1, Math.floor((fib.textEnd - fib.textStart) / size)));
    return length > 0 ? [{ start: 0, end: length, offset, size, prls: NO_PRLS }] : [];
  }

  // Lists of modifications for the pieces, and the pieces.
  #readClx(clx: Uint8Array, short: boolean): { readonly groups: readonly (readonly Prl[])[]; readonly table: Uint8Array | undefined } {
    const reader = new Reader(clx), groups: (readonly Prl[])[] = [];
    while (reader.left > 4) {
      const kind = reader.u8();
      if (kind === 2) {
        const length = short ? reader.u16() : reader.u32();
        return { groups, table: reader.bytes(Math.min(length, reader.left)) };
      }
      if (kind !== 1) break;
      const length = reader.u16();
      if (length > reader.left) break;
      groups.push(this.#dialect.prls(reader.bytes(length)));
    }
    return { groups, table: undefined };
  }

  // A single modification, by a number of its own.
  readonly #singles = new Map<number, readonly Prl[]>();
  #small(prm: number): readonly Prl[] {
    const code = SINGLES[prm >> 1 & 127];
    if (!prm || code === undefined) return NO_PRLS;
    let prls = this.#singles.get(prm);
    if (!prls) this.#singles.set(prm, (prls = [{ code, value: Uint8Array.of(prm >> 8) }]));
    return prls;
  }

  // ---- pages ----

  #readPages(fib: Fib, part: 'characters' | 'paragraphs'): Stretch[] {
    const { main } = this.#streams, { pageNumberSize, heightSize } = this.#dialect, isParagraphs = part === 'paragraphs';
    const numbers = readPlc(this.part(fib, part), pageNumberSize).entries.map((entry) => (pageNumberSize === 4 ? new Reader(entry).u32() & 0x3fffff : new Reader(entry).u16()));
    // Word 6 may leave the list short: the other pages follow the last.
    const [first, count] = isParagraphs ? [fib.pages?.paragraphs, fib.pages?.paragraphCount] : [fib.pages?.characters, fib.pages?.characterCount];
    for (let next = (numbers.at(-1) ?? (first ?? 0) - 1) + 1; numbers.length < (count ?? 0) && next * PAGE < main.length; next++) numbers.push(next);

    const stretches: Stretch[] = [], seen = new Set<number>();
    for (const number of numbers) {
      const page = main.subarray(number * PAGE, (number + 1) * PAGE);
      if (page.length < PAGE || seen.has(number)) continue;
      seen.add(number);
      const runs = page[PAGE - 1]!, view = new DataView(page.buffer, page.byteOffset, PAGE), entry = isParagraphs ? 1 + heightSize : 1;
      if ((runs + 1) * 4 + runs * entry >= PAGE) continue;
      for (let i = 0; i < runs; i++) {
        const from = view.getUint32(i * 4, true), to = view.getUint32(i * 4 + 4, true);
        if (to <= from) continue;
        const at = page[(runs + 1) * 4 + i * entry]! * 2;
        stretches.push({ from, to, ...(isParagraphs ? this.#paragraphAt(page, at) : { style: 0, data: at ? page.subarray(at + 1, at + 1 + page[at]!) : NO_DATA }) });
      }
    }
    return stretches.sort((a, b) => a.from - b.from);
  }

  #paragraphAt(page: Uint8Array, at: number): { readonly style: number; readonly data: Uint8Array } {
    if (!at) return { style: 0, data: NO_DATA };
    const { pageNumberSize, paragraphHead } = this.#dialect;
    let from = at + 1, length = page[at]! * 2;
    if (pageNumberSize === 2) { /* the count is of words after it */ } else if (length) length--;
    else {
      length = page[from]! * 2;
      from++;
    }
    const data = page.subarray(from, Math.min(PAGE - 1, from + length));
    // In Word 2 the style is only one byte, and the next are something else.
    return data.length < 2 ? { style: 0, data: NO_DATA } : { style: data[0]! | (paragraphHead === 2 ? data[1]! << 8 : 0), data: data.subarray(paragraphHead) };
  }
}

// Prm0 (2.9.215): the modifications that a piece can have without a list.
const SINGLES: Readonly<Record<number, number>> = {
  0x00: 0x2879, 0x05: 0x2461, 0x07: 0x2405, 0x08: 0x2406, 0x09: 0x2407, 0x0c: 0x260a, 0x0d: 0x2470, 0x0e: 0x240c, 0x0f: 0x2471, 0x18: 0x2416, 0x19: 0x2417,
  0x1d: 0x261b, 0x25: 0x2423, 0x2c: 0x242a, 0x32: 0x2430, 0x33: 0x2431, 0x35: 0x2433, 0x36: 0x2434, 0x37: 0x2435, 0x38: 0x2436, 0x39: 0x2437, 0x3a: 0x2438,
  0x41: 0x0800, 0x42: 0x0801, 0x43: 0x0802, 0x47: 0x0806, 0x4b: 0x080a, 0x4d: 0x2a0c, 0x4e: 0x0858, 0x4f: 0x2859, 0x50: 0x0811, 0x51: 0x0818, 0x53: 0x2a33,
  0x55: 0x0835, 0x56: 0x0836, 0x57: 0x0837, 0x58: 0x0838, 0x59: 0x0839, 0x5a: 0x083a, 0x5b: 0x083b, 0x5c: 0x083c, 0x5e: 0x2a3e, 0x62: 0x2a42, 0x68: 0x2a48,
  0x73: 0x2a53, 0x74: 0x0854, 0x75: 0x0855, 0x76: 0x0856, 0x78: 0x2640,
};
