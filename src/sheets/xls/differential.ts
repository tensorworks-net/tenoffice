// What a condition, a filter or a table changes in how cells look (DXFN): first which properties it leaves alone, then
// the others in blocks of a fixed size, and in files since Excel 2007 the additions that cells have as well.
import type { CellAlign, CellBorder, CellBorders, CellFont, CellFormat } from '../model.ts';
import { builtinCode, builtinId } from '../number/builtin.ts';
import type { Reader, Writer } from '../../core/ole/biff/bytes.ts';
import {
  HORIZONTAL, LINES, PATTERNS, readRotation, READING_ORDER, rotationCode, SCRIPTS, underlineCode, underlineOf, VERTICAL,
} from '../biff/look.ts';
import { familyOf, finish, indexedColor, readAdditions, writeAdditions, type Look } from './look.ts';
import { readCharacters, writeCharacters, writeLong } from '../../core/ole/biff/text.ts';

// Bits of properties that are left alone.
const NO = {
  horizontal: 0, vertical: 1, wrap: 2, rotation: 3, justifyLastLine: 4, indent: 5, shrink: 6, merge: 7, locked: 8, hidden: 9,
  left: 10, right: 11, top: 12, bottom: 13,
  diagonalDown: 14, diagonalUp: 15, pattern: 16, front: 17, back: 18, number: 19, font: 20, readingOrder: 31,
} as const;
// Bits of blocks that are there.
const NUMBER = 25, FONT = 26, ALIGN = 27, BORDERS = 28, PATTERN = 29, PROTECTION = 30;
const OWN_CODE = 1, KNOWS_READING_ORDER = 0x8000;
const NAME_ROOM = 63, UNSET = 0xffffffff, AUTOMATIC = 0x7fff; // a font's color

const SIDES = ['left', 'right', 'top', 'bottom'] as const;

// Draws from the reader what it says. `additions` are read by the caller, if the structure has them behind.
function readParts(reader: Reader): Look {
  const flags = reader.u32(), more = reader.u16(), look: Look = { format: {} }, { format } = look;
  const has = (block: number): boolean => ((flags >>> block) & 1) !== 0;
  const sets = (name: keyof typeof NO): boolean => ((flags >>> NO[name]) & 1) === 0;
  if (has(NUMBER)) {
    if (more & OWN_CODE) {
      const inner = reader.sub(Math.max(reader.u16() - 2, 0));
      format.number = readCharacters(inner, inner.u16(), inner.u8());
    } else {
      const code = builtinCode(reader.skip(1).u8());
      if (code !== undefined && sets('number')) format.number = code;
    }
  }
  if (has(FONT)) {
    const font = readFont(reader);
    if (Object.keys(font).length) format.font = font;
  }
  if (has(ALIGN)) {
    const bits = reader.u32(), change = reader.i32();
    const align: CellAlign = {
      ...(sets('horizontal') && { horizontal: HORIZONTAL[bits & 7] ?? 'general' }),
      ...(sets('wrap') && { wrap: (bits & 8) !== 0 }),
      ...(sets('vertical') && { vertical: VERTICAL[(bits >> 4) & 7] ?? 'bottom' }),
      ...(sets('justifyLastLine') && { justifyLastLine: (bits & 0x80) !== 0 }),
      ...(sets('rotation') && { rotation: readRotation((bits >> 8) & 255) ?? 0 }),
      ...(sets('indent') && { indent: change === 255 ? (bits >> 16) & 15 : Math.max(change, 0) }),
      ...(sets('shrink') && { shrink: (bits & 0x100000) !== 0 }),
      ...(sets('readingOrder') && more & KNOWS_READING_ORDER && { readingOrder: READING_ORDER[(bits >> 22) & 3] ?? 'context' }),
    };
    if (Object.keys(align).length) format.align = align;
  }
  if (has(BORDERS)) {
    const styles = reader.u32(), colors = reader.u32();
    const line = (style: number, color: number): CellBorder => {
      const name = LINES[style & 15] ?? 'none', shown = indexedColor(color & 127);
      return { style: name, ...(name !== 'none' && shown && { color: shown }) };
    };
    const down = sets('diagonalDown'), up = sets('diagonalUp');
    const borders: CellBorders = {
      ...(sets('left') && { left: line(styles, styles >>> 16) }),
      ...(sets('right') && { right: line(styles >>> 4, styles >>> 23) }),
      ...(sets('top') && { top: line(styles >>> 8, colors) }),
      ...(sets('bottom') && { bottom: line(styles >>> 12, colors >>> 7) }),
      ...((down || up) && { diagonal: line(colors >>> 21, colors >>> 14) }),
      ...(down && { diagonalDown: ((styles >>> 30) & 1) !== 0 }), ...(up && { diagonalUp: styles >>> 31 !== 0 }),
    };
    if (Object.keys(borders).length) format.borders = borders;
  }
  if (has(PATTERN)) {
    const bits = reader.u32();
    if (sets('pattern')) look.pattern = PATTERNS[(bits >> 10) & 63] ?? 'none';
    if (sets('front')) look.front = indexedColor((bits >> 16) & 127);
    if (sets('back')) look.back = indexedColor((bits >> 23) & 127);
  }
  if (has(PROTECTION)) {
    const bits = reader.u16();
    if (sets('locked')) format.locked = (bits & 1) !== 0;
    if (sets('hidden')) format.formulaHidden = (bits & 2) !== 0;
  }
  return look;
}

function readFont(reader: Reader): CellFont {
  const length = reader.u8(), names = reader.sub(NAME_ROOM);
  const name = length ? readCharacters(names, Math.min(length, 62), names.u8()) : '';
  const size = reader.i32(), styles = reader.u32(), weight = reader.u16(), script = reader.u16(), line = reader.u8();
  const family = familyOf(reader.u8()), charset = reader.u8();
  const color = reader.skip(1).u32(), noStyles = reader.skip(4).u32(), noScript = reader.u32(), noLine = reader.u32();
  const noWeight = reader.u32();
  reader.skip(14);
  const shown = color === UNSET ? undefined : indexedColor(color) ?? { auto: true as const };
  return {
    ...(name && { font: { latin: name.replace(/\0.*$/s, '') }, ...(family && { family }), ...(charset > 1 && { charset }) }),
    ...(size > 0 && { size: size / 20 }),
    ...(!noWeight && weight !== 0xffff && { bold: weight > 550 }),
    ...(!(noStyles & 2) && { italic: (styles & 2) !== 0 }),
    ...(!(noStyles & 0x80) && { strike: styles & 0x80 ? 'single' as const : 'none' as const }),
    ...(!noScript && script !== 0xffff && { script: SCRIPTS[script] ?? 'normal' }),
    ...(!noLine && line !== 0xff && { underline: 'none' as const, ...underlineOf(line) }),
    ...(shown && { color: shown }),
  };
}

// In a CF record: without additions.
export const readDifferential = (reader: Reader): CellFormat => finish(readParts(reader), true);

// With them, when there is something left (DXFN12NoCB).
export function readExtended(reader: Reader): CellFormat {
  const look = readParts(reader);
  if (reader.left >= 8) readAdditions(reader.skip(6), look);
  return finish(look, true);
}

// With its size in front, which is followed by two bytes if it is 0 (DXFN12).
export function readSized(reader: Reader): CellFormat | undefined {
  const size = reader.u32();
  if (size) return readExtended(reader.sub(size));
  reader.skip(2);
  return undefined;
}

// ---- writing ----

// The nearest place in the palette for a color, which the caller knows.
export type IndexOf = (color: NonNullable<CellFont['color']>) => number;

export function writeDifferential(out: Writer, format: CellFormat, indexOf: IndexOf): void {
  const { number, font, align, borders, fill, locked, formulaHidden } = format;
  let flags = 0xffffffff, more = 0;
  const set = (name: keyof typeof NO): void => { flags &= ~(1 << NO[name]); };
  for (const block of [NUMBER, FONT, ALIGN, BORDERS, PATTERN, PROTECTION, 21, 22, 23, 24]) flags &= ~(1 << block);
  const start = out.length, include = (block: number): void => { flags |= 1 << block; };
  out.zeros(6);
  if (number !== undefined) {
    include(NUMBER);
    set('number');
    const id = builtinId(number);
    if (id === undefined) {
      more |= OWN_CODE;
      const at = out.length;
      writeLong(out.u16(0), number);
      out.setU16(at, out.length - at);
    } else out.u8(0).u8(id);
  }
  if (font) {
    include(FONT);
    if (font.font?.latin) set('font');
    writeFont(out, font, indexOf);
  }
  if (align) {
    include(ALIGN);
    for (const name of [
      'horizontal', 'vertical', 'wrap', 'rotation', 'justifyLastLine', 'indent', 'shrink', 'readingOrder',
    ] as const) if (align[name] !== undefined) set(name);
    if (align.readingOrder !== undefined) more |= KNOWS_READING_ORDER;
    const {
      horizontal = 'general', vertical = 'bottom', wrap, justifyLastLine, rotation, indent = 0, shrink, readingOrder = 'context',
    } = align;
    out.u32(HORIZONTAL.indexOf(horizontal) | (wrap ? 8 : 0) | (VERTICAL.indexOf(vertical) << 4) | (justifyLastLine ? 0x80 : 0)
      | (rotationCode(rotation) << 8)
      | (Math.min(indent, 15) << 16) | (shrink ? 0x100000 : 0) | (READING_ORDER.indexOf(readingOrder) << 22)).u32(255);
  }
  if (borders) {
    include(BORDERS);
    const code = (line: CellBorder | undefined): number => (line ? Math.max(0, LINES.indexOf(line.style)) : 0);
    const color = (line: CellBorder | undefined): number =>
      (line && line.style !== 'none' ? indexOf(line.color ?? { auto: true }) : 0);
    for (const side of SIDES) if (borders[side]) set(side);
    if (borders.diagonalDown !== undefined) set('diagonalDown');
    if (borders.diagonalUp !== undefined) set('diagonalUp');
    const { left, right, top, bottom, diagonal } = borders;
    out.u32((code(left) | (code(right) << 4) | (code(top) << 8) | (code(bottom) << 12) | (color(left) << 16)
      | (color(right) << 23)
      | (borders.diagonalDown ? 1 << 30 : 0) | (borders.diagonalUp ? 1 << 31 : 0)) >>> 0);
    out.u32((color(top) | (color(bottom) << 7) | (color(diagonal) << 14) | (code(diagonal) << 21)) >>> 0);
  }
  if (fill) {
    include(PATTERN);
    const isGradient = fill.type === 'gradient', pattern = isGradient ? 'solid' : fill.pattern;
    const [front, back] = isGradient ? [undefined, fill.stops[0]?.color] : pattern === 'solid' ? [fill.background, fill.color]
      : [fill.color, fill.background];
    set('pattern');
    if (front) set('front');
    if (back) set('back');
    out.u32(((Math.max(0, (PATTERNS as readonly string[]).indexOf(pattern)) << 10) | ((front ? indexOf(front) : 0) << 16)
      | ((back ? indexOf(back) : 0) << 23)) >>> 0);
  }
  if (locked !== undefined || formulaHidden !== undefined) {
    include(PROTECTION);
    if (locked !== undefined) set('locked');
    if (formulaHidden !== undefined) set('hidden');
    out.u16((locked ? 1 : 0) | (formulaHidden ? 2 : 0));
  }
  out.setU32(start, flags >>> 0);
  out.setU16(start + 4, more);
}

function writeFont(out: Writer, font: CellFont, indexOf: IndexOf): void {
  const { size, bold, italic, strike, script, underline, color, family = 0, charset = 0 } = font;
  const name = font.font?.latin?.slice(0, 31) ?? '';
  const start = out.length, no = (is: unknown): number => (is === undefined ? 1 : 0);
  out.u8(name.length);
  if (name) writeCharacters(out, name);
  out.zeros(start + 1 + NAME_ROOM - out.length);
  out.u32(size === undefined ? UNSET : Math.round(size * 20)).u32((italic ? 2 : 0) | (strike && strike !== 'none' ? 0x80 : 0))
    .u16(bold ? 700 : 400);
  out.u16(Math.max(0, SCRIPTS.indexOf(script ?? 'normal'))).u8(underlineCode(font)).u8(family).u8(charset).u8(0).u32(color
    ? ('auto' in color ? AUTOMATIC : indexOf(color)) : UNSET).u32(0);
  out.u32((no(italic) && 2) | (no(strike) && 0x80)).u32(no(script)).u32(no(underline)).u32(no(bold)).u32(0).u32(UNSET).u32(UNSET)
    .u16(name ? 1 : 0);
}

export function writeExtended(out: Writer, format: CellFormat, indexOf: IndexOf): void {
  writeDifferential(out, format, indexOf);
  const at = out.length;
  out.u16(0).u16(0xffff).u16(0);
  if (!writeAdditions(out, format, true)) out.length = at;
}

export function writeSized(out: Writer, format: CellFormat | undefined, indexOf: IndexOf): void {
  const at = out.length;
  out.u32(0);
  if (!format) return void out.u16(0);
  writeExtended(out, format, indexOf);
  out.setU32(at, out.length - at - 4);
}
