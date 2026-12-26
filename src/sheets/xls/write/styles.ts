// How cells look, as records: fonts, number formats, and the XFs that put them together. Cells and other records get the
// numbers of these while they are written; the records themselves come when all are known.
import type { FontInfo } from '../../../core/document/document.ts';
import { entryOf } from '../../../core/entries.ts';
import { equal } from '../../../core/equal.ts';
import { NORMAL, resolveFormat, styleFormat } from '../../format.ts';
import type { CellBorder, CellFont, CellFormat, NamedStyle, TableStyle, Workbook } from '../../model.ts';
import { builtinCode, builtinId } from '../../number/builtin.ts';
import { bytesOf, type Writer } from '../../../core/ole/biff/bytes.ts';
import {
  AUTOMATIC, BACKGROUND, FOREGROUND, HORIZONTAL, LINES, PATTERNS, READING_ORDER, rotationCode, SCRIPTS, TABLE_PARTS,
  underlineCode, VERTICAL,
} from '../../biff/look.ts';
import { writeFormatProperties } from '../../biff/properties.ts';
import { checksum } from '../../../core/ole/checksum.ts';
import { writeAdditions } from '../look.ts';
import { MOST, RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';
import { writeLong, writeShort } from '../../../core/ole/biff/text.ts';
import type { Losses } from './losses.ts';
import type { Palette } from './palette.ts';

const FIRST_CODE = 164;                    // the number of the first format that is not one of Excel's
const LEVELS = 7, CELL_DEFAULT = 15;       // XF 0 is Normal's, up to 14 those for the levels of outlines
const MOST_XFS = 4050, MOST_FONT_SIZE = 409;
const ROW_LEVEL = 1, COLUMN_LEVEL = 2;
const PLAIN_BUILTINS = 10;                 // styles that Excel 97 has: the others are known by their names

const PARTS = [['number'], ['font'], ['align'], ['borders'], ['fill'], ['locked', 'formulaHidden']] as const; // by their bits
const APPLIES: readonly NonNullable<NamedStyle['applies']>[number][] = [
  'number', 'font', 'align', 'borders', 'fill', 'protection',
];
const FAMILIES: readonly FontInfo['family'][] = ['auto', 'roman', 'swiss', 'modern', 'script', 'decorative'];

interface Xf { readonly data: Uint8Array; readonly additions?: Uint8Array }

export class StyleTable {
  readonly #workbook: Pick<Workbook, 'styles' | 'tableStyles' | 'defaultTableStyle' | 'fonts'>;
  readonly #palette: Palette;
  readonly #fonts: Uint8Array[] = [];
  readonly #codes = new Map<string, number>();
  readonly #xfs: Xf[] = [];
  readonly #styles = new Map<string, number>(); // the numbers of their XFs
  readonly #known = {
    fonts: new Map<string, number>(), fontOf: new Map<CellFont, number>(), xfs: new Map<string, number>(),
    xfOf: new Map<CellFormat | undefined, number>(),
  };
  readonly #differentials: CellFormat[] = [];
  readonly normal: CellFont;

  readonly #losses: Losses;

  constructor(
    workbook: Pick<Workbook, 'styles' | 'tableStyles' | 'defaultTableStyle' | 'fonts'>, palette: Palette, losses: Losses,
  ) {
    this.#losses = losses;
    this.#workbook = workbook;
    this.#palette = palette;
    const normal = styleFormat(workbook.styles);
    this.normal = normal.font ?? {};
    // Excel has the font of the workbook four times
    for (let i = 0; i < 4; i++) this.#fonts.push(this.#fontRecord(this.normal));
    this.#known.fonts.set(String(this.#fonts[0]), 0);
    const plain = this.#styleXf(NORMAL, workbook.styles[NORMAL] ?? { format: {} });
    for (let i = 0; i < CELL_DEFAULT; i++) this.#xfs.push(plain);
    this.#xfs.push(this.#cellXf(normal, normal, 0, false));
    this.#styles.set(NORMAL, 0);
    for (const [name, style] of Object.entries(workbook.styles)) {
      const { builtin, level = LEVELS } = style;
      if (name === NORMAL || (builtin !== ROW_LEVEL && builtin !== COLUMN_LEVEL) || level >= LEVELS) continue;
      this.#styles.set(name, level * 2 + builtin);
      this.#xfs[level * 2 + builtin] = this.#styleXf(name, style);
    }
    this.#known.xfOf.set(undefined, CELL_DEFAULT);
    this.#known.xfs.set(String(this.#xfs[CELL_DEFAULT]!.data), CELL_DEFAULT);
  }

  // That of a cell says all; for others the workbook may know more.
  font(font: CellFont, isOfCell = false): number {
    const { fontOf, fonts } = this.#known;
    let number = fontOf.get(font);
    if (number !== undefined) return number;
    const record = this.#fontRecord(font, isOfCell ? undefined : entryOf(this.#workbook.fonts, font.font?.latin ?? ''));
    const key = String(record);
    number = fonts.get(key);
    if (number === undefined) {
      const at = this.#fonts.push(record) - 1;
      fonts.set(key, (number = at < 4 ? at : at + 1)); // there is no font 4
    }
    fontOf.set(font, number);
    return number;
  }

  code(code: string | undefined): number {
    if (!code || /^general$/i.test(code)) return 0;
    const id = builtinId(code);
    let number = this.#codes.get(code);
    if (number === undefined) {
      number = id ?? FIRST_CODE + [...this.#codes.values()].filter((id) => id >= FIRST_CODE).length;
      this.#codes.set(code, number);
    }
    return number;
  }

  // The number of the XF for a cell, a row or a column.
  xf(format: CellFormat | undefined): number {
    const { xfOf, xfs } = this.#known;
    let number = xfOf.get(format);
    if (number !== undefined) return number;
    const workbook = this.#workbook, full = resolveFormat(workbook, format), name = format?.style ?? NORMAL;
    const parent = this.#style(name) ?? 0;
    const made = this.#cellXf(full, styleFormat(workbook.styles, name), parent, true), key = `${made.data} ${made.additions}`;
    number = xfs.get(key);
    if (number === undefined) {
      const isRoom = this.#xfs.length < MOST_XFS;
      number = isRoom ? this.#xfs.push(made) - 1 : CELL_DEFAULT;
      if (isRoom) xfs.set(key, number);
      else this.#losses.add('formats');
    }
    xfOf.set(format, number);
    return number;
  }

  // Those that cells use come first, for there may not be room for all.
  #style(name: string): number | undefined {
    const style = entryOf(this.#workbook.styles, name);
    if (!this.#styles.has(name) && style && this.#xfs.length < MOST_XFS) {
      this.#styles.set(name, this.#xfs.push(this.#styleXf(name, style)) - 1);
    }
    return this.#styles.get(name);
  }

  // The number of a format that changes others: in table styles and sorting by color.
  differential(format: CellFormat): number {
    const at = this.#differentials.findIndex((one) => one === format || equal(one, format));
    return at >= 0 ? at : this.#differentials.push(format) - 1;
  }

  // The content of the record that stands for a font's number.
  readonly fontRecord = (number: number): Uint8Array => this.#fonts[number > 4 ? number - 1 : number]!;

  // The number of a color, for all that comes with such numbers.
  readonly color = (color: NonNullable<CellFont['color']>): number => this.#palette.number(color);

  // ---- records of their own ----

  // A font without a size or a name has those of the usual one, as Excel takes it.
  #fontRecord(font: CellFont, known?: FontInfo): Uint8Array {
    const { size = this.normal.size ?? 10, bold, italic, strike, outline, shadow, color, script } = font;
    const family = font.family ?? Math.max(0, FAMILIES.indexOf(known?.family));
    const charset = font.charset ?? Number.parseInt(known?.charset ?? '0', 16);
    return bytesOf((out) => {
      out.u16(Math.round(Math.min(Math.max(size, 1), MOST_FONT_SIZE) * 20));
      out.u16((italic ? 2 : 0) | (strike && strike !== 'none' ? 8 : 0) | (outline ? 0x10 : 0) | (shadow ? 0x20 : 0));
      out.u16(this.#palette.number(color, AUTOMATIC)).u16(bold ? 700 : 400).u16(Math.max(0, SCRIPTS.indexOf(script ?? 'normal')));
      writeShort(out.u8(underlineCode(font)).u8(family).u8(charset).u8(0), (font.font?.latin || this.normal.font?.latin || 'Arial').slice(0, 31));
    });
  }

  #styleXf(name: string, { format, applies }: NamedStyle): Xf {
    const full = name === NORMAL ? format : styleFormat(this.#workbook.styles, name);
    const left = applies ? APPLIES.reduce((bits, part, i) => bits | (applies.includes(part) ? 0 : 1 << i), 0) : 0;
    return this.#xf(full, 4 | 0xfff0, left);
  }

  #cellXf(full: CellFormat, base: CellFormat, parent: number, compares: boolean): Xf {
    const own = compares
      ? PARTS.reduce((bits, keys, i) => bits | (keys.every((key) => equal(full[key], base[key])) ? 0 : 1 << i), 0) : 0;
    return this.#xf(full, (parent << 4) | (full.quotePrefix ? 8 : 0), own);
  }

  #xf(format: CellFormat, flags: number, own: number): Xf {
    const { align = {}, borders = {}, fill, font = this.normal, number, locked, formulaHidden, pivotButton } = format;
    const palette = this.#palette;
    const style = (line: CellBorder | undefined): number => (line ? Math.max(0, LINES.indexOf(line.style)) : 0);
    const color = (line: CellBorder | undefined): number => (line && line.style !== 'none' ? palette.number(line.color) : 0);
    const { left, right, top, bottom } = borders, isCrossed = borders.diagonalUp || borders.diagonalDown;
    const diagonal = isCrossed ? borders.diagonal : undefined;
    const additions = bytesOf((out) => { writeAdditions(out, format); });
    const [pattern, front, back] = !fill ? [0, FOREGROUND, BACKGROUND]
      : fill.type === 'gradient' ? [1, palette.number(fill.stops[0]?.color), BACKGROUND]
        : [
          Math.max(0, (PATTERNS as readonly string[]).indexOf(fill.pattern)), palette.number(fill.color),
          palette.number(fill.background, BACKGROUND),
        ];
    const data = bytesOf((out) => {
      out.u16(this.font(font, true)).u16(this.code(number)).u16(flags | (locked === false ? 0 : 1) | (formulaHidden ? 2 : 0));
      out.u8(Math.max(0, HORIZONTAL.indexOf(align.horizontal ?? 'general')) | (align.wrap ? 8 : 0)
        | (VERTICAL.indexOf(align.vertical ?? 'bottom') << 4) | (align.justifyLastLine ? 0x80 : 0));
      out.u8(rotationCode(align.rotation)).u8(Math.min(align.indent ?? 0, 15) | (align.shrink ? 0x10 : 0)
        | (READING_ORDER.indexOf(align.readingOrder ?? 'context') << 6)).u8(own << 2);
      out.u32((style(left) | (style(right) << 4) | (style(top) << 8) | (style(bottom) << 12) | (color(left) << 16)
        | (color(right) << 23)
        | (borders.diagonalDown ? 1 << 30 : 0) | (borders.diagonalUp ? 1 << 31 : 0)) >>> 0);
      out.u32((color(top) | (color(bottom) << 7) | (color(diagonal) << 14) | (style(diagonal) << 21)
        | (additions.length ? 1 << 25 : 0) | (pattern << 26)) >>> 0);
      out.u16(front | (back << 7) | (pivotButton ? 0x4000 : 0));
    });
    return { data, ...(additions.length && { additions }) };
  }

  // ---- all of them ----

  write(records: RecordWriter): void {
    const xfs = this.#xfs, styles = Object.entries({ [NORMAL]: { format: {}, builtin: 0 }, ...this.#workbook.styles });
    for (const [name] of styles) if (this.#style(name) === undefined) this.#losses.add('styles');
    for (const font of this.#fonts) records.record(RECORD.Font, (out) => out.bytes(font));
    const codes = new Map([...ALWAYS_STATED.map((id) => [builtinCode(id)!, id] as const), ...this.#codes]);
    for (const [code, number] of [...codes].sort(([, a], [, b]) => a - b)) {
      if (number >= FIRST_CODE || LOCAL_CODES.has(number)) {
        records.record(RECORD.Format, (out) => writeLong(out.u16(number), code.slice(0, 255)));
      }
    }
    for (const { data } of xfs) records.record(RECORD.XF, (out) => out.bytes(data));
    if (xfs.some(({ additions }) => additions)) {
      future(records, RECORD.XFCRC,
        (out) => out.u16(0).u16(xfs.length).u32(xfs.reduce((crc, { data }) => checksum(data, crc), 0)));
      xfs.forEach(({ additions }, i) => {
        if (additions) future(records, RECORD.XFExt, (out) => out.u16(0).u16(i).u16(0).bytes(additions));
      });
    }
    // Excel does not open a file without the first of these bits, of which the specification says that it means nothing. The second is for
    // borders between cells.
    for (const format of this.#tableDifferentials()) {
      future(records, RECORD.DXF, (out) => writeFormatProperties(out.u16(3), { ...format, number: undefined }, writePropertyText));
    }
    for (const [name, style] of styles) {
      const xf = this.#styles.get(name);
      if (xf !== undefined) this.#writeStyle(records, name, style, xf);
    }
    this.#writeTableStyles(records);
  }

  #writeStyle(records: RecordWriter, name: string, { builtin, level, hidden, custom, format }: NamedStyle, xf: number): void {
    const isPlain = builtin !== undefined && builtin < PLAIN_BUILTINS;
    records.record(RECORD.Style, (out) => {
      if (isPlain) out.u16(xf | 0x8000).u8(builtin).u8(level ?? 0xff);
      else writeLong(out.u16(xf), name.slice(0, 255));
    });
    future(records, RECORD.StyleExt, (out) => {
      out.u8((builtin === undefined ? 0 : 1) | (hidden ? 2 : 0) | (custom ? 4 : 0)).u8(categoryOf(builtin)).u8(builtin ?? 0xff)
        .u8(level ?? 0xff);
      out.u16(name.length).utf16(name);
      // The number format is said by the style itself. Excel does not open a file that says it here again. And a solid fill has its color
      // in front, as in cells and not as in differentials.
      const { fill } = format, isSolid = fill?.type === 'pattern' && fill.pattern === 'solid';
      writeFormatProperties(out, { ...format, number: undefined, ...(isSolid && { fill: { ...fill, color: fill.background, background: fill.color } }) }, writePropertyText);
    });
  }

  // Those of the table styles are asked for before the records of the formats are written, which stand in front.
  #tableDifferentials(): readonly CellFormat[] {
    for (const { parts } of Object.values(this.#workbook.tableStyles ?? {})) {
      for (const { format } of Object.values(parts)) if (format) this.differential(format);
    }
    return this.#differentials;
  }

  #writeTableStyles(records: RecordWriter): void {
    const { tableStyles = {}, defaultTableStyle = '' } = this.#workbook, styles = Object.entries(tableStyles);
    const pivots = 'PivotStyleLight16';
    if (!styles.length && !defaultTableStyle) return;
    future(records, RECORD.TableStyles, (out) => {
      out.u32(BUILTIN_TABLE_STYLES + styles.length).u16(defaultTableStyle.length).u16(pivots.length).utf16(defaultTableStyle)
        .utf16(pivots);
    });
    for (const [name, style] of styles) this.#writeTableStyle(records, name, style);
  }

  #writeTableStyle(records: RecordWriter, name: string, { table, pivot, parts }: TableStyle): void {
    const elements = Object.entries(parts).flatMap(([part, element]) => {
      const kind = (TABLE_PARTS as readonly (string | undefined)[]).indexOf(part);
      return kind >= 0 && element ? [{ kind, ...element }] : [];
    });
    future(records, RECORD.TableStyle,
      (out) => out.u16((pivot === false ? 0 : 2) | (table === false ? 0 : 4)).u32(elements.length).u16(name.length).utf16(name));
    for (const { kind, size = 1, format } of elements) {
      future(records, RECORD.TableStyleElement,
        (out) => out.u32(kind).u32(size).u32(format ? this.differential(format) : 0xffffffff));
    }
  }
}

const BUILTIN_TABLE_STYLES = 144;
// Formats whose code depends on the country, so that files state them.
const LOCAL_CODES: ReadonlySet<number> = new Set([5, 6, 7, 8, 37, 38, 39, 40, 41, 42, 43, 44]);
// Files have at least the eight of money, whether something uses them or not.
const ALWAYS_STATED = [5, 6, 7, 8, 41, 42, 43, 44];

// The code of a number's format is written as text is elsewhere in the file.
const writePropertyText = (out: Writer, text: string, isCode: boolean): Writer =>
  (isCode ? writeLong(out, text) : out.u16(text.length).utf16(text));

// Under which heading Excel shows a style.
function categoryOf(builtin: number | undefined): number {
  if (builtin === undefined) return 0;
  if (builtin === 0 || (builtin >= 26 && builtin <= 28)) return 1;
  if ((builtin >= 15 && builtin <= 19) || builtin === 25) return 3;
  if (builtin >= 29) return 4;
  return builtin >= 3 && builtin <= 7 ? 5 : 2;
}

// A record that began with a later version: its number again, and room that is not used.
export function future(records: RecordWriter, type: number, write: (out: Writer) => unknown): void {
  records.record(type, (out) => { write(out.u16(type).zeros(10)); });
}
// One that may be longer than a record can be, and goes on in others that begin like it.
export function longFuture(records: RecordWriter, type: number, content: Uint8Array): void {
  const most = MOST - FUTURE_HEADER;
  for (let at = 0; at < content.length; at += most) {
    future(records, at ? RECORD.ContinueFrt12 : type, (out) => out.bytes(content.subarray(at, at + most)));
  }
}
const FUTURE_HEADER = 12;
