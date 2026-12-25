// The records of MTEF, which the Equation Editor (versions 2 and 3 of the format) and MathType (version 5) keep their
// equations in, as their maker documents them. What is told apart here only is how the two write things; what they mean is in read.ts.
// Sizes, colors and places moved by hand are passed over.

export interface MtefChar {
  readonly type: 'char';
  readonly face: number;                   // 1 to 24: a style (tables.ts); below 0: a font of the equation
  readonly code?: number;                  // in Unicode, with some signs of MathType's own
  readonly position?: number;              // in the font
  readonly marks: readonly number[];       // over, under and beside it
}
export interface MtefLine {
  readonly type: 'line';
  readonly items: readonly MtefRecord[];
  readonly absent?: boolean;               // a part that the template does not have
}
export interface MtefTemplate {
  readonly type: 'template';
  readonly selector: number;
  readonly variation: number;
  readonly parts: readonly MtefRecord[];
}
export interface MtefPile {
  readonly type: 'pile';
  readonly align: number;                  // 1 left, 2 center, 3 right, 4 at relations, 5 at decimal points
  readonly lines: readonly MtefRecord[];
}
export interface MtefMatrix {
  readonly type: 'matrix';
  readonly align: number;                  // in the columns: 0 left, 1 center, 2 right, 3 at relations, 4 at decimal points
  readonly rows: number;
  readonly columns: number;
  readonly cells: readonly MtefRecord[];
}
export type MtefRecord = MtefChar | MtefLine | MtefTemplate | MtefPile | MtefMatrix;

export interface MtefFont {
  readonly name: string;
  readonly bold: boolean;
  readonly italic: boolean;
}
export interface Mtef {
  readonly version: number;
  readonly records: readonly MtefRecord[];
  readonly fonts: ReadonlyMap<number, MtefFont>; // by the face of a character
}

const END = 0, LINE = 1, CHAR = 2, TEMPLATE = 3, PILE = 4, MATRIX = 5, MARK = 6, RULER = 7, FONT_STYLE = 8, SIZE = 9, SUBSYMBOL = 14, COLOR = 15, COLOR_DEFINITION = 16,
  FONT = 17, PREFERENCES = 18, ENCODING = 19, FUTURE = 100;
const NUDGE = 8, HAS_RULER = 2, HAS_SPACING = 4, IS_ABSENT = 1;
const DEEPEST = 100;                       // nobody writes more in one another; damaged files may seem to

// Nothing if it is of another version. What is cut off ends where it does.
export function readMtef(data: Uint8Array): Mtef | undefined {
  const version = data[0];
  return version === 2 || version === 3 || version === 5 ? new Reader(data, version).read() : undefined;
}

class Reader {
  readonly #data: Uint8Array;
  readonly #version: number;
  readonly #isOld: boolean;
  #at = 5;                                 // after the versions of the format and of the program
  #depth = 0;
  readonly #fonts = new Map<number, MtefFont>();
  readonly #names: string[] = [];          // of fonts, which their styles count from 1

  constructor(data: Uint8Array, version: number) {
    this.#data = data;
    this.#version = version;
    this.#isOld = version < 5;
  }

  read(): Mtef {
    if (!this.#isOld) {
      this.#text();                        // the program
      this.#byte();                        // whether it stands in a line of text
    }
    const records = this.#list();          // what comes after its end is whatever was in memory
    return { version: this.#version, records, fonts: this.#fonts };
  }

  // ---- numbers ----

  #byte(): number { return this.#data[this.#at++] ?? 0; }
  #word(): number { return this.#byte() | (this.#byte() << 8); }
  // A byte, or if that is not enough 255 and two more.
  #number(): number {
    const first = this.#byte();
    return first === 255 ? this.#word() : first;
  }
  #text(): string {
    let text = '';
    for (let code = this.#byte(); code; code = this.#byte()) text += String.fromCharCode(code);
    return text;
  }
  // How far something was moved: two bytes, or two that say that two larger numbers follow.
  #skip(options: number): void {
    if (!(options & NUDGE)) return;
    const across = this.#byte(), down = this.#byte();
    if (across === 128 && down === 128) this.#at += 4;
  }

  // ---- records ----

  // Up to the end of a list, or of the data.
  #list(): MtefRecord[] {
    const records: MtefRecord[] = [];
    this.#depth++;
    while (this.#at < this.#data.length) {
      const tag = this.#byte(), kind = this.#isOld ? tag & 15 : tag;
      if (kind === END) break;
      if (this.#depth > DEEPEST) {
        this.#at = this.#data.length;
        break;
      }
      const options = this.#isOld ? tag >> 4 : kind <= MARK ? this.#byte() : 0;
      const record = this.#record(kind, options);
      if (record) records.push(record);
    }
    this.#depth--;
    return records;
  }

  #record(kind: number, options: number): MtefRecord | undefined {
    if (kind >= LINE && kind <= MARK) this.#skip(options);
    switch (kind) {
      case LINE: {
        if (options & HAS_SPACING) this.#at += 2;
        if (options & HAS_RULER) this.#ruler();
        return options & IS_ABSENT ? { type: 'line', items: [], absent: true } : { type: 'line', items: this.#list() };
      }
      case CHAR: return this.#char(options);
      case TEMPLATE: {
        const selector = this.#byte(), first = this.#byte(), isLong = !this.#isOld && first >= 128;
        const variation = isLong ? (first & 127) | (this.#byte() << 8) : first;
        this.#byte();                      // whether an integral grows, and about what a bracket is centered
        return { type: 'template', selector, variation, parts: this.#list() };
      }
      case PILE: {
        const align = this.#byte();
        this.#byte();
        if (options & HAS_RULER) this.#ruler();
        return { type: 'pile', align, lines: this.#list() };
      }
      case MATRIX: {
        this.#byte();
        const align = this.#byte() & 127;  // the highest bit: all are as wide
        this.#byte();
        const rows = this.#byte(), columns = this.#byte();
        this.#at += Math.ceil((rows + 1) / 4) + Math.ceil((columns + 1) / 4); // the lines between them
        return { type: 'matrix', align, rows, columns, cells: this.#list() };
      }
      case RULER: this.#stops(); break;
      case FONT_STYLE: this.#fontStyle(); break;
      case SIZE: this.#size(); break;
      case COLOR: this.#number(); break;
      case COLOR_DEFINITION: {
        const how = this.#byte();
        this.#at += how & 1 ? 8 : 6;
        if (how & 4) this.#text();
        break;
      }
      case FONT: this.#number(); this.#names.push(this.#text()); break;
      case PREFERENCES: this.#preferences(); break;
      case ENCODING: this.#text(); break;
      default:
        if (kind >= FUTURE) {
          const length = this.#number();
          this.#at += length;
        } else if (kind > SUBSYMBOL) this.#at = this.#data.length; // nothing after it can be trusted
    }
    return undefined;
  }

  #char(options: number): MtefChar {
    const biased = this.#isOld ? this.#byte() : this.#number(), face = biased > 255 ? biased - 32768 : biased - 128;
    if (this.#isOld) return { type: 'char', face, ...this.#oldCode(face), marks: this.#marks((options & 2) !== 0) };
    const code = options & 32 ? undefined : this.#word();
    const position = options & 4 ? this.#byte() : options & 16 ? this.#word() : undefined;
    return { type: 'char', face, ...(code !== undefined && { code }), ...(position !== undefined && { position }), marks: this.#marks((options & 1) !== 0) };
  }
  // Before version 5 there is one number: of the character, or its place in the font if that is one of symbols.
  #oldCode(face: number): Pick<MtefChar, 'code' | 'position'> {
    const value = this.#version === 2 ? this.#byte() : this.#word();
    if (value < 256 && isSymbolic(face, this.#fonts.get(face))) return { position: value };
    return { code: this.#version === 2 ? new TextDecoder('windows-1252').decode(Uint8Array.of(value)).charCodeAt(0) : value };
  }

  #marks(any: boolean): number[] {
    const marks: number[] = [];
    while (any && this.#at < this.#data.length) {
      const tag = this.#byte(), kind = this.#isOld ? tag & 15 : tag;
      if (kind !== MARK) {
        if (kind !== END) this.#at--;      // there should be an end, but the record may be of use
        break;
      }
      this.#skip(this.#isOld ? tag >> 4 : this.#byte());
      marks.push(this.#version === 3 ? this.#word() : this.#byte()); // one byte says the documentation, but files have two
    }
    return marks;
  }

  // ---- what says how it looks ----

  #ruler(): void {
    if (this.#isOld) this.#byte();         // the record's tag
    this.#stops();
  }
  #stops(): void {
    const count = this.#byte();
    this.#at += count * 3;
  }
  #size(): void {
    const which = this.#byte();
    this.#at += which === 101 ? 2 : which === 100 ? 3 : 1;
  }
  #fontStyle(): void {
    if (this.#isOld) {
      const face = -this.#byte(), style = this.#byte();
      this.#fonts.set(face, { name: this.#text(), italic: (style & 1) !== 0, bold: (style & 2) !== 0 });
    } else {
      const name = this.#names[this.#number() - 1] ?? '', style = this.#byte();
      this.#fonts.set(-1 - this.#fonts.size, { name, bold: (style & 1) !== 0, italic: (style & 2) !== 0 });
    }
  }
  #preferences(): void {
    this.#byte();
    this.#dimensions();
    this.#dimensions();
    for (let count = this.#byte(); count > 0; count--) if (this.#number()) this.#byte();
  }
  // Numbers as they were typed, a digit in half a byte, each ended by 15.
  #dimensions(): void {
    let left = this.#byte();
    while (left > 0 && this.#at < this.#data.length) {
      const pair = this.#byte();
      if (pair >> 4 === 15) left--;
      if (left > 0 && (pair & 15) === 15) left--;
    }
  }
}

const SYMBOLIC = new Set([4, 5, 6, 11]);
const isSymbolic = (face: number, font: MtefFont | undefined): boolean => SYMBOLIC.has(face) || /symbol|mt extra/i.test(font?.name ?? '');
