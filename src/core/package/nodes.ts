// Elements of XML and the text in them: plain objects, named with the prefixes of namespaces.ts whatever their file calls
// them, so `w:p` is always a Word paragraph. What it takes to read files is in xml.ts, which also passes on all of this.
import { entryOf, setEntry } from '../entries.ts';

export interface XmlElement {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlNode[];
}

// XML that is already text, kept from a file for writing back as it was. Its prefixes are this library's.
export interface XmlRaw {
  readonly raw: string;
  readonly qualified?: boolean;          // for a fragment written within a known default namespace
  readonly prefixes?: readonly string[];   // all that are in it, where that is known: to look for them takes time
}

export type XmlNode = XmlElement | XmlRaw | string;

// ---- reading a tree ----

export const isElement = (node: XmlNode | undefined): node is XmlElement => typeof node === 'object' && 'name' in node;

// The elements in one, or those of a name. Where there is nothing else in it these are its children themselves.
export function elements(parent: XmlElement | undefined, name?: string): readonly XmlElement[] {
  if (!parent) return NO_ELEMENTS;
  const { children } = parent;
  return name === undefined ? (children.every(isElement) ? children : children.filter(isElement)) : children.filter((node): node is XmlElement => isElement(node) && node.name === name);
}
const NO_ELEMENTS: readonly XmlElement[] = [];

// The first child of that name; more names go deeper: child(r, 'w:rPr', 'w:b').
export function child(parent: XmlElement | undefined, ...names: string[]): XmlElement | undefined {
  let element = parent;
  for (const name of names) element = element && firstOf(element.children, name);
  return element;
}

function firstOf(nodes: readonly XmlNode[], name: string): XmlElement | undefined {
  for (const node of nodes) if (isElement(node) && node.name === name) return node;
  return undefined;
}

export const attribute = (element: XmlElement | undefined, name: string): string | undefined => entryOf(element?.attributes, name);

// All the text inside.
export function textContent(node: XmlNode | undefined): string {
  if (node === undefined) return '';
  if (typeof node === 'string') return node;
  if (!('children' in node) || !node.children.length) return '';
  return node.children.length === 1 ? textContent(node.children[0]) : node.children.map(textContent).join('');
}

// ---- writing ----

type Child = XmlNode | null | undefined | false | readonly Child[];
type Attributes = Readonly<Record<string, string | number | boolean | null | undefined>>;

// Builds an element: attributes that are undefined or null are left out, children too, and lists are flattened.
//   xml('w:p', { 'w:rsidR': id }, properties && xml('w:pPr', null, properties), runs.map(writeRun))
export function xml(name: string, attributes?: Attributes | null, ...children: Child[]): XmlElement {
  const kept: Record<string, string> = {};
  if (attributes) {
    for (const key in attributes) {
      const value = entryOf(attributes, key);
      if (value !== undefined && value !== null) setEntry(kept, key, value === true ? '1' : value === false ? '0' : String(value));
    }
  }
  const nodes: XmlNode[] = [];
  const add = (child: Child): void => {
    if (Array.isArray(child)) for (const inner of child as readonly Child[]) add(inner);
    else if (child || child === '') nodes.push(child as XmlNode);
  };
  children.forEach(add);
  return { name, attributes: kept, children: nodes };
}

// An element as text for a document that is written piece by piece, with that prefix left out (see `WriteXmlOptions`).
export function serializeWithin(prefix: string, node: XmlNode): string {
  const out: string[] = [];
  writeNode(node, out, `${prefix}:`, new Set());
  return out.join('');
}

// A finished subtree that can be released before its containing document
// is built. Carry the namespaces discovered on the first walk to the root.
export function fragmentWithin(prefix: string, node: XmlElement): XmlRaw {
  const out: string[] = [], used = new Set<string>();
  const qualified = writeNode(node, out, `${prefix}:`, used);
  return { raw: out.join(''), prefixes: [...used], qualified };
}

// An element as text for keeping: no declaration, and no namespaces declared but those this library does not know.
export function serialize(node: XmlNode): string {
  const out: string[] = [];
  writeNode(node, out, undefined, new Set());
  return out.join('');
}

// Attributes have no default namespace. Report any that still need the stripped prefix while
// visiting their element, so that writing a document only takes one walk of the tree.
export function writeNode(node: XmlNode, out: string[], strip: string | undefined, used: Set<string>): boolean {
  if (typeof node === 'string') {
    out.push(escapeText(node));
    return false;
  }
  if ('raw' in node) {
    if (node.prefixes) for (const prefix of node.prefixes) used.add(prefix);
    else for (const [, element, declared, attribute] of node.raw.matchAll(/<\/?([\w-]+):|\s(xmlns:[\w.-]+)\s*=|\s([\w-]+):[\w.-]+\s*=/g)) used.add((element ?? declared ?? attribute)!);
    out.push(node.raw);
    return node.qualified ?? (!!strip && node.raw.includes(strip));
  }
  const colon = node.name.indexOf(':');
  if (colon > 0) used.add(node.name.slice(0, colon));
  const name = strip && node.name.startsWith(strip) ? node.name.slice(strip.length) : node.name;
  // Only the root needs its name on its own, for writeXml to insert the namespace declarations.
  const first = out.length === 0;
  if (first) out.push(`<${name}`);
  let tag = first ? '' : `<${name}`, qualified = false;
  for (const key in node.attributes) {
    const at = key.indexOf(':');
    if (at > 0) {
      used.add(key.startsWith('xmlns') ? key : key.slice(0, at));
      if (strip && key.startsWith(strip)) qualified = true;
    }
    // A list of prefixes, which have to be declared too: Office gives up a file in which one is not.
    if (key === 'Requires' ? node.name === 'mc:Choice' : key === 'mc:Ignorable' || key === 'mc:MustUnderstand') for (const prefix of entryOf(node.attributes, key)!.split(/\s+/)) if (prefix) used.add(prefix);
    tag += ` ${key}="${escapeAttribute(entryOf(node.attributes, key)!)}"`;
  }
  if (!node.children.length) {
    out.push(`${tag}/>`);
    return qualified;
  }
  out.push(`${tag}>`);
  for (const inner of node.children) if (writeNode(inner, out, strip, used)) qualified = true;
  out.push(`</${name}>`);
  return qualified;
}

// Characters XML 1.0 has no way to say are dropped.
const FORBIDDEN = /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

const ESCAPED = /[\0-\x08\x0b-\x1f&<>\ud800-\udfff\ufffe\uffff]/; // or perhaps: few texts have any of these
export const escapeText = (text: string): string => !ESCAPED.test(text) ? text :
  text.replace(FORBIDDEN, '').replace(/[&<>\r]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&#13;'));

const SPECIAL = /[\0-\x1f&<>"\ud800-\udfff\ufffe\uffff]/;
export const escapeAttribute = (text: string): string => !SPECIAL.test(text) ? text :
  text.replace(FORBIDDEN, '').replace(/[&<>"\t\n\r]/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : `&#${c.charCodeAt(0)};`);

// ---- entities ----

// Only those that XML has itself. Office files must not define any, and one that does may mean to make gigabytes of a few
// letters, or to have something fetched: `&name;` stays what it says.
const NAMED: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export const isSpace = (code: number): boolean => code === 32 || code === 10 || code === 13 || code === 9;
const AMPERSAND = 38, SEMICOLON = 59;

export function decodeText(text: string): string {
  return expand(text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text);
}

// In attributes white space is spaces, unless it is written as a character reference.
export const decodeAttribute = (text: string): string => expand(text.replace(/\r\n|[\t\n\r]/g, ' '));

function expand(text: string): string {
  let at = text.indexOf('&'), from = 0, out = '';
  while (at >= 0) {
    let end = at + 1, code = 0;
    while (end < text.length && (code = text.charCodeAt(end)) !== SEMICOLON && code !== AMPERSAND && !isSpace(code)) end++;
    const value = code === SEMICOLON ? entity(text.slice(at + 1, end)) : undefined;
    if (value !== undefined) {
      out += text.slice(from, at) + value;
      from = end + 1;
    }
    at = text.indexOf('&', end);
  }
  return from ? out + text.slice(from) : text;
}

function entity(name: string): string | undefined {
  if (/^#(?:x[0-9a-f]+|[0-9]+)$/i.test(name)) {
    const code = Number(name.slice(1).replace(/^x/i, '0x'));
    return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  }
  return entryOf(NAMED, name);
}
