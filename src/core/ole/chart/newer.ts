// What Excel 2007 and later say beside the records of a chart, which know only the colors of the palette and four widths of
// lines: how each part looks and its text does, in DrawingML. It stands in place of the records, and where it is empty, the
// look is an automatic one of today. (Older versions keep it as it was while they change the records.)
import { look, readRich, textLook } from '../../chart/chartml/looks.ts';
import type { ChartLook, MarkerSymbol, TextLook } from '../../chart/model.ts';
import { MediaReader, type ReadContext } from '../../drawing/ooxml/context.ts';
import { Package } from '../../package/opc.ts';
import { child, isElement, parseXml, textContent, XmlError, type XmlElement } from '../../package/xml.ts';
import type { RichText } from '../../text/text.ts';
import type { Reader } from '../biff/bytes.ts';
import type { Records } from '../biff/records.ts';
import { allInside, C, inside, type Node } from './records.ts';

const HEADER = 12, EXCEL_2007 = 4;

// Whether that counts: `records` is on the BOF of the chart, which says who saved the file last.
export function savedByNewer(records: Records): boolean {
  const reader = records.reader();
  return reader.left >= 16 && ((reader.skip(12).u32() >> 8) & 15) >= EXCEL_2007;
}

// There is no package around such pieces of XML, so that a picture they name is only in the records.
export function piecesOf(): ReadContext {
  const nowhere = new Package();
  return { package: nowhere, source: '/', media: new MediaReader(nowhere) };
}

// Whose look it is, of those there may be in one node: with an axis its lines, with a plot its own, with a series its markers.
export const AXIS_LOOKS = { line: 0, majorGridlines: 1, minorGridlines: 2, wall: 3 } as const;
export const PLOT_LOOKS = { dropLines: 0, highLowLines: 1, leaderLines: 2, seriesLines: 3 } as const;
export const MARKER = 1;

// Empty, or the element there. Nothing if there is no such record or none that makes sense.
function xmlIn(reader: Reader): XmlElement | 'empty' | undefined {
  const size = reader.left >= 4 ? reader.u32() : 0;
  if (!size) return 'empty';
  try {
    return parseXml(reader.bytes(Math.min(size, reader.left)));
  } catch (error) {
    if (error instanceof XmlError) return undefined;
    throw error;
  }
}

const parentOf = (element: XmlElement, name: string): XmlElement => ({ name: 'c:part', attributes: {}, children: [{ ...element, name }] });

// `fill` is what the records say.
export function newerLook(
  node: Node | undefined, context: ReadContext | undefined, of = 0, fill?: ChartLook['fill'],
): ChartLook | undefined {
  const found = context && allInside(node, C.ShapePropsStream).find((one) => one.data().skip(HEADER).u16() === of);
  const xml = found && xmlIn(found.data().skip(HEADER + 8)), into: ChartLook = {};
  if (!context || !xml) return undefined;
  if (xml === 'empty') return into;
  look().read(parentOf(xml, 'c:spPr'), into, context);
  return fill && child(xml, 'a:blipFill') ? { ...into, fill } : into;
}

export function newerText(node: Node | undefined, context: ReadContext | undefined): TextLook | undefined {
  const found = context && inside(node, C.TextPropsStream), xml = found && xmlIn(found.data().skip(HEADER + 4)), into: TextLook = {};
  if (!context || !xml) return undefined;
  if (xml !== 'empty') textLook().read(parentOf(xml, 'c:txPr'), into, context);
  return into;
}

// Of a text of its own, which is not there but for its length: each letter is an x.
export function newerRich(
  node: Node | undefined, context: ReadContext | undefined, text: string,
): (TextLook & { readonly text: RichText }) | undefined {
  const found = context && inside(node, C.RichTextStream), xml = found && xmlIn(found.data().skip(HEADER + 4));
  if (!context || !xml || xml === 'empty') return undefined;
  let at = 0;
  const filled = (element: XmlElement): XmlElement => {
    const from = at;
    if (element.name === 'a:t') return { ...element, children: [text.slice(from, at += textContent(element).length)] };
    const children = element.children.map((one) => (isElement(one) ? filled(one) : one));
    if (element.name === 'a:br' || element.name === 'a:p') at++;
    return { ...element, children };
  };
  const full = filled(xml);
  return at - 1 === text.length ? readRich(full, context) : undefined; // behind the last paragraph there is no break
}

// ---- single properties ----

export const PROPERTIES = {
  logBase: 0, style: 0x03, symbol: 0x22, singleLevel: 0x2e, overlay: 0x2f, perspective: 0x4d, isPerspective: 0x50, max: 0x55, min: 0x56,
  labelsHigh: 0x5c, automaticHeight: 0x65,
} as const;
// Of a marker, by what stands for them.
export const NEWER_SYMBOLS: Readonly<Record<number, MarkerSymbol>> = {
  0x23: 'none', 0x24: 'diamond', 0x25: 'square', 0x26: 'triangle', 0x27: 'x', 0x28: 'star', 0x29: 'dot', 0x2a: 'dash', 0x2b: 'circle',
  0x2c: 'plus', 0x2d: 'auto',
};
// By the type of their value, how many bytes it has at least: none (where some begin, or end), a switch, a number, a whole one,
// letters, a choice.
const VALUES: readonly (readonly [size: number, read: (reader: Reader) => number])[] = [
  [0, () => NaN], [0, () => NaN], [2, (reader) => reader.u16() & 1], [12, (reader) => reader.skip(4).f64()], [4, (reader) => reader.u32()],
  [4, (reader) => reader.skip(Math.min(reader.u32() * 2, reader.left)).left], [2, (reader) => reader.u16()],
];

// What the records before them have no place for, by number. What is behind one of an unknown type is left out, and so are the
// four bytes that Excel writes after the last.
export function newerProperties(node: Node | undefined, context: ReadContext | undefined): ReadonlyMap<number, number> {
  const found = new Map<number, number>();
  for (const one of context ? allInside(node, C.CrtMlFrt) : []) {
    const reader = one.data();
    if (reader.left < HEADER + 4) continue;
    const length = reader.skip(HEADER).u32(), behind = reader.left - length;
    while (reader.left - behind >= 4 && reader.left >= 4) {
      const value = VALUES[reader.u8()], number = reader.skip(1).u16();
      if (!value || reader.left < value[0]) break;
      const read = value[1](reader);
      if (!Number.isNaN(read)) found.set(number, read);
    }
  }
  return found;
}
