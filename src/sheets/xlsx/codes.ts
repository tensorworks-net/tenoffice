// Numbers of number formats and of fonts in XML that is kept. They mean something only beside the lists in the file they
// were read from, so while it is kept such XML has what they stand for. Of a number format, in pivot tables, their data and
// scenarios, that is the code behind a bar: numFmtId="|0.0 %". The usual ones keep their numbers, which are the same in
// every file. Of the font of readings above characters (x:phoneticPr) it is a child: x:font.
import { child, elements, isElement, type XmlElement } from '../../core/package/xml.ts';
import type { CellFont } from '../model.ts';
import { builtinId } from '../number/builtin.ts';
import { escapeInline, unescape } from './fields.ts';
import { readFont, writeFont } from './font.ts';

export const keepCodes = (element: XmlElement, codeOf: (id: number) => string | undefined): XmlElement =>
  mapNumbers(element, (id) => {
    const code = codeOf(Number(id)),
      usual = code === undefined ? Number(id) : /^general$/i.test(code) ? 0 : builtinId(code);
    return usual === undefined ? `|${escapeInline(code!)}` : String(usual);
  });

export const restoreCodes = (element: XmlElement, idOf: (code: string) => number): XmlElement =>
  mapNumbers(element, (id) => (id.startsWith('|') ? String(idOf(unescape(id.slice(1)))) : id));

function mapNumbers(element: XmlElement, change: (id: string) => string): XmlElement {
  const old = element.attributes['numFmtId'],
    id = old === undefined || element.attributes['formatCode'] !== undefined ? old : change(old);
  let isChanged = id !== old;
  const children = element.children.map((node) => {
    const mapped = isElement(node) ? mapNumbers(node, change) : node;
    if (mapped !== node) isChanged = true;
    return mapped;
  });
  return isChanged
    ? { ...element, attributes: id === undefined ? element.attributes : { ...element.attributes, numFmtId: id }, children }
    : element;
}

// The fonts of the readings that an element has.
export function keepFonts(element: XmlElement, fontOf: (id: number) => CellFont | undefined): XmlElement {
  return mapReadings(element, (reading) => {
    const { fontId = '0', ...attributes } = reading.attributes, font = fontOf(Number(fontId));
    return font
      ? { ...reading, attributes, children: [writeFont(font)] }
      : { ...reading, attributes: { fontId: '0', ...attributes } };
  });
}
export const restoreFonts = (element: XmlElement, idOf: (font: CellFont) => number): XmlElement =>
  mapReadings(element, (reading) => {
    const font = child(reading, 'x:font');
    return font
      ? { ...reading, attributes: { fontId: String(idOf(readFont(font))), ...reading.attributes }, children: [] }
      : reading;
  });

const mapReadings = (element: XmlElement, change: (reading: XmlElement) => XmlElement): XmlElement =>
  [...elements(element, 'x:phoneticPr')].length
    ? {
        ...element,
        children: element.children.map((node) => (isElement(node) && node.name === 'x:phoneticPr' ? change(node) : node)),
      }
    : element;
