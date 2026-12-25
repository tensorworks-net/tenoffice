// What a file says beyond the model. `leftover` takes from an element what was read of it and returns what is left: the
// element again, with only the attributes and children nobody read. That is kept as `extra`, and `merge` puts it back
// into the element as it is written anew.
import { keepXml, type ReadContext, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { namespaces } from '../../core/package/namespaces.ts';
import { restoreElement } from '../../core/package/references.ts';
import { child, elements, isElement, parseXml, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';

// What was read of an element. `true` stands for all of it.
export interface Known {
  readonly attributes?: readonly string[];
  readonly children?: Readonly<Record<string, Known | true>>;
  readonly extensions?: readonly string[]; // uris, of a p:extLst or the like
}

const prefix = (name: string): string => name.slice(0, Math.max(name.indexOf(':'), 0));
// Attributes that say how to read the file, and those of namespaces that it told readers to ignore.
const isNoise = (name: string): boolean => name.startsWith('xmlns') || name.startsWith('mc:') || (name.includes(':') && !(Object.hasOwn(namespaces, prefix(name))));

export function leftover(element: XmlElement, known: Known): XmlElement | undefined {
  const attributes: Record<string, string> = {};
  for (const name in element.attributes) {
    const value = entryOf(element.attributes, name);
    if (value && !known.attributes?.includes(name) && !isNoise(name)) setEntry(attributes, name, value); // an empty one says nothing
  }
  const children: XmlNode[] = [];
  for (const node of elements(element)) {
    if (!(Object.hasOwn(namespaces, prefix(node.name)))) continue;
    if (known.extensions?.some((uri) => uri === node.attributes['uri']?.toUpperCase())) continue;
    const inner = entryOf(known.children, node.name);
    const left = inner === true ? undefined : inner ? leftover(node, inner) : node;
    if (left) children.push(left);
  }
  return children.length || Object.keys(attributes).length ? { name: element.name, attributes, children } : undefined;
}

// The same as text for an `extra`, to be spread into what is read.
export function keepLeftover(element: XmlElement, known: Known, context: ReadContext): { extra?: string } {
  const left = leftover(element, known);
  return left ? { extra: keepXml(left, context) } : {};
}

// The element with what was kept of the one by its name in the file.
export function merge(element: XmlElement, extra: string | undefined, context: WriteContext): XmlElement {
  const kept = extra ? child(parseXml(`<extra>${extra}</extra>`), element.name) : undefined;
  if (!kept) return element;
  return mergeElements(element, restoreElement(kept, context.package, context.source, (part) => context.place?.(part) ?? context.media.place(part)));
}

function mergeElements(element: XmlElement, kept: XmlElement): XmlElement {
  const children: XmlNode[] = [...element.children];
  for (const node of kept.children) {
    const at = !isElement(node) || node.name.endsWith(':ext') ? -1 : children.findIndex((other) => isElement(other) && other.name === node.name);
    if (at < 0) children.push(node);
    else children[at] = mergeElements(children[at] as XmlElement, node as XmlElement);
  }
  // What has to be written, but is empty for want of knowledge, gives way to what was kept.
  const written = Object.entries(element.attributes).filter(([name, value]) => value !== '' || !entryOf(kept.attributes, name));
  return { name: element.name, attributes: { ...kept.attributes, ...Object.fromEntries(written) }, children: inOrder(element.name, children) };
}

// The order the schema wants children in, of the elements that something may be merged into.
const ORDER: Readonly<Record<string, string>> = {
  'p:presentation': 'sldMasterIdLst notesMasterIdLst handoutMasterIdLst sldIdLst sldSz notesSz smartTags embeddedFontLst custShowLst photoAlbum custDataLst kinsoku defaultTextStyle modifyVerifier extLst',
  'p:presentationPr': 'htmlPubPr webPr prnPr showPr clrMru extLst',
  'p:showPr': 'present browse kiosk sldAll sldRg custShow penClr extLst',
  'p:cSld': 'bg spTree custDataLst controls extLst',
  'p:sld': 'cSld clrMapOvr transition timing extLst',
  'p:sldLayout': 'cSld clrMapOvr transition timing hf extLst',
  'p:sldMaster': 'cSld clrMap sldLayoutIdLst transition timing hf txStyles extLst',
  'p:notes': 'cSld clrMapOvr extLst',
  'p:notesMaster': 'cSld clrMap hf notesStyle extLst',
  'p:handoutMaster': 'cSld clrMap hf extLst',
  'p:timing': 'tnLst bldLst extLst',
  'p:cTn': 'stCondLst endCondLst endSync iterate childTnLst subTnLst',
  'p:cBhvr': 'cTn tgtEl attrNameLst',
  'p:cMediaNode': 'cTn tgtEl',
  'p:bldP': 'tmplLst',
  'p188:cm': 'pos replyLst txBody extLst',
  'p188:reply': 'txBody extLst',
};

function inOrder(name: string, children: readonly XmlNode[]): readonly XmlNode[] {
  const order = entryOf(ORDER, name)?.split(' ');
  if (!order) return children;
  // A transition stands inside of mc:AlternateContent. What the table does not have goes first, as the monikers of comments do.
  const place = (node: XmlNode): number => {
    if (!isElement(node)) return -1;
    return order.indexOf(node.name === 'mc:AlternateContent' ? 'transition' : node.name.slice(node.name.indexOf(':') + 1));
  };
  return children.toSorted((a, b) => place(a) - place(b));
}

// ---- extensions ----

export function extension(parent: XmlElement | undefined, uri: string): XmlElement | undefined {
  const list = parent?.children.find((node) => isElement(node) && node.name.endsWith(':extLst')) as XmlElement | undefined;
  for (const element of elements(list)) if (element.attributes['uri']?.toUpperCase() === uri) return element;
  return undefined;
}

export const writeExtensions = (extensions: Readonly<Record<string, XmlElement | undefined>>, name = 'p'): XmlElement | undefined => {
  const list = Object.entries(extensions).filter(([, content]) => content);
  return list.length ? xml(`${name}:extLst`, null, list.map(([uri, content]) => xml(`${name}:ext`, { uri }, content))) : undefined;
};
