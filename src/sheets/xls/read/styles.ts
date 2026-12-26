// The looks of cells: fonts, number formats, and the XF records that put them together and that cells refer to by number.
// An XF is of a cell or of a named style. Each version of Excel packed them in another way.
import { INDEXED_COLORS } from '../../../core/color-names.ts';
import { setEntry } from '../../../core/entries.ts';
import { formatOver, internFormat, NORMAL, styleFormat } from '../../format.ts';
import type { CellAlign, CellBorder, CellBorders, CellFont, CellFormat, NamedStyle, TableStyle } from '../../model.ts';
import { builtinCode } from '../../number/builtin.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import {
  BUILTIN_STYLES, FOREGROUND, HORIZONTAL, LINES, PATTERNS, readRotation, READING_ORDER, rgbText, SCRIPTS, TABLE_PARTS,
  underlineOf, VERTICAL,
} from '../../biff/look.ts';
import { readProperties } from '../../biff/properties.ts';
import { checksum } from '../../../core/ole/checksum.ts';
import { familyOf, finish, indexedColor, readAdditions, type Look } from '../look.ts';
import { RECORD } from '../../../core/ole/biff/records.ts';
import type { Context, Handlers } from './context.ts';

type Part = NonNullable<NamedStyle['applies']>[number];
const PARTS: readonly Part[] = ['number', 'font', 'align', 'borders', 'fill', 'protection']; // by their bits

interface Xf {
  readonly font: number;
  readonly number: number;                 // of the format's code
  readonly isStyle: boolean;
  readonly parent: number;                 // the style's XF
  readonly own: number;                    // bits: which parts are the cell's own, or not the style's
  readonly look: Look;
}

export interface Styles {
  readonly formats: readonly (CellFormat | undefined)[]; // by the number of the XF
  readonly styles: Readonly<Record<string, NamedStyle>>;
  readonly palette?: readonly string[];
  readonly tableStyles?: Readonly<Record<string, TableStyle>>;
  readonly defaultTableStyle?: string;
}

// The code of a format that is not in the file. Excel 2 lacked two that all later ones have in between.
const missingCode = (index: number, { biff }: Context): string | undefined =>
  builtinCode(biff === 2 && index > 11 ? index + 2 : index);

export class StyleReader {
  readonly #context: Context;
  readonly #fonts: CellFont[] = [];
  readonly #codes = new Map<number, string>();
  readonly #xfs: Xf[] = [];
  readonly #names: { xf: number; name: string; style: Omit<NamedStyle, 'format' | 'applies'> }[] = [];
  readonly differentials: CellFormat[] = [];
  readonly #tableStyles: Record<string,
    { table?: boolean; pivot?: boolean; parts: Record<string, { format?: CellFormat; size?: number }> }> = {};
  #defaultTableStyle: string | undefined;
  #palette: string[] | undefined;
  #checksum: number | undefined;
  #crc = 0;

  constructor(context: Context) {
    this.#context = context;
  }

  get fonts(): readonly CellFont[] { return this.#fonts; }

  readonly handlers: Handlers = {
    [RECORD.Font]: (reader) => this.#fonts.push(this.#readFont(reader)),
    [RECORD.FontColor]: (reader) => {
      const font = this.#fonts.pop(), color = oldColor(reader.u16());
      if (font) this.#fonts.push({ ...font, ...(color && { color }) });
    },
    [RECORD.Format]: (reader) => {
      const { biff, text } = this.#context;
      if (biff === 4) reader.skip(2);
      const index = biff < 5 ? this.#codes.size : reader.u16();
      this.#codes.set(index, biff === 8 ? text.long(reader) : text.short(reader));
    },
    [RECORD.XF]: (reader) => {
      const { biff } = this.#context;
      if (biff === 8) this.#crc = checksum(reader.data.subarray(reader.at, reader.end), this.#crc);
      this.#xfs.push(XFS[biff](reader));
    },
    [RECORD.Palette]: (reader) => {
      const count = Math.min(reader.u16(), 56, reader.left >> 2);
      const palette = [...(this.#context.biff < 8 ? OLD_COLORS : INDEXED_COLORS)];
      for (let i = 0; i < count; i++) {
        palette[8 + i] = rgbText(reader.u8(), reader.u8(), reader.u8());
        reader.skip(1);
      }
      this.#palette = palette;
    },
    [RECORD.Style]: (reader) => {
      const { biff, text } = this.#context, flags = reader.u16(), xf = flags & 0xfff;
      if (flags & 0x8000) {
        const id = reader.u8(), level = reader.u8(), isLevel = id === 1 || id === 2;
        this.#names.push({
          xf, name: `${BUILTIN_STYLES[id] ?? `Style ${id}`}${isLevel ? level + 1 : ''}`,
          style: { builtin: id, ...(isLevel && { level }) },
        });
      } else this.#names.push({ xf, name: biff === 8 ? text.long(reader) : text.short(reader), style: {} });
    },
    [RECORD.StyleExt]: (reader) => {
      const last = this.#names.at(-1), flags = reader.skip(12).u8(), id = reader.skip(1).u8(), level = reader.u8();
      const name = reader.utf16(reader.u16());
      if (!last || (last.name.toLowerCase() !== name.toLowerCase() && !(flags & 1))) return;
      const isLevel = id === 1 || id === 2;
      last.name = name || last.name;
      last.style = {
        ...(flags & 1 && { builtin: id, ...(isLevel && { level }) }), ...(flags & 2 && { hidden: true }),
        ...(flags & 4 && { custom: true }),
      };
    },
    [RECORD.XFCRC]: (reader) => { this.#checksum = reader.skip(16).u32(); },
    [RECORD.XFExt]: (reader) => {
      const xf = this.#xfs[reader.skip(14).u16()];
      // Whoever changed the formats without knowing of the additions has left those of others behind.
      if (!xf || (this.#checksum !== undefined && this.#checksum !== this.#crc)) return;
      this.#complete(xf);
      readAdditions(reader.skip(2), xf.look);
    },
    [RECORD.DXF]: (reader) => this.differentials.push(internFormat(readProperties(reader.skip(14), propertyText))),
    [RECORD.TableStyles]: (reader) => {
      const length = reader.skip(16).u16();
      this.#defaultTableStyle = reader.skip(2).utf16(length);
    },
    [RECORD.TableStyle]: (reader) => {
      const flags = reader.skip(12).u16(), name = reader.skip(4).utf16(reader.u16());
      setEntry(this.#tableStyles, name, { ...(!(flags & 4) && { table: false }), ...(!(flags & 2) && { pivot: false }), parts: {} });
    },
    [RECORD.TableStyleElement]: (reader) => {
      const style = Object.values(this.#tableStyles).at(-1), part = TABLE_PARTS[reader.skip(12).u32()], size = reader.u32();
      const format = this.differentials[reader.u32()];
      if (style && part) style.parts[part] = { ...(format && { format }), ...(size > 1 && { size }) };
    },
  };

  // Font 4 does not exist: the numbers go from 3 to 5.
  font(index: number): CellFont | undefined {
    return this.#fonts[index === 4 ? 0 : index > 4 ? index - 1 : index];
  }

  code(index: number): string | undefined {
    const code = this.#codes.get(index) ?? missingCode(index, this.#context);
    return code === undefined || /^general$/i.test(code) || !code ? undefined : code;
  }

  // Cells of Excel 2 have their look with them, in the 3 bytes that otherwise lead to an XF.
  old(attributes: number): CellFormat | undefined {
    const look = oldLook(attributes >> 16), { format } = look;
    Object.assign(format, protection(attributes & 0x40, attributes & 0x80), {
      number: this.code((attributes >> 8) & 0x3f), font: this.font((attributes >> 14) & 3),
    });
    const own = formatOver(this.#normal, finish(look));
    return Object.keys(own).length ? internFormat(own) : undefined;
  }

  // The first XF, but for Excel 2, whose XFs are just those that are in use: there it is what nobody has formatted.
  get #normal(): CellFormat {
    const first = this.#context.biff > 2 ? this.#xfs[0] : undefined;
    return first ? finish(this.#complete(first)) : { font: this.#fonts[0] ?? {} };
  }

  // Puts in what an XF refers to.
  #complete({ look, font, number }: Xf): Look {
    look.format.font ??= this.font(font) ?? this.#fonts[0] ?? {};
    const code = this.code(number);
    if (code !== undefined) look.format.number ??= code;
    return look;
  }

  finish(): Styles { return (this.#finished ??= this.#finish()); }
  #finished: Styles | undefined;

  #finish(): Styles {
    const styles: Record<string, NamedStyle> = {}, names = new Map<number, string>();
    for (const { xf: index, name: given, style } of this.#names) {
      const xf = this.#xfs[index], name = style.builtin === 0 && !styles[NORMAL] ? NORMAL : given;
      if (xf && !Object.hasOwn(styles, name)) {
        const applies = PARTS.filter((_, bit) => !(xf.own & (1 << bit))), full = finish(this.#complete(xf));
        const isAll = name === NORMAL || applies.length === PARTS.length;
        setEntry(styles, name, {
          format: internFormat(formatOver({}, isAll ? full : only(full, applies))), ...style, ...(!isAll && { applies }),
        });
      }
      if (!names.has(index) && Object.hasOwn(styles, name)) names.set(index, name);
    }
    if (!styles[NORMAL]) {
      styles[NORMAL] = { format: internFormat(formatOver({}, this.#normal)), builtin: 0 };
      if (!names.has(0)) names.set(0, NORMAL);
    }
    const bases = new Map<string, CellFormat>();
    const formats = this.#xfs.map((xf) => {
      const name = names.get(xf.parent) ?? NORMAL;
      let base = bases.get(name);
      if (!base) bases.set(name, (base = styleFormat(styles, name)));
      const own = formatOver(base, finish(this.#complete(xf))), format = name === NORMAL ? own : { style: name, ...own };
      return Object.keys(format).length ? internFormat(format) : undefined;
    });
    const palette = this.#palette ?? (this.#context.biff < 8 ? OLD_COLORS : undefined);
    return {
      formats, styles,
      ...(palette?.some((color, i) => color !== INDEXED_COLORS[i]) && { palette }),
      ...(Object.keys(this.#tableStyles).length && { tableStyles: this.#tableStyles }),
      ...(this.#defaultTableStyle && { defaultTableStyle: this.#defaultTableStyle }),
    };
  }

  #readFont(reader: Reader): CellFont {
    const { biff, text } = this.#context, size = reader.u16() / 20, flags = reader.u16(), isOld = biff < 5;
    const color = biff === 2 ? undefined : isOld ? oldColor(reader.u16()) : indexedColor(reader.u16());
    const weight = isOld ? 0 : reader.u16(), script = isOld ? 'normal' : SCRIPTS[reader.u16()] ?? 'normal';
    const line = isOld ? (flags & 4 ? { underline: 'single' as const } : {}) : underlineOf(reader.u8());
    const family = isOld ? 0 : familyOf(reader.u8()), charset = isOld ? 0 : reader.u8();
    if (!isOld) reader.skip(1);
    const name = text.short(reader).replace(/\0.*$/s, '');
    return {
      ...(name && { font: { latin: name } }),
      ...(size && { size }),
      ...((isOld ? flags & 1 : weight > 550) && { bold: true }),
      ...(flags & 2 && { italic: true }),
      ...(flags & 8 && { strike: 'single' as const }),
      ...(flags & 0x10 && { outline: true }),
      ...(flags & 0x20 && { shadow: true }),
      ...line,
      ...(color && { color }),
      ...(script !== 'normal' && { script }),
      ...(family && { family }),
      ...(charset > 1 && { charset }),
    };
  }
}

const KEYS: Readonly<Record<Part, readonly (keyof CellFormat)[]>> =
  {
    number: ['number'], font: ['font'], fill: ['fill'], borders: ['borders'], align: ['align'],
    protection: ['locked', 'formulaHidden'],
  };
function only(format: CellFormat, parts: readonly Part[]): CellFormat {
  const keys = parts.flatMap((part) => KEYS[part]);
  return Object.fromEntries(Object.entries(format).filter(([key]) => keys.includes(key as keyof CellFormat)));
}

// Text of properties. A number's format may come the way text is elsewhere in the file.
export function propertyText(reader: Reader): string {
  const count = reader.u16();
  if (reader.left === count * 2) return reader.utf16(count);
  return reader.u8() & 1 ? reader.utf16(count) : reader.latin(count);
}

// ---- XF records ----

const protection = (locked: number, hidden: number): Pick<CellFormat, 'locked' | 'formulaHidden'> => ({
  ...(!locked && { locked: false }), ...(hidden && { formulaHidden: true }),
});

// Without what is as everywhere.
function align(
  horizontal: number, vertical: number, more: Omit<CellAlign, 'horizontal' | 'vertical'> = {},
): Pick<CellFormat, 'align'> {
  const result: CellAlign = {
    ...(horizontal && { horizontal: HORIZONTAL[horizontal] ?? 'general' }),
    ...(vertical !== 2 && { vertical: VERTICAL[vertical] ?? 'bottom' }),
    ...Object.fromEntries(Object.entries(more).filter(([, value]) => value)),
  };
  return { align: result };
}

// Each side's line and color.
type Sides = Partial<Record<'left' | 'right' | 'top' | 'bottom' | 'diagonal', readonly [style: number, color: number]>>;
function borders(sides: Sides, up = 0, down = 0): Pick<CellFormat, 'borders'> {
  const lines = Object.entries(sides).flatMap(([side, [code, index]]): [string, CellBorder][] => {
    const style = LINES[code] ?? 'none', color = indexedColor(index);
    return style === 'none' || (side === 'diagonal' && !up && !down) ? [] : [[side, { style, ...(color && { color }) }]];
  });
  const result: CellBorders = {
    ...Object.fromEntries(lines), ...(up && { diagonalUp: true }), ...(down && { diagonalDown: true }),
  };
  return { borders: result };
}

const pattern = (code: number, front: number, back: number): Pick<Look, 'pattern' | 'front' | 'back'> =>
  ({ pattern: PATTERNS[code] ?? 'none', front: indexedColor(front), back: indexedColor(back) });

// Excel 3 and 4 have 5 bits for a color, where 24 and 25 are what later is 64 and 65.
const oldIndex = (index: number): number => (index === 24 || index === 25 ? index - 24 + FOREGROUND : index);
const oldColor = (index: number): ReturnType<typeof indexedColor> => indexedColor(oldIndex(index));
const oldBorders = (bits: number): Pick<CellFormat, 'borders'> => {
  const side = (shift: number): readonly [number, number] => [(bits >>> shift) & 7, oldIndex((bits >>> (shift + 3)) & 31)];
  return borders({ top: side(0), left: side(8), bottom: side(16), right: side(24) });
};
const oldPattern = (bits: number): Pick<Look, 'pattern' | 'front' | 'back'> =>
  pattern(bits & 63, oldIndex((bits >> 6) & 31), oldIndex((bits >> 11) & 31));

function oldLook(bits: number): Look {
  const line = (bit: number): readonly [number, number] => [bits & bit ? 1 : 0, FOREGROUND];
  return {
    format: { ...align(bits & 7, 2), ...borders({ left: line(8), right: line(16), top: line(32), bottom: line(64) }) },
    ...(bits & 128 && { pattern: 'gray125' }),
  };
}

// Text that is turned in Excel 4 and 5: not, upright letters below one another, or a quarter to the left or right.
const TURNS = [undefined, 'stacked', 90, -90] as const;

const XFS: Readonly<Record<Context['biff'], (reader: Reader) => Xf>> = {
  2: (reader) => {
    const font = reader.u8(), number = reader.skip(1).u8(), look = oldLook(reader.u8());
    Object.assign(look.format, protection(number & 0x40, number & 0x80));
    return { font, number: number & 0x3f, isStyle: false, parent: 0, own: 0, look };
  },
  3: (reader) => {
    const font = reader.u8(), number = reader.u8(), flags = reader.u8(), own = reader.u8() >> 2, bits = reader.u16();
    const area = reader.u16(), lines = reader.u32();
    const format = {
      ...protection(flags & 1, flags & 2), ...align(bits & 7, 2, { wrap: (bits & 8) !== 0 }), ...oldBorders(lines),
    };
    return { font, number, isStyle: (flags & 4) !== 0, parent: bits >> 4, own, look: { format, ...oldPattern(area) } };
  },
  4: (reader) => {
    const font = reader.u8(), number = reader.u8(), flags = reader.u16(), bits = reader.u8(), own = reader.u8() >> 2;
    const area = reader.u16(), lines = reader.u32();
    const placed = align(bits & 7, (bits >> 4) & 3, { wrap: (bits & 8) !== 0, rotation: TURNS[bits >> 6] });
    return {
      font, number, isStyle: (flags & 4) !== 0, parent: flags >> 4, own,
      look: { format: { ...protection(flags & 1, flags & 2), ...placed, ...oldBorders(lines) }, ...oldPattern(area) },
    };
  },
  5: (reader) => {
    const font = reader.u16(), number = reader.u16(), flags = reader.u16(), bits = reader.u8(), turn = reader.u8();
    const area = reader.u32(), lines = reader.u32();
    const format = {
      ...protection(flags & 1, flags & 2),
      ...align(bits & 7, (bits >> 4) & 7, {
        wrap: (bits & 8) !== 0, justifyLastLine: (bits & 0x80) !== 0, rotation: TURNS[turn & 3],
      }),
      ...borders({
        top: [lines & 7, (lines >>> 9) & 127], left: [(lines >>> 3) & 7, (lines >>> 16) & 127],
        right: [(lines >>> 6) & 7, (lines >>> 23) & 127],
        bottom: [(area >>> 22) & 7, area >>> 25],
      }),
    };
    return {
      font, number, isStyle: (flags & 4) !== 0, parent: flags >> 4, own: turn >> 2,
      look: { format, ...pattern((area >>> 16) & 63, area & 127, (area >>> 7) & 127) },
    };
  },
  8: (reader) => {
    const font = reader.u16(), number = reader.u16(), flags = reader.u16(), bits = reader.u8(), turn = reader.u8();
    const more = reader.u8(), own = reader.u8() >> 2;
    const lines = reader.u32(), rest = reader.u32(), colors = reader.u16();
    const format = {
      ...protection(flags & 1, flags & 2),
      ...align(bits & 7, (bits >> 4) & 7, {
        wrap: (bits & 8) !== 0, justifyLastLine: (bits & 0x80) !== 0, rotation: readRotation(turn), indent: more & 15,
        shrink: (more & 16) !== 0,
        ...(more >> 6 && { readingOrder: READING_ORDER[more >> 6] ?? 'context' }),
      }),
      ...borders({
        left: [lines & 15, (lines >>> 16) & 127], right: [(lines >>> 4) & 15, (lines >>> 23) & 127],
        top: [(lines >>> 8) & 15, rest & 127],
        bottom: [(lines >>> 12) & 15, (rest >>> 7) & 127], diagonal: [(rest >>> 21) & 15, (rest >>> 14) & 127],
      }, lines >>> 31, (lines >>> 30) & 1),
      ...(flags & 8 && !(flags & 4) && { quotePrefix: true }), ...(colors & 0x4000 && { pivotButton: true }),
    };
    return {
      font, number, isStyle: (flags & 4) !== 0, parent: flags >> 4, own,
      look: { format, ...pattern(rest >>> 26, colors & 127, (colors >> 7) & 127) },
    };
  },
};

// ---- the palette of Excel 5 ----

const OLD_COLORS: readonly string[] = INDEXED_COLORS.map((color, i) => ({
  24: '8080FF', 25: '802060', 26: 'FFFFC0', 27: 'A0E0E0', 28: '600080', 30: '0080C0', 31: 'C0C0FF', 40: '00CFFF', 41: '69FFFF',
  42: 'E0FFE0', 43: 'FFFF80', 44: 'A6CAF0',
  45: 'DD9CB3', 46: 'B38FEE', 47: 'E3E3E3', 48: '2A6FF9', 49: '3FB8CD', 50: '488436', 51: '958C41', 52: '8E5E42', 53: 'A0627A',
  54: '624FAC', 56: '1D2FBE', 57: '286676',
  58: '004500', 59: '453E01', 60: '6A2813', 61: '85396A', 62: '4A3285', 63: '424242',
} as Readonly<Record<number, string>>)[i] ?? color);
