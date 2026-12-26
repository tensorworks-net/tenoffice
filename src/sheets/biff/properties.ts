// A look as a list of properties (XFProps), which is how files since Excel 2007 have what conditions, table styles and
// named styles set: each property has a number, a size and its value. The list says only what is set.
import type { Color } from '../../core/color.ts';
import type { CellBorder, CellFill, CellFormat } from '../model.ts';
import { builtinCode, builtinId } from '../number/builtin.ts';
import { Reader, Writer } from '../../core/ole/biff/bytes.ts';
import {
  AUTO_COLOR, colorOf, HORIZONTAL, INDEXED, LINES, PATTERNS, RGB, readGradient, readRotation, readTint, READING_ORDER, rgbValue,
  rotationCode, SCRIPTS, THEMED,
  themeIndex, tintOf, underlineCode, underlineOf, VERTICAL, writeGradient, type GradientParts,
} from './look.ts';

const PATTERN = 0, FRONT = 1, BACK = 2, GRADIENT = 3, STOP = 4, TEXT_COLOR = 5, UP = 0x0d, DOWN = 0x0e, HORIZONTALLY = 0x0f;
const VERTICALLY = 0x10, ROTATION = 0x11,
  INDENT = 0x12, ORDER = 0x13, WRAP = 0x14, JUSTIFY_LAST = 0x15, SHRINK = 0x16, NAME = 0x18, WEIGHT = 0x19, UNDERLINE = 0x1a;
const SCRIPT = 0x1b, ITALIC = 0x1c, STRIKE = 0x1d,
  OUTLINE = 0x1e, SHADOW = 0x1f, CHARSET = 0x22, FAMILY = 0x23, SIZE = 0x24, SCHEME = 0x25, CODE = 0x26, NUMBER = 0x29;
const LOCKED = 0x2b, HIDDEN = 0x2c;
const SIDES = {
  6: 'top', 7: 'bottom', 8: 'left', 9: 'right', 0x0a: 'diagonal', 0x0b: 'insideVertical', 0x0c: 'insideHorizontal',
} as const;
const SCHEMES = [undefined, 'major', 'minor'] as const;

// XFPropColor: 8 bytes.
export function readPropertyColor(reader: Reader): Color | undefined {
  const kind = reader.u8() >> 1, index = reader.u8(), tint = readTint(reader.i16()), rgb = reader.u32();
  return colorOf(kind, kind === RGB ? rgb : index, tint) ?? (kind === AUTO_COLOR ? { auto: true } : undefined);
}

export function writePropertyColor(out: Writer, color: Color): Writer {
  const [kind, index, rgb] = 'theme' in color ? [THEMED, themeIndex(color.theme), 0] : 'indexed' in color
    ? [INDEXED, color.indexed, 0]
    : 'rgb' in color ? [RGB, 0xff, rgbValue(color.rgb)] : [AUTO_COLOR, 0, 0];
  return out.u8((kind << 1) | 1).u8(index).u16(Math.round(tintOf(color) * 32767) & 0xffff).u32((rgb | 0xff000000) >>> 0);
}

type Draft = { -readonly [K in keyof CellFormat]?: CellFormat[K] };

// `text` reads a string with its length in two bytes in front, which the two formats do in their own ways.
export function readProperties(reader: Reader, text: (reader: Reader) => string): CellFormat {
  const format: Draft = {};
  let pattern: string | undefined, front: Color | undefined, back: Color | undefined, gradient: GradientParts | undefined;
  const stops: { at: number; color: Color }[] = [];
  const font = (more: CellFormat['font']): void => { format.font = { ...format.font, ...more }; };
  const align = (more: CellFormat['align']): void => { format.align = { ...format.align, ...more }; };
  const borders = (more: CellFormat['borders']): void => { format.borders = { ...format.borders, ...more }; };
  const readers: Readonly<Record<number, (value: Reader) => void>> = {
    [PATTERN]: (value) => { pattern = PATTERNS[value.u8()]; },
    [FRONT]: (value) => { front = readPropertyColor(value); },
    [BACK]: (value) => { back = readPropertyColor(value); },
    [GRADIENT]: (value) => { gradient = readGradient(value); },
    [STOP]: (value) => {
      const at = value.skip(2).f64();
      stops.push({ at, color: readPropertyColor(value) ?? { auto: true } });
    },
    [TEXT_COLOR]: (value) => {
      const color = readPropertyColor(value);
      if (color) font({ color });
    },
    [UP]: (value) => borders({ diagonalUp: value.u8() !== 0 }),
    [DOWN]: (value) => borders({ diagonalDown: value.u8() !== 0 }),
    [HORIZONTALLY]: (value) => align({ horizontal: HORIZONTAL[value.u8()] ?? 'general' }),
    [VERTICALLY]: (value) => align({ vertical: VERTICAL[value.u8()] ?? 'bottom' }),
    [ROTATION]: (value) => align({ rotation: readRotation(value.u8()) ?? 0 }),
    [INDENT]: (value) => align({ indent: value.u16() }),
    [ORDER]: (value) => align({ readingOrder: READING_ORDER[value.u8()] ?? 'context' }),
    [WRAP]: (value) => align({ wrap: value.u8() !== 0 }),
    [JUSTIFY_LAST]: (value) => align({ justifyLastLine: value.u8() !== 0 }),
    [SHRINK]: (value) => align({ shrink: value.u8() !== 0 }),
    [NAME]: (value) => font({ font: { latin: text(value).replace(/(?<!\0)\0+$/, '') } }),
    [WEIGHT]: (value) => font({ bold: value.u16() > 550 }),
    [UNDERLINE]: (value) => font({ underline: 'none', ...underlineOf(value.u16()) }),
    [SCRIPT]: (value) => font({ script: SCRIPTS[value.u16()] ?? 'normal' }),
    [ITALIC]: (value) => font({ italic: value.u8() !== 0 }),
    [STRIKE]: (value) => font({ strike: value.u8() ? 'single' : 'none' }),
    [OUTLINE]: (value) => font({ outline: value.u8() !== 0 }),
    [SHADOW]: (value) => font({ shadow: value.u8() !== 0 }),
    [CHARSET]: (value) => font({ charset: value.u8() }),
    [FAMILY]: (value) => font({ family: value.u8() }),
    [SIZE]: (value) => font({ size: value.u32() / 20 }),
    [SCHEME]: (value) => {
      const scheme = SCHEMES[value.u8()];
      if (scheme) font({ scheme });
    },
    [CODE]: (value) => { format.number = text(value); },
    [NUMBER]: (value) => { format.number ??= builtinCode(value.u16()); },
    [LOCKED]: (value) => { format.locked = value.u8() !== 0; },
    [HIDDEN]: (value) => { format.formulaHidden = value.u8() !== 0; },
  };
  for (let count = reader.skip(2).u16(); count > 0 && reader.left >= 4; count--) {
    const type = reader.u16(), value = reader.sub(Math.min(Math.max(reader.u16() - 4, 0), reader.left));
    const side = SIDES[type as keyof typeof SIDES];
    if (side) {
      const color = readPropertyColor(value), style = LINES[value.u16()] ?? 'none';
      borders({ [side]: { style, ...(style !== 'none' && color && { color }) } });
    } else readers[type]?.(value);
  }
  if (gradient) format.fill = { type: 'gradient', ...gradient, stops };
  else if (pattern || front || back) format.fill = differentialFill(pattern, front, back);
  return format;
}

// A fill that is solid has the color of the background here, everywhere else that of the pattern.
export function differentialFill(pattern: string | undefined, front: Color | undefined, back: Color | undefined): CellFill {
  const type = pattern ?? 'solid', [color, background] = type === 'solid' && back ? [back, front] : [front, back];
  return { type: 'pattern', pattern: type, ...(color && { color }), ...(background && { background }) };
}

export function writeFormatProperties(
  out: Writer, format: CellFormat, text: (out: Writer, value: string, isCode: boolean) => unknown,
): Writer {
  const { font, fill, borders, align, number, locked, formulaHidden } = format;
  const start = out.length;
  let count = 0;
  out.u16(0).u16(0);
  const property = (type: number, write: (out: Writer) => unknown): void => {
    const at = out.length;
    write(out.u16(type).u16(0));
    out.setU16(at + 2, out.length - at);
    count++;
  };
  const byte = (type: number, value: number | boolean | undefined): void => {
    if (value !== undefined) property(type, () => out.u8(Number(value)));
  };
  const word = (type: number, value: number | undefined): void => {
    if (value !== undefined) property(type, () => out.u16(value));
  };
  const color = (type: number, value: Color | undefined): void => {
    if (value) property(type, () => writePropertyColor(out, value));
  };
  const place = (list: readonly (string | undefined)[], value: string | undefined): number | undefined =>
    (value === undefined ? undefined : Math.max(0, list.indexOf(value)));

  if (fill?.type === 'gradient') {
    property(GRADIENT, () => writeGradient(out, fill));
    for (const stop of fill.stops) property(STOP, () => writePropertyColor(out.u16(0).f64(stop.at), stop.color));
  } else if (fill) {
    const [front, back] = fill.pattern === 'solid' ? [fill.background, fill.color] : [fill.color, fill.background];
    byte(PATTERN, place(PATTERNS, fill.pattern));
    color(FRONT, front);
    color(BACK, back);
  }
  color(TEXT_COLOR, font?.color);
  for (const [type, side] of Object.entries(SIDES)) {
    const line: CellBorder | undefined = borders?.[side];
    if (line) {
      property(Number(type),
        () => writePropertyColor(out, line.color ?? { auto: true }).u16(Math.max(0, LINES.indexOf(line.style))));
    }
  }
  byte(UP, borders?.diagonalUp);
  byte(DOWN, borders?.diagonalDown);
  byte(HORIZONTALLY, place(HORIZONTAL, align?.horizontal));
  byte(VERTICALLY, place(VERTICAL, align?.vertical));
  byte(ROTATION, align?.rotation === undefined ? undefined : rotationCode(align.rotation));
  word(INDENT, align?.indent);
  byte(ORDER, place(READING_ORDER, align?.readingOrder));
  byte(WRAP, align?.wrap);
  byte(JUSTIFY_LAST, align?.justifyLastLine);
  byte(SHRINK, align?.shrink);
  const name = font?.font?.latin;
  if (name) property(NAME, () => text(out, name, false));
  word(WEIGHT, font?.bold === undefined ? undefined : font.bold ? 700 : 400);
  word(UNDERLINE, font?.underline && underlineCode(font));
  word(SCRIPT, font?.script === undefined ? undefined : { normal: 0, super: 1, sub: 2 }[font.script as string] ?? 0);
  byte(ITALIC, font?.italic);
  byte(STRIKE, font?.strike && font.strike !== 'none');
  byte(OUTLINE, font?.outline);
  byte(SHADOW, font?.shadow);
  byte(CHARSET, font?.charset);
  byte(FAMILY, (font?.family ?? 9) > 5 ? undefined : font!.family); // with one that there is not Excel does not open an .xls at all
  const size = font?.size;
  if (size) property(SIZE, () => out.u32(Math.round(size * 20)));
  byte(SCHEME, font?.scheme && SCHEMES.indexOf(font.scheme));
  if (number !== undefined) {
    const id = builtinId(number);
    if (id === undefined) property(CODE, () => text(out, number, true));
    else word(NUMBER, id);
  }
  byte(LOCKED, locked);
  byte(HIDDEN, formulaHidden);
  out.setU16(start + 2, count);
  return out;
}
