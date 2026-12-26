// What a file says beyond the model. `leftover` gives an element with only the attributes and children that nobody read,
// which is kept as `extra`; `merge` puts it back into the element as it is written anew.
import { entryOf, setEntry } from '../../core/entries.ts';
import { namespaces } from '../../core/package/namespaces.ts';
import { child, elements, isElement, parseXml, serialize, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';

// What was read of an element. `true` stands for all of it.
export interface Known {
  readonly attributes?: readonly string[];
  readonly children?: Readonly<Record<string, Known | true>>;
  readonly extensions?: readonly string[]; // uris of its x:extLst
}

// Marks of revisions and of how text lies on Excel's screen: they mean nothing once the file is written anew.
const USELESS = /^(?:xr\d*|x14ac|x16r2|mc|xmlns|xml)(?::|$)/;
export const isUnknown = (name: string): boolean =>
  name.includes(':') && !Object.hasOwn(namespaces, name.slice(0, name.indexOf(':')));

export function leftover(element: XmlElement | undefined, known: Known): XmlElement | undefined {
  if (!element) return undefined;
  const attributes: Record<string, string> = {}, children: XmlNode[] = [];
  for (const [name, value] of Object.entries(element.attributes)) {
    if (!known.attributes?.includes(name) && !USELESS.test(name) && !isUnknown(name)) setEntry(attributes, name, value);
  }
  for (const node of elements(element)) {
    const inner = entryOf(known.children, node.name);
    const left =
      inner === true || isUnknown(node.name) || (USELESS.test(node.name) && node.name !== 'mc:AlternateContent')
        ? undefined
        : node.name === 'x:extLst'
          ? withoutExtensions(node, known.extensions ?? [])
          : inner
            ? leftover(node, inner)
            : tidy(node);
    if (left) children.push(left);
  }
  return children.length || Object.keys(attributes).length ? { name: element.name, attributes, children } : undefined;
}

function withoutExtensions(list: XmlElement, known: readonly string[]): XmlElement | undefined {
  const names = new Set(known.map((uri) => uri.toUpperCase()));
  const children = [...elements(list)]
    .filter(({ attributes }) => !names.has(attributes['uri']?.toUpperCase() ?? ''))
    .map(tidy);
  return children.length ? { ...list, children } : undefined;
}

// Without the white space that some programs put between elements.
export function tidy(element: XmlElement): XmlElement {
  if (!element.children.some(isElement)) return element;
  return {
    ...element,
    children: element.children
      .filter((node) => typeof node !== 'string' || node.trim())
      .map((node) => (isElement(node) ? tidy(node) : node)),
  };
}

export const keepText = (element: XmlElement | undefined): { extra?: string } => (element ? { extra: serialize(element) } : {});

// ---- and back ----

export const parseExtra = (extra: string | undefined): XmlElement | undefined =>
  extra ? parseXml(`<extra>${extra}</extra>`) : undefined;

// `extra` may hold more elements than one; the one with this element's name is meant.
export function mergeExtra(element: XmlElement, extra: string | XmlElement | undefined): XmlElement {
  const kept = child(typeof extra === 'string' ? parseExtra(extra) : extra, element.name);
  return kept ? merge(element, kept) : element;
}

function merge(element: XmlElement, kept: XmlElement): XmlElement {
  const children: XmlNode[] = [...element.children];
  for (const node of kept.children) {
    const at =
      !isElement(node) || node.name === 'x:ext'
        ? -1
        : children.findIndex((other) => isElement(other) && other.name === node.name);
    if (at < 0) children.push(node);
    else children[at] = merge(children[at] as XmlElement, node as XmlElement);
  }
  const order = entryOf(ORDER, element.name);
  return {
    name: element.name,
    attributes: { ...kept.attributes, ...element.attributes },
    children: order ? inOrder(children, order) : children,
  };
}

// The order of a schema: what it does not name goes where it stood, behind what it does.
export function inOrder(nodes: readonly XmlNode[], order: readonly string[]): XmlNode[] {
  const place = (node: XmlNode): number =>
    isElement(node) ? order.indexOf(node.name === 'mc:AlternateContent' ? standsFor(node) : node.name) + 1 || order.length : 0;
  return nodes.toSorted((a, b) => place(a) - place(b));
}

// Controls and embedded objects stand in an mc:AlternateContent.
function standsFor(alternates: XmlElement): string {
  for (const choice of elements(alternates)) for (const { name } of elements(choice)) return name;
  return '';
}

const names = (list: string): readonly string[] => list.split(' ').map((name) => `x:${name}`);

// The children of the elements that something may be merged into.
export const ORDER: Readonly<Record<string, readonly string[]>> = {
  'x:workbook': names(
    'fileVersion fileSharing workbookPr workbookProtection bookViews sheets functionGroups externalReferences definedNames calcPr oleSize ' +
      'customWorkbookViews pivotCaches smartTagPr smartTagTypes webPublishing fileRecoveryPr webPublishObjects extLst',
  ),
  'x:styleSheet': names('numFmts fonts fills borders cellStyleXfs cellXfs cellStyles dxfs tableStyles colors extLst'),
  'x:colors': names('indexedColors mruColors'),
  'x:worksheet': names(
    'sheetPr dimension sheetViews sheetFormatPr cols sheetData sheetCalcPr sheetProtection protectedRanges scenarios autoFilter ' +
      'sortState dataConsolidate customSheetViews mergeCells phoneticPr conditionalFormatting dataValidations hyperlinks ' +
      'printOptions pageMargins pageSetup headerFooter rowBreaks colBreaks customProperties cellWatches ignoredErrors smartTags ' +
      'drawing legacyDrawing legacyDrawingHF drawingHF picture oleObjects controls webPublishItems tableParts extLst',
  ),
  'x:chartsheet': names(
    'sheetPr sheetViews sheetProtection customSheetViews pageMargins pageSetup headerFooter drawing legacyDrawing legacyDrawingHF ' +
      'drawingHF picture webPublishItems extLst',
  ),
  'x:dialogsheet': names(
    'sheetPr sheetViews sheetFormatPr sheetProtection customSheetViews printOptions pageMargins pageSetup headerFooter drawing ' +
      'legacyDrawing legacyDrawingHF drawingHF oleObjects controls extLst',
  ),
  'x:sheetPr': names('tabColor outlinePr pageSetUpPr'),
  'x:table': names('autoFilter sortState tableColumns tableStyleInfo extLst'),
  'x:tableColumn': names('calculatedColumnFormula totalsRowFormula xmlColumnPr extLst'),
  'xm:macrosheet': names(
    'sheetPr dimension sheetViews sheetFormatPr cols sheetData sheetProtection autoFilter sortState dataConsolidate customSheetViews ' +
      'phoneticPr conditionalFormatting printOptions pageMargins pageSetup headerFooter rowBreaks colBreaks customProperties drawing ' +
      'legacyDrawing legacyDrawingHF drawingHF picture oleObjects extLst',
  ),
};

export const sorted = (element: XmlElement): XmlElement => ({
  ...element,
  children: inOrder(element.children, entryOf(ORDER, element.name) ?? []),
});

// ---- extensions ----

// Their names are written as Office writes them. It does not open a workbook with some of them in other letters, but files of
// other programs have them.

export function extension(parent: XmlElement | undefined, uri: string): XmlElement | undefined {
  for (const element of elements(child(parent, 'x:extLst'), 'x:ext'))
    if (element.attributes['uri']?.toUpperCase() === uri.toUpperCase()) return element;
  return undefined;
}

export function writeExtensions(
  list: readonly (readonly [uri: string, content: XmlElement | false | undefined])[],
): XmlElement | undefined {
  const own = list.filter(([, content]) => content);
  return own.length
    ? xml(
        'x:extLst', null,
        own.map(([uri, content]) => xml('x:ext', { uri }, content)),
      )
    : undefined;
}
