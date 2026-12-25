// Numbers of number formats in XML that is kept: of pivot tables, their data, scenarios. They mean something only beside
// the list in the file they were read from, so while it is kept such XML has the code itself, behind a bar:
// numFmtId="|0.0 %". The usual formats keep their numbers, which are the same in every file.
import { isElement, type XmlElement } from '../../core/package/xml.ts';
import { builtinId } from '../number/builtin.ts';
import { escapeInline, unescape } from './fields.ts';

export const keepCodes = (element: XmlElement, codeOf: (id: number) => string | undefined): XmlElement => mapNumbers(element, (id) => {
  const code = codeOf(Number(id)), usual = code === undefined ? Number(id) : /^general$/i.test(code) ? 0 : builtinId(code);
  return usual === undefined ? `|${escapeInline(code!)}` : String(usual);
});

export const restoreCodes = (element: XmlElement, idOf: (code: string) => number): XmlElement =>
  mapNumbers(element, (id) => (id.startsWith('|') ? String(idOf(unescape(id.slice(1)))) : id));

function mapNumbers(element: XmlElement, change: (id: string) => string): XmlElement {
  const old = element.attributes['numFmtId'], id = old === undefined || element.attributes['formatCode'] !== undefined ? old : change(old);
  let isChanged = id !== old;
  const children = element.children.map((node) => {
    const mapped = isElement(node) ? mapNumbers(node, change) : node;
    if (mapped !== node) isChanged = true;
    return mapped;
  });
  return isChanged ? { ...element, attributes: id === undefined ? element.attributes : { ...element.attributes, numFmtId: id }, children } : element;
}
