// Elements that are not modeled, kept as XML with the automatic styles they name, and written back with names of the file
// they go to then.
import { entryOf, setEntry } from '../entries.ts';
import { elements, isElement, parseXml, serialize, type XmlElement, type XmlNode } from '../package/xml.ts';
import type { StyleBook } from './output.ts';
import type { OdfStyles } from './styles.ts';

const FAMILIES: Readonly<Record<string, string>> = {
  'draw:style-name': 'graphic', 'presentation:style-name': 'presentation', 'draw:text-style-name': 'paragraph', 'text:style-name': 'text', 'table:style-name': 'table-cell', 'chart:style-name': 'chart',
};
const SECTIONS = /^text:(section|table-of-content|bibliography|index-title|[a-z]+-index)$/;
const PARAGRAPHS = /^text:(p|h|[a-z-]+-template|index-source-style)$/;
const familyOf = (element: XmlElement, attribute: string): string =>
  (attribute === 'text:style-name' && PARAGRAPHS.test(element.name) ? 'paragraph' : attribute === 'text:style-name' && SECTIONS.test(element.name) ? 'section'
    : attribute === 'table:style-name' && element.name !== 'table:table-cell' && element.name !== 'table:covered-table-cell' ? element.name.slice(6) : entryOf(FAMILIES, attribute)!);

// Parts of drawings that the model has no place for, and that only mean something here: areas of a picture that are links,
// what text goes around, what a picture was made from; and what a click starts.
export const KEPT_INSIDE: ReadonlySet<string> = new Set(['draw:image-map', 'draw:contour-polygon', 'draw:contour-path', 'loext:signatureline', 'loext:qrcode']);
export const PDF = 'application/pdf';
export const LISTENERS = 'office:event-listeners';

// The element, and after it the styles. They get names of their own, for those in the file change each time it is saved.
// `without`: names of elements in styles that are modeled after all.
export function keepElement(element: XmlElement, styles: OdfStyles, without: ReadonlySet<string> = NO_NAMES): string {
  const found = new Map<string, XmlElement>(), names = new Map<string, string>();
  const look = (of: XmlElement): void => {
    for (const attribute in FAMILIES) {
      const name = entryOf(of.attributes, attribute), style = name ? styles.find(familyOf(of, attribute), name) : undefined, key = `${style?.family} ${style?.name}`;
      if (!style?.automatic || found.has(key)) continue;
      const { 'style:name': _, 'style:list-style-name': __, 'style:master-page-name': ___, ...attributes } = style.element.attributes, own = `s${found.size + 1}`;
      found.set(key, { ...style.element, attributes: { 'style:name': own, ...attributes } });
      names.set(key, own);
    }
    for (const inner of elements(of)) look(inner);
  };
  look(element);
  return [renamed(mended(element), names), ...[...found.values()].map((style) => trimmed(mended(style), without))].map(serialize).join('');
}

const NO_NAMES: ReadonlySet<string> = new Set();
// White space means nothing in styles.
const trimmed = (element: XmlElement, without: ReadonlySet<string>): XmlElement =>
  ({ ...element, children: element.children.filter(isElement).filter(({ name }) => !without.has(name)).map((inner) => trimmed(inner, without)) });

// With other names for the styles that it and what is in it name; '' for those that say nothing.
function renamed(element: XmlElement, names: ReadonlyMap<string, string>): XmlElement {
  const attributes: Record<string, string> = { ...element.attributes };
  for (const attribute in FAMILIES) {
    const name = entryOf(attributes, attribute), known = name === undefined ? undefined : names.get(`${familyOf(element, attribute)} ${name}`);
    if (known) setEntry(attributes, attribute, known);
    else if (known === '') delete attributes[attribute];
  }
  return { ...element, attributes, children: element.children.map((node): XmlNode => (isElement(node) ? renamed(node, names) : node)) };
}

// What files say that the schema does not allow: old ones leave out what kind of link a link is, and LibreOffice has
// sections of no columns.
export const mended = (element: XmlElement): XmlElement => ({
  ...element, attributes: {
    ...element.attributes, ...('xlink:href' in element.attributes && !('xlink:type' in element.attributes) && !/^form:(button|image)$/.test(element.name) && { 'xlink:type': 'simple' }), ...(element.attributes['fo:column-count'] === '0' && { 'fo:column-count': '1' }),
  },
  children: element.children.map((node) => (isElement(node) ? mended(node) : node)),
});

export function parseKept(extra: string): readonly XmlElement[] {
  try {
    return parseXml(`<kept>${extra}</kept>`).children.filter(isElement);
  } catch {
    return [];
  }
}

export const restoreElement = (extra: string | undefined, book: StyleBook): XmlElement | undefined => restoreElements(extra, book)[0];

// All of them, each of which its styles follow. `isWanted` by what the element is called.
export function restoreElements(extra: string | undefined, book: StyleBook, isWanted: (name: string) => boolean = () => true): XmlElement[] {
  const groups: { readonly element: XmlElement; readonly styles: XmlElement[] }[] = [];
  for (const element of extra ? parseKept(extra) : []) {
    if (element.name === 'style:style' && groups.length) groups.at(-1)!.styles.push(element);
    else groups.push({ element, styles: [] });
  }
  return groups.filter(({ element }) => isWanted(element.name)).map(({ element, styles }) => {
    const names = new Map<string, string>();
    for (const style of styles) {
      const { 'style:name': name = '', 'style:family': family = '', 'style:parent-style-name': parent, 'style:list-style-name': _, ...more } = style.attributes;
      names.set(`${family} ${name}`, book.style(family, style.children.filter(isElement), { parent, ...more }) ?? '');
    }
    return renamed(element, names);
  });
}
