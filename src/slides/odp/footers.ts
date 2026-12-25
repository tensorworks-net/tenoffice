// Header, footer, date and number. The master has the shapes, with elements in them that stand for what each page says;
// here a page has shapes of its own for those it shows. What it says is in declarations that pages name.
import type { Drawing, Shape, TextField } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { formatCode } from '../../core/odf/data-styles.ts';
import { fieldOfCode } from '../../core/odf/date-fields.ts';
import type { OdfStyle, OdfStyles } from '../../core/odf/styles.ts';
import type { Attributes } from '../../core/odf/values.ts';
import { elements, isElement, textContent, type XmlElement } from '../../core/package/xml.ts';
import type { RichText } from '../../core/text/text.ts';
import { EDGES, type Edge } from './arrangements.ts';

// What the declarations say, by kind and name
export type Declarations = ReadonlyMap<string, string | TextField>;

const DECLARED: Readonly<Record<string, Edge>> = { 'presentation:header-decl': 'header', 'presentation:footer-decl': 'footer', 'presentation:date-time-decl': 'date' };
const STANDS: Readonly<Record<string, Edge>> = { 'presentation:header': 'header', 'presentation:footer': 'footer', 'presentation:date-time': 'date' };
const USE: Readonly<Record<string, string>> = { header: 'presentation:use-header-name', footer: 'presentation:use-footer-name', date: 'presentation:use-date-time-name' };
// The number alone is not shown unless a page says so.
const SHOWN: Readonly<Record<Edge, readonly [string, boolean]>> = {
  header: ['presentation:display-header', true], footer: ['presentation:display-footer', true], date: ['presentation:display-date-time', true], slideNumber: ['presentation:display-page-number', false],
};

export function readDeclarations(body: XmlElement, styles: OdfStyles): Declarations {
  const found = new Map<string, string | TextField>();
  for (const element of elements(body)) {
    const kind = entryOf(DECLARED, element.name), { attributes } = element, text = textContent(element);
    if (!kind) continue;
    const isToday = kind === 'date' && attributes['presentation:source'] === 'current-date';
    found.set(`${kind} ${attributes['presentation:name'] ?? ''}`, isToday ? { type: 'field', field: fieldOfCode(formatCode(attributes['style:data-style-name'], styles)), text } : text);
  }
  return found;
}

// The kind of footer that a shape without a class is by what is in it.
export function edgeIn(element: XmlElement): Edge | undefined {
  for (const inner of elements(element)) {
    const found = entryOf(STANDS, inner.name) ?? edgeIn(inner);
    if (found) return found;
  }
  return undefined;
}

// In a master they stand for nothing yet.
export const inMaster = ({ name }: XmlElement): string | TextField | undefined => (name === 'presentation:date-time' ? { type: 'field', field: 'datetime1', text: '' } : entryOf(STANDS, name) ? '' : undefined);

// The shapes of a master for them, and how their text is read.
export interface Patterns {
  readonly shapes: ReadonlyMap<Edge, { readonly element: XmlElement; readonly drawing: Drawing }>;
  readonly text: (edge: Edge, fields: (element: XmlElement) => string | TextField | undefined) => RichText;
}

// The shapes for a page that shows them, with the text of the master's and what the page says in it.
export function* readFooters(page: XmlElement, look: Attributes, declarations: Declarations, { shapes, text }: Patterns, newId: () => string, indexed = true): Generator<Shape> {
  for (const [edge, { element, drawing }] of shapes) {
    const [attribute, usual] = SHOWN[edge], isShown = entryOf(look, attribute) === undefined ? usual : entryOf(look, attribute) === 'true';
    const said = USE[edge] && entryOf(page.attributes, USE[edge]) !== undefined ? declarations.get(`${edge} ${entryOf(page.attributes, USE[edge])}`) : undefined;
    // A master may say all of it itself, and leave nothing to the pages.
    if (!isShown || (edge !== 'slideNumber' && !said && !ownText(element).trim())) continue;
    yield {
      type: 'shape', id: newId(), ...(drawing.name && { name: drawing.name }), placeholder: { type: edge, ...(indexed && { index: EDGES[edge] }) },
      text: text(edge, ({ name }) => (entryOf(STANDS, name) === edge ? said ?? '' : entryOf(STANDS, name) ? '' : undefined)), body: {},
    };
  }
}

const ownText = (element: XmlElement): string => element.children.map((node) => (typeof node === 'string' ? node : !isElement(node) || entryOf(STANDS, node.name) ? '' : ownText(node))).join('');

// How a page looks, and what of its master it shows.
export const pageLook = (element: XmlElement, styles: OdfStyles): { readonly style: OdfStyle | undefined; readonly look: Attributes } => {
  const style = styles.find('drawing-page', element.attributes['draw:style-name']);
  return { style, look: styles.attributes(style, 'style:drawing-page-properties', 'drawing-page') };
};
