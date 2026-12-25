// XML, as office files use it. Elements are plain objects, named with the prefixes of namespaces.ts whatever the
// file calls them, so `w:p` is always a Word paragraph. `scanXml` calls back as it goes and builds nothing, for parts
// that are too large for a tree (sheets); `parseXml` builds the tree; `writeXml` turns one back into text.
import { DamagedError } from '../error.ts';
import { namespaces, prefixOf } from './namespaces.ts';

export interface XmlElement {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlNode[];
}

// XML that is already text, kept from a file for writing back as it was. Its prefixes are this library's.
export interface XmlRaw {
  readonly raw: string;
}

export type XmlNode = XmlElement | XmlRaw | string;

export class XmlError extends DamagedError {
  override name = 'XmlError';
}

export interface XmlHandler {
  open(name: string, attributes: Record<string, string>): void;
  close(name: string): void;
  text?(text: string): void;
}

interface Scope {
  readonly prefixes: ReadonlyMap<string, string>; // the file's prefix → ours
  readonly attribute: Map<string, string>;        // memo of attribute names in this scope
  readonly element: Map<string, string>;
}

const NAME_END = /[\s/>=]/g;
const NOTHING: Record<string, string> = Object.freeze({}) as Record<string, string>;

export function scanXml(source: string, handler: XmlHandler): void {
  const length = source.length;
  let scope: Scope = { prefixes: new Map([['xml', 'xml']]), attribute: new Map(), element: new Map() };
  const stack: { name: string; scope: Scope }[] = [];
  let at = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  let entities: Map<string, string> | undefined;

  while (at < length) {
    const open = source.indexOf('<', at);
    if (open !== at) {
      const text = source.slice(at, open < 0 ? length : open);
      if (stack.length) handler.text?.(decode(text, entities));
      if (open < 0) break;
    }
    const next = source.charCodeAt(open + 1);

    if (next === 47 /* / */) {
      const close = source.indexOf('>', open);
      const top = stack.pop();
      if (close < 0 || !top) throw new XmlError(`Unexpected end tag at ${open}`);
      handler.close(top.name);
      scope = top.scope;
      at = close + 1;
      continue;
    }
    if (next === 63 /* ? */) { at = after(source, '?>', open); continue; }
    if (next === 33 /* ! */) {
      if (source.startsWith('<!--', open)) { at = after(source, '-->', open); continue; }
      if (source.startsWith('<![CDATA[', open)) {
        at = after(source, ']]>', open);
        handler.text?.(source.slice(open + 9, at - 3));
        continue;
      }
      at = afterDoctype(source, open);
      entities = readEntities(source.slice(open, at));
      continue;
    }

    // A start tag: its name, its attributes, then the names in the namespaces they turn out to be in.
    NAME_END.lastIndex = open + 1;
    const found = NAME_END.exec(source);
    if (!found) throw new XmlError(`Unfinished tag at ${open}`);
    const rawName = source.slice(open + 1, found.index);
    at = found.index;
    let raw: string[] | undefined;
    let declares = false;
    let empty = false;
    for (;;) {
      let code = source.charCodeAt(at);
      while (code === 32 || code === 10 || code === 13 || code === 9) code = source.charCodeAt(++at);
      if (code === 62 /* > */) { at++; break; }
      if (code === 47 /* / */) { empty = true; at++; continue; }
      if (code !== code) throw new XmlError(`Unfinished tag at ${open}`);
      const equals = source.indexOf('=', at);
      if (equals < 0) throw new XmlError(`Bad attribute at ${at}`);
      const name = source.slice(at, equals).trimEnd();
      at = equals + 1;
      let quote = source.charCodeAt(at);
      while (quote === 32 || quote === 10 || quote === 13 || quote === 9) quote = source.charCodeAt(++at);
      if (quote !== 34 && quote !== 39) throw new XmlError(`Bad attribute at ${at}`);
      const end = source.indexOf(quote === 34 ? '"' : "'", at + 1);
      if (end < 0) throw new XmlError(`Unfinished attribute at ${at}`);
      (raw ??= []).push(name, decode(source.slice(at + 1, end), entities));
      if (name.startsWith('xmlns')) declares = true;
      at = end + 1;
    }

    const outer = scope;
    let kept: string[] | undefined; // declarations of namespaces we have no prefix for stay on the element
    if (declares && raw) {
      const prefixes = new Map(scope.prefixes);
      for (let i = 0; i < raw.length; i += 2) {
        const name = raw[i]!;
        if (name !== 'xmlns' && !name.startsWith('xmlns:')) continue;
        const theirs = name.slice(6), uri = raw[i + 1]!;
        let ours = prefixOf(uri);
        if (ours === undefined) {
          // Never let an unknown namespace pass for one of ours by its prefix.
          ours = theirs in namespaces ? `${theirs}_` : theirs;
          if (uri) (kept ??= []).push(ours ? `xmlns:${ours}` : 'xmlns', uri);
        }
        prefixes.set(theirs, ours);
      }
      scope = { prefixes, attribute: new Map(), element: new Map() };
    }
    let name = scope.element.get(rawName);
    if (name === undefined) {
      name = rename(rawName, scope.prefixes, scope.prefixes.get('') ?? '');
      scope.element.set(rawName, name);
    }
    let attributes = NOTHING;
    if (raw) {
      attributes = {};
      for (let i = 0; i < raw.length; i += 2) {
        const theirs = raw[i]!;
        if (theirs === 'xmlns' || theirs.startsWith('xmlns:')) continue;
        let ours = scope.attribute.get(theirs);
        if (ours === undefined) {
          ours = rename(theirs, scope.prefixes, '');
          scope.attribute.set(theirs, ours);
        }
        attributes[ours] = raw[i + 1]!;
      }
      if (kept) for (let i = 0; i < kept.length; i += 2) attributes[kept[i]!] = kept[i + 1]!;
    }

    handler.open(name, attributes);
    if (empty) {
      handler.close(name);
      scope = outer;
    } else stack.push({ name, scope: outer });
  }
  if (stack.length) throw new XmlError(`<${stack.at(-1)!.name}> is not closed`);
}

function rename(name: string, prefixes: ReadonlyMap<string, string>, none: string): string {
  const colon = name.indexOf(':');
  if (colon < 0) return none ? `${none}:${name}` : name;
  const prefix = prefixes.get(name.slice(0, colon));
  return prefix === undefined ? name : prefix ? `${prefix}:${name.slice(colon + 1)}` : name.slice(colon + 1);
}

function after(source: string, end: string, from: number): number {
  const at = source.indexOf(end, from);
  if (at < 0) throw new XmlError(`Unfinished markup at ${from}`);
  return at + end.length;
}

function afterDoctype(source: string, from: number): number {
  const close = source.indexOf('>', from), subset = source.indexOf('[', from);
  return subset < 0 || subset > close ? close + 1 : after(source, '>', source.indexOf(']', subset));
}

function readEntities(doctype: string): Map<string, string> {
  return new Map([...doctype.matchAll(/<!ENTITY\s+(\S+)\s+(?:"([^"]*)"|'([^']*)')\s*>/g)].map((m) => [m[1]!, m[2] ?? m[3] ?? '']));
}

const NAMED: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decode(text: string, entities?: Map<string, string>): string {
  if (text.includes('\r')) text = text.replace(/\r\n?/g, '\n');
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[^;&\s]+);/g, (whole, name: string) => {
    if (name[0] !== '#') return NAMED[name] ?? entities?.get(name) ?? whole;
    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  });
}

// The root element. Text comes back whole, whitespace included: whether it means anything is for the reader to say.
export function parseXml(source: string | Uint8Array): XmlElement {
  type Building = { name: string; attributes: Record<string, string>; children: XmlNode[] };
  let root: Building | undefined;
  let current: Building | undefined;
  const stack: Building[] = [];
  scanXml(typeof source === 'string' ? source : decodeXml(source), {
    open(name, attributes) {
      const element: Building = { name, attributes, children: [] };
      if (current) {
        current.children.push(element);
        stack.push(current);
      } else root ??= element;
      current = element;
    },
    close() {
      current = stack.pop();
    },
    text(text) {
      if (!current) return;
      const last = current.children.length - 1;
      if (typeof current.children[last] === 'string') current.children[last] += text;
      else current.children.push(text);
    },
  });
  if (!root) throw new XmlError('There is no element');
  return root;
}

// Bytes to text, by the byte order mark, else the encoding the declaration names, else UTF-8.
export function decodeXml(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data);
  if (data[0] === 0x3c && data[1] === 0) return new TextDecoder('utf-16le').decode(data);
  if (data[0] === 0 && data[1] === 0x3c) return new TextDecoder('utf-16be').decode(data);
  const head = String.fromCharCode(...data.subarray(0, 100));
  const encoding = /^[^>]*?encoding\s*=\s*["']([\w.:-]+)["']/.exec(head)?.[1]?.toLowerCase() ?? 'utf-8';
  if (encoding.startsWith('utf-16')) return new TextDecoder().decode(data); // a lie, or there would be zeros
  try {
    return new TextDecoder(encoding).decode(data);
  } catch {
    return new TextDecoder().decode(data);
  }
}

// ---- reading a tree ----

export const isElement = (node: XmlNode | undefined): node is XmlElement => typeof node === 'object' && 'name' in node;

export function* elements(parent: XmlElement | undefined, name?: string): Generator<XmlElement> {
  if (parent) for (const node of parent.children) if (isElement(node) && (name === undefined || node.name === name)) yield node;
}

// The first child of that name; more names go deeper: child(r, 'w:rPr', 'w:b').
export function child(parent: XmlElement | undefined, ...names: string[]): XmlElement | undefined {
  let element = parent;
  for (const name of names) {
    element = element?.children.find((node): node is XmlElement => isElement(node) && node.name === name);
  }
  return element;
}

export const attribute = (element: XmlElement | undefined, name: string): string | undefined => element?.attributes[name];

// All the text inside.
export function textContent(node: XmlNode | undefined): string {
  if (node === undefined) return '';
  if (typeof node === 'string') return node;
  return 'children' in node ? node.children.map(textContent).join('') : '';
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
      const value = attributes[key];
      if (value !== undefined && value !== null) kept[key] = value === true ? '1' : value === false ? '0' : String(value);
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

export interface WriteXmlOptions {
  readonly declaration?: boolean;       // <?xml …?> at the front. Default true
  readonly prefix?: string;             // written without a prefix, as `x` is in sheets
  readonly declare?: readonly string[]; // prefixes to declare even though nothing uses them (for mc:Ignorable)
}

// A document: the namespaces it uses are declared on its root.
export function writeXml(root: XmlElement, options: WriteXmlOptions = {}): string {
  const { declaration = true, prefix: bare } = options;
  const used = new Set<string>(options.declare);
  const strip = bare ? `${bare}:` : undefined;
  const out: string[] = [];
  write(root, out, strip, used);
  let xmlns = '';
  for (const prefix of used) {
    if (prefix === 'xml' || prefix === 'xmlns' || !namespaces[prefix]) continue;
    if (prefix === bare) xmlns += ` xmlns="${namespaces[prefix]}"`;
    if (prefix !== bare || attributesUse(root, prefix)) xmlns += ` xmlns:${prefix}="${namespaces[prefix]}"`;
  }
  out[0] += xmlns;
  return (declaration ? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' : '') + out.join('');
}

// Attributes never have a default namespace, so a bare prefix still has to be declared if an attribute uses it.
function attributesUse(node: XmlNode, prefix: string): boolean {
  if (typeof node === 'string') return false;
  if ('raw' in node) return node.raw.includes(`${prefix}:`);
  for (const name in node.attributes) if (name.startsWith(`${prefix}:`)) return true;
  return node.children.some((inner) => attributesUse(inner, prefix));
}

// An element as text for keeping: no declaration, and no namespaces declared but those this library does not know.
export function serialize(node: XmlNode): string {
  const out: string[] = [];
  write(node, out, undefined, new Set());
  return out.join('');
}

function write(node: XmlNode, out: string[], strip: string | undefined, used: Set<string>): void {
  if (typeof node === 'string') {
    out.push(escapeText(node));
    return;
  }
  if ('raw' in node) {
    for (const match of node.raw.matchAll(/[<\s]\/?([\w-]+):[\w.-]+/g)) used.add(match[1]!);
    out.push(node.raw);
    return;
  }
  const colon = node.name.indexOf(':');
  if (colon > 0) used.add(node.name.slice(0, colon));
  const name = strip && node.name.startsWith(strip) ? node.name.slice(strip.length) : node.name;
  out.push(`<${name}`); // on its own, so that writeXml can add the namespaces to the first
  let tag = '';
  for (const key in node.attributes) {
    const at = key.indexOf(':');
    if (at > 0) used.add(key.slice(0, at));
    tag += ` ${key}="${escapeAttribute(node.attributes[key]!)}"`;
  }
  if (!node.children.length) {
    out.push(`${tag}/>`);
    return;
  }
  out.push(`${tag}>`);
  for (const inner of node.children) write(inner, out, strip, used);
  out.push(`</${name}>`);
}

// Characters XML 1.0 has no way to say are dropped.
const FORBIDDEN = /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

export const escapeText = (text: string): string =>
  text.replace(FORBIDDEN, '').replace(/[&<>\r]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&#13;'));

export const escapeAttribute = (text: string): string =>
  text.replace(FORBIDDEN, '').replace(/[&<>"\t\n\r]/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : `&#${c.charCodeAt(0)};`);
