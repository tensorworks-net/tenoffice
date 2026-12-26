// The records of formats, and of texts in which some characters look unlike the others.
import { entryOf, setEntries } from '../../../core/entries.ts';
import { child, elements, isElement, serialize, textContent, type XmlElement, type XmlNode } from '../../../core/package/xml.ts';
import { BUILTIN_STYLES, HORIZONTAL, LINES, PATTERNS, TABLE_PARTS } from '../../biff/look.ts';
import { phoneticsOf, phoneticXml, type Phonetics } from '../../biff/phonetics.ts';
import { readProperties, writeFormatProperties } from '../../biff/properties.ts';
import type { Reader, Writer } from '../../../core/ole/biff/bytes.ts';
import { escape, isYes, unescape } from '../../xlsx/fields.ts';
import { parseExtra } from '../../xlsx/extra.ts';
import { readDifferential, writeDifferential } from '../../xlsx/styles.ts';
import {
  add, color, content, count, custom, flags, getAttribute, guid, NONE, nullable, range, readColor, readRgb, readText,
  setAttribute, skip, text, u16, u32, u8, word, writeColor, writeRgb, writeText,
  type Book, type BitField, type Building, type Field, type Source,
} from '../fields.ts';
import { many, one, type Shape } from '../tree.ts';

// ---- fonts ----

// Yes if the child is there and does not say otherwise.
const has = ({ element }: Source, name: string): boolean => {
  const found = child(element, name);
  return found !== undefined && isYes(found.attributes['val'] ?? '1');
};
const on = (name: string): BitField => ({
  bits: 1, read: (value, { element }) => { if (value) add(element, name); }, write: (from) => (has(from, name) ? 1 : 0),
});
const UNDERLINES: Readonly<Record<number, string>> = {
  1: 'single', 2: 'double', 0x21: 'singleAccounting', 0x22: 'doubleAccounting',
};
const BOLD = 700, REGULAR = 400;

export const FONT: readonly Field[] = [
  u16('x:sz/val', { per: 20 }),
  flags(2, 1, on('x:i'), 1, on('x:strike'), on('x:outline'), on('x:shadow'), on('x:condense'), on('x:extend')),
  custom((reader, { element }) => { if (reader.u16() > 550) add(element, 'x:b'); }, (out, from) => {
    out.u16(has(from, 'x:b') ? BOLD : REGULAR);
  }),
  word('u16', 'x:vertAlign/val', ['baseline', 'superscript', 'subscript'], 'baseline'),
  custom(
    (reader, to) => { const line = UNDERLINES[reader.u8()]; if (line) setAttribute(to, 'x:u/val', line); },
    (out, from) => {
      const line = child(from.element, 'x:u')?.attributes['val'] ?? (child(from.element, 'x:u') ? 'single' : 'none');
      out.u8(Number(Object.entries(UNDERLINES).find(([, one]) => one === line)?.[0] ?? 0));
    },
  ),
  u8('x:family/val', { usual: 0 }), u8('x:charset/val', { usual: 1 }), skip(1), color('x:color'),
  word('u8', 'x:scheme/val', ['none', 'major', 'minor'], 'none'), text('x:name/val'),
];

// ---- fills and borders ----

const GRADIENT = 0x28, FRONT = '64', BACK = '65'; // the colors that a pattern has if it does not say
const EDGES = ['left', 'right', 'top', 'bottom'] as const;
const FILL: Field = custom(
  (reader, { element }) => {
    const pattern = reader.u32(), front = readColor(reader), back = readColor(reader);
    if (pattern !== GRADIENT) {
      const fill = add(element, 'x:patternFill', { patternType: PATTERNS[pattern] ?? 'none' });
      if (front && !front['auto'] && front['indexed'] !== FRONT) add(fill, 'x:fgColor', front);
      if (back && !back['auto'] && back['indexed'] !== BACK) add(fill, 'x:bgColor', back);
      return;
    }
    const isPath = reader.u32() !== 0, degree = reader.f64(), edges = EDGES.map(() => reader.f64());
    const fill = add(element, 'x:gradientFill',
      isPath ? { type: 'path', ...Object.fromEntries(EDGES.map((name, i) => [name, String(edges[i])])) }
        : { degree: String(degree) });
    for (let left = reader.u32(); left > 0; left--) {
      const shown = readColor(reader);
      add(add(fill, 'x:stop', { position: String(reader.f64()) }), 'x:color', shown);
    }
  },
  (out, { element }, book) => {
    const fill = child(element, 'x:patternFill'), gradient = child(element, 'x:gradientFill');
    const number = (name: string): number => Number(entryOf(gradient?.attributes, name) ?? 0) || 0;
    const stops = [...elements(gradient, 'x:stop')];
    const pattern = (PATTERNS as readonly string[]).indexOf(fill?.attributes['patternType'] ?? 'none');
    out.u32(gradient ? GRADIENT : Math.max(0, pattern));
    writeColor(out, child(fill, 'x:fgColor')?.attributes ?? { indexed: FRONT }, book);
    writeColor(out, child(fill, 'x:bgColor')?.attributes ?? { indexed: BACK }, book);
    out.u32(gradient?.attributes['type'] === 'path' ? 1 : 0).f64(number('degree'));
    for (const name of EDGES) out.f64(number(name));
    out.u32(stops.length);
    for (const stop of stops) {
      writeColor(out, child(stop, 'x:color')?.attributes, book).f64(Number(stop.attributes['position'] ?? 0) || 0);
    }
  },
);

const line = (name: string): Field => custom(
  (reader, { element }) => {
    const style = LINES[reader.u8()] ?? 'none', shown = readColor(reader.skip(1));
    const side = add(element, name, style === 'none' ? {} : { style });
    if (shown && style !== 'none') add(side, 'x:color', shown);
  },
  (out, { element }, book) => {
    const side = child(element, name);
    writeColor(out.u8(Math.max(0, (LINES as readonly string[]).indexOf(side?.attributes['style'] ?? 'none'))).u8(0),
      child(side, 'x:color')?.attributes, book);
  },
);

// ---- cells ----

// Which properties are the cell's own rather than its named style's. For a named style itself: which it does not have.
const APPLIED = ['applyNumberFormat', 'applyFont', 'applyAlignment', 'applyBorder', 'applyFill', 'applyProtection'] as const;
const applied = (name: string): BitField => ({
  bits: 1,
  read(value, to) {
    if (to.parent?.element.name !== 'x:cellStyleXfs') setAttribute(to, name, String(value));
    else if (value) setAttribute(to, name, '0');
  },
  write(from) {
    const given = getAttribute(from, name);
    return from.parent?.element.name === 'x:cellStyleXfs' ? (given === undefined || isYes(given) ? 0 : 1) : isYes(given) ? 1 : 0;
  },
});
const FORMAT: readonly Field[] = [
  u16('xfId', { none: 0xffff }), u16('numFmtId'), u16('fontId'), u16('fillId'), u16('borderId'),
  u8('x:alignment/textRotation', { usual: 0 }), u8('x:alignment/indent', { usual: 0 }),
  flags(2, [3, 'x:alignment/horizontal', HORIZONTAL],
    [3, 'x:alignment/vertical', ['top', 'center', 'bottom', 'justify', 'distributed'], 'bottom'], 'x:alignment/wrapText',
    'x:alignment/justifyLastLine', 'x:alignment/shrinkToFit', 1, [2, 'x:alignment/readingOrder', ['0', '1', '2']],
    '+x:protection/locked', 'x:protection/hidden', 'pivotButton', 'quotePrefix'),
  flags(2, ...APPLIED.map(applied)),
];

// A style that Excel has itself goes by a number, which is not that of the list in the attributes.
const LEVELS = 2;                          // RowLevel_1 and ColLevel_1 and so on, with the level beside them
const STYLE: Field = custom(
  (reader, to) => {
    setAttribute(to, 'xfId', String(reader.u32()));
    const bits = reader.u16(), number = reader.u8(), level = reader.u8(), name = readText(reader);
    if (bits & 1) setAttribute(to, 'builtinId', String(number));
    if (bits & 1 && number > 0 && number <= LEVELS) setAttribute(to, 'iLevel', String(level));
    if (bits & 2) setAttribute(to, 'hidden', '1');
    if (bits & 4) setAttribute(to, 'customBuiltin', '1');
    setAttribute(to, 'name', escape(name || BUILTIN_STYLES[number] || ''));
  },
  (out, from) => {
    const number = getAttribute(from, 'builtinId'), yesOf = (name: string): boolean => isYes(getAttribute(from, name));
    out.u32(Number(getAttribute(from, 'xfId') ?? 0)).u16((number === undefined ? 0 : 1) | (yesOf('hidden') ? 2 : 0)
      | (yesOf('customBuiltin') ? 4 : 0));
    out.u8(Number(number ?? 0)).u8(number === undefined ? 0 : Number(getAttribute(from, 'iLevel') ?? 0xff));
    writeText(out, unescape(getAttribute(from, 'name') ?? ''));
  },
);

// ---- what conditions and tables change ----

const LOOK: Field = custom(
  (reader, { element }) => {
    const format = readProperties(reader.skip(2), (from) => from.utf16(from.u16()));
    element.children.push(...writeDifferential(format).children);
  },
  (out, { element }) => {
    writeFormatProperties(out.u16(0), readDifferential(element), (to, value) => to.u16(value.length).utf16(value));
  },
);

const RGB: Field = custom((reader, to) => setAttribute(to, 'rgb', readRgb(reader)), (out, from) => {
  writeRgb(out, getAttribute(from, 'rgb'));
});

export const LOOKS_URI = '{46F421CA-312F-682f-3DD2-61675219B42D}';
export const LOOKS_14 = 'looks14';          // the list of looks of conditions of Excel 2010, which has no name in SpreadsheetML

export const STYLE_SHAPES: readonly Shape[] = [
  many(278, 279, 'x:styleSheet'),
  many(615, 616, 'x:numFmts', [count('x:numFmt')]),
  one(44, 'x:numFmt', [u16('numFmtId'), text('formatCode')]),
  many(611, 612, 'x:fonts', [count('x:font')]),
  one(43, 'x:font', FONT),
  many(603, 604, 'x:fills', [count('x:fill')]),
  one(45, 'x:fill', [FILL]),
  many(613, 614, 'x:borders', [count('x:border')]),
  one(46, 'x:border',
    [
      flags(1, 'diagonalDown', 'diagonalUp'), line('x:top'), line('x:bottom'), line('x:left'), line('x:right'),
      line('x:diagonal'),
    ]),
  many(626, 627, 'x:cellStyleXfs', [count('x:xf')]),
  many(617, 618, 'x:cellXfs', [count('x:xf')]),
  one(47, 'x:xf', FORMAT),
  many(619, 620, 'x:cellStyles', [count('x:cellStyle')]),
  one(48, 'x:cellStyle', [STYLE]),
  many(505, 506, 'x:dxfs', [count('x:dxf')]),
  one(507, 'x:dxf', [LOOK]),
  many(508, 509, 'x:tableStyles', [count('x:tableStyle'), nullable('defaultTableStyle'), nullable('defaultPivotStyle')]),
  many(510, 511, 'x:tableStyle', [flags(2, 1, '+pivot', '+table'), count('x:tableStyleElement'), nullable('name')]),
  one(512, 'x:tableStyleElement', [word('u32', 'type', TABLE_PARTS), u32('size', { usual: 1 }), u32('dxfId', { none: NONE })]),
  many(473, 474, 'x:colors'),
  many(565, 566, 'x:indexedColors'),       // Excel does not open a file that says how many follow, here and of the next
  one(475, 'x:rgbColor', [RGB]),
  many(569, 570, 'x:mruColors'),
  one(572, 'x:color', [
    custom((reader, { element }) => { setEntries(element.attributes, readColor(reader)); }, (out, { element }, book) => {
      writeColor(out, element.attributes, book);
    }),
  ], { inside: 'x:mruColors' }),
  many(1172, 1173, LOOKS_14, [skip(4), count('x14:dxf')], { uri: LOOKS_URI }),
  one(1171, 'x14:dxf', [skip(4), LOOK]),
];

// ---- texts ----

const RICH = 1, SOUNDS = 2;

// The font of a run is that of a cell, but for the name of its name.
const renamed = ({ children }: XmlElement, from: string, to: string): XmlNode[] =>
  children.map((node) => (isElement(node) && node.name === from ? { ...node, name: to } : node));

// A text into the element that is to hold it: x:t, or x:r for each run that has a font.
export function readRich(reader: Reader, into: Building, book: Pick<Book, 'font'>): void {
  const bits = reader.u8(), value = readText(reader);
  if (bits & RICH) {
    const starts: (readonly [at: number, font: number])[] = [];
    for (let left = reader.u32(); left > 0; left--) starts.push([reader.u16(), reader.u16()]);
    if (!starts.length || starts[0]![0] > 0) starts.unshift([0, -1]);
    starts.forEach(([at, font], i) => {
      const part = value.slice(at, starts[i + 1]?.[0] ?? value.length), look = font < 0 ? undefined : book.font(font);
      if (!part) return;
      const run = add(into, 'x:r');
      if (look) run.children.push({ name: 'x:rPr', attributes: {}, children: renamed(look, 'x:name', 'x:rFont') });
      add(run, 'x:t', {}, escape(part));
    });
    if (!into.children.length) add(into, 'x:t', {}, '');
  } else add(into, 'x:t', {}, escape(value));
  if (bits & SOUNDS) into.children.push(...elements(parseExtra(phoneticXml(readSounds(reader)))));
}

// How the text is pronounced. The specification gives each part a font and an alignment, but in files all share those at the end.
function readSounds(reader: Reader): Phonetics {
  const said = readText(reader), runs: Phonetics['runs'][number][] = [];
  for (let left = reader.u32(); left > 0; left--) runs.push([reader.u16(), reader.u16(), reader.u16()]);
  const fontId = reader.u16(), bits = reader.u16();
  return { type: bits & 3, align: (bits >> 2) & 3, text: said, runs, ...(fontId && { fontId }) };
}

function writeSounds(out: Writer, { type, align, text: said, runs, fontId = 0 }: Phonetics): void {
  writeText(out, said).u32(runs.length);
  for (const [first, over, length] of runs) out.u16(first).u16(over).u16(length);
  out.u16(fontId).u16(type | (align << 2));
}

export function writeRich(out: Writer, element: XmlElement, book: Pick<Book, 'fontIndex'>): void {
  const runs = [...elements(element, 'x:r')], starts: (readonly [at: number, font: number])[] = [];
  const phonetics =
    phoneticsOf(element.children.map((node) => (isElement(node) || 'raw' in Object(node) ? serialize(node as XmlElement) : ''))
      .join(''));
  let value = runs.length ? '' : unescape(textContent(child(element, 'x:t')));
  for (const run of runs) {
    const look = child(run, 'x:rPr');
    if (look) {
      starts.push([
        value.length, book.fontIndex({ name: 'x:font', attributes: {}, children: renamed(look, 'x:rFont', 'x:name') }),
      ]);
    } else if (starts.length) starts.push([value.length, 0]);
    value += unescape(textContent(child(run, 'x:t')));
  }
  writeText(out.u8((starts.length ? RICH : 0) | (phonetics ? SOUNDS : 0)), value);
  if (starts.length) out.u32(starts.length);
  for (const [at, font] of starts) out.u16(at).u16(font);
  if (phonetics) writeSounds(out, phonetics);
}

const RICH_TEXT: Field = custom((reader, { element }, book) => readRich(reader, element, book),
  (out, { element }, book) => writeRich(out, element, book));

export const STRING_SHAPES: readonly Shape[] = [
  many(159, 160, 'x:sst'),
  one(19, 'x:si', [RICH_TEXT]),
];

export const COMMENT_SHAPES: readonly Shape[] = [
  many(628, 629, 'x:comments'),
  many(630, 631, 'x:authors'),
  one(632, 'x:author', [content]),
  many(633, 634, 'x:commentList'),
  many(635, 636, 'x:comment', [u32('authorId'), range(), guid('xr:uid')]),
  one(637, 'x:text', [RICH_TEXT]),
];
