// How a cell looks, as it goes through the older records and the additions of Excel 2007 to them (ExtProp), which have
// colors of the theme and gradients. Both may state the same thing; the addition holds.
import type { Color } from '../../core/color.ts';
import type { CellBorder, CellBorders, CellFill, CellFormat } from '../model.ts';
import type { Reader, Writer } from '../../core/ole/biff/bytes.ts';
import {
  AUTO_COLOR, AUTOMATIC, colorOf, INDEXED, RGB, readGradient, readTint, rgbValue, THEMED, themeIndex, tintOf, writeGradient,
  type GradientParts,
} from '../biff/look.ts';
import { differentialFill } from '../biff/properties.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

// A format while its records are being read.
export interface Look {
  readonly format: Mutable<CellFormat>;
  pattern?: string;
  front?: Color | undefined;
  back?: Color | undefined;
  gradient?: CellFill;
}

export function finish({ format, pattern, front, back, gradient }: Look, isDifferential = false): CellFormat {
  if (gradient) return { ...format, fill: gradient };
  if (isDifferential) return pattern || front || back ? { ...format, fill: differentialFill(pattern, front, back) } : format;
  if (!pattern || pattern === 'none') return format;
  return { ...format, fill: { type: 'pattern', pattern, ...(front && { color: front }), ...(back && { background: back }) } };
}

// Some programs, as Access, have the family of a font as Windows says it: above four bits for the width of the letters.
export const familyOf = (said: number): number => (said > 15 ? said >> 4 : said);
export const indexedColor = (index: number): Color | undefined => (index === AUTOMATIC ? undefined : { indexed: index });

// ---- colors ----

// FullColorExt: 16 bytes.
export function readFullColor(reader: Reader): Color | undefined {
  const kind = reader.u16(), tint = readTint(reader.i16()), value = reader.u32();
  reader.skip(Math.min(8, reader.left));
  return colorOf(kind, value, tint);
}
// CFColor: 16 bytes.
export const readLongColor = (reader: Reader): Color | undefined => colorOf(reader.u32(), reader.u32(), reader.f64());

const partsOf = (color: Color): readonly [kind: number, value: number] =>
  ('theme' in color ? [THEMED, themeIndex(color.theme)] : 'indexed' in color ? [INDEXED, color.indexed] : 'rgb' in color
    ? [RGB, (rgbValue(color.rgb) | 0xff000000) >>> 0] : [AUTO_COLOR, 0]);
export function writeFullColor(out: Writer, color: Color): Writer {
  const [kind, value] = partsOf(color);
  return out.u16(kind).u16(Math.round(tintOf(color) * 32767) & 0xffff).u32(value).zeros(8);
}
export function writeLongColor(out: Writer, color: Color): Writer {
  const [kind, value] = partsOf(color);
  return out.u32(kind).u32(value).f64(tintOf(color));
}

// ---- additions ----

const FRONT = 4, BACK = 5, GRADIENT = 6, TEXT = 0x0d, SCHEME = 0x0e, INDENT = 0x0f;
const SIDES = { 7: 'top', 8: 'bottom', 9: 'left', 0x0a: 'right', 0x0b: 'diagonal' } as const;
const SCHEMES = [undefined, 'major', 'minor'] as const;

// A number of additions, each with its type and size.
export function readAdditions(reader: Reader, look: Look): void {
  const { format } = look;
  for (let count = reader.u16(); count > 0 && reader.left >= 4; count--) {
    const type = reader.u16(), value = reader.sub(Math.min(Math.max(reader.u16() - 4, 0), reader.left));
    const side = SIDES[type as keyof typeof SIDES];
    if (type === GRADIENT) look.gradient = readStops(value, readGradient(value));
    else if (type === INDENT) format.align = { ...format.align, indent: value.u16() };
    else if (type === SCHEME) {
      const scheme = SCHEMES[value.u8()], { scheme: _, ...font } = format.font ?? {};
      format.font = { ...font, ...(scheme && { scheme }) };
    } else if (type === FRONT || type === BACK || type === TEXT || side) {
      const color = readFullColor(value);
      if (!color) continue;
      if (type === FRONT) look.front = color;
      else if (type === BACK) look.back = color;
      else if (type === TEXT) format.font = { ...format.font, color };
      else if (side) format.borders = withColor(format.borders, side, color);
    }
  }
}

function withColor(borders: CellBorders | undefined, side: (typeof SIDES)[keyof typeof SIDES], color: Color): CellBorders {
  const line = borders?.[side];
  return line && line.style !== 'none' ? { ...borders, [side]: { ...line, color } } : borders ?? {};
}

function readStops(reader: Reader, parts: GradientParts): CellFill {
  const stops: { at: number; color: Color }[] = [];
  for (let count = reader.u32(); count > 0 && reader.left >= 22; count--) {
    const kind = reader.u16(), value = reader.u32(), at = reader.f64(), tint = reader.f64();
    stops.push({ at, color: colorOf(kind, value, tint) ?? { auto: true } });
  }
  return { type: 'gradient', ...parts, stops };
}

// ---- writing ----

// Whether the palette and the older records can say it all.
const isPlain = (color: Color | undefined): boolean => !color || 'indexed' in color || 'auto' in color;

// Writes what the older records have no place for, or returns false and writes nothing.
export function writeAdditions(out: Writer, { font, fill, borders, align }: CellFormat, isDifferential = false): boolean {
  const start = out.length;
  let count = 0;
  out.u16(0);
  const add = (type: number, write: () => unknown): void => {
    const at = out.length;
    out.u16(type).u16(0);
    write();
    out.setU16(at + 2, out.length - at);
    count++;
  };
  const color = (type: number, value: Color | undefined): void => {
    if (value && !isPlain(value)) add(type, () => writeFullColor(out, value));
  };
  if (fill?.type === 'gradient') {
    add(GRADIENT, () => {
      writeGradient(out, fill).u32(fill.stops.length);
      for (const { at, color } of fill.stops) {
        const [kind, value] = partsOf(color);
        out.u16(kind).u32(value).f64(at).f64(tintOf(color));
      }
    });
  } else if (fill) {
    const isSwapped = isDifferential && fill.pattern === 'solid';
    color(FRONT, isSwapped ? fill.background : fill.color);
    color(BACK, isSwapped ? fill.color : fill.background);
  }
  for (const [type, side] of Object.entries(SIDES)) {
    const line: CellBorder | undefined = borders?.[side];
    if (line && line.style !== 'none') color(Number(type), line.color);
  }
  color(TEXT, font?.color);
  if (font?.scheme) add(SCHEME, () => out.u8(SCHEMES.indexOf(font.scheme)));
  if (align?.indent !== undefined && align.indent > 15) add(INDENT, () => out.u16(Math.min(align.indent ?? 0, 250)));
  if (count) out.setU16(start, count);
  else out.length = start;
  return count > 0;
}
