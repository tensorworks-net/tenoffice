// XML, as office files use it. Elements are plain objects, named with the prefixes of namespaces.ts whatever the
// file calls them, so `w:p` is always a Word paragraph. `scanXml` calls back as it goes and builds nothing, for parts
// that are too large for a tree (sheets); `parseXml` builds the tree; `writeXml` turns one back into text.
import { entryOf, setEntry } from '../entries.ts';
import { DamagedError, DocumentError } from '../error.ts';
import { limit } from '../limits.ts';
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
  // Called where a tag begins, for a handler that knows a form in which most of a large document is written, and takes that
  // out of the text by itself. Gives where it ends, or `at` for the scanner to go on. A name without a prefix is one of
  // `namespace` there.
  take?(source: string, at: number, namespace: string | undefined): number;
}

const TAB = 9, NEWLINE = 10, RETURN = 13, SPACE = 32, BANG = 33, QUOTE = 34, AMPERSAND = 38, APOSTROPHE = 39, SLASH = 47,
  SEMICOLON = 59, LESS = 60, EQUALS = 61, GREATER = 62, QUESTION = 63;

const isSpace = (code: number): boolean => code === SPACE || code === NEWLINE || code === RETURN || code === TAB;

// Calls back for each tag and text of a document, until its root element ends. Large sheets are read with this, so it
// looks at every character once, and takes names out of a table instead of the source. That end tags have the right name
// is not checked.
//
// The document may come in pieces that are cut anywhere (see `decodePieces`), which changes nothing in what is called back.
// What is read is a text or tag that is known to be there as a whole: up to the last < there is so far. Should a tag turn
// out to go on nevertheless, as one with a < in quotes may, it is begun anew with the next piece behind it.
export function scanXml(document: string | Iterable<string>, handler: XmlHandler): void {
  const pieces = new Pieces(typeof document === 'string' ? [document] : document);
  const open: Name[] = [], outer: Scope[] = []; // the elements around, and the scope around each of them
  let scope = new Scope(new Map([['xml', 'xml']]));
  const deepest = limit('depth');          // functions that go down a tree by calling themselves need an end, too
  let source = '', length = 0, whole = 0, at = 0;

  for (;;) {
    if (at >= whole) {
      if (pieces.isEnd) break;
      source = pieces.behind(source.slice(at));
      ({ length } = source);
      whole = pieces.isEnd ? length : source.lastIndexOf('<');
      at = 0;
      continue;
    }
    const textStart = at;
    let coded = false, code = 0;
    for (; at < length && (code = source.charCodeAt(at)) !== LESS; at++) if (code === AMPERSAND || code === RETURN) coded = true;
    if (at > textStart && open.length) {
      const text = source.slice(textStart, at);
      handler.text?.(coded ? decodeText(text) : text);
    }
    if (at >= whole) continue;

    const tag = at, next = source.charCodeAt(at + 1);
    if (next === SLASH) {
      const name = open.at(-1);
      if (name === undefined) throw new XmlError(`Unexpected end tag at ${pieces.before + tag}`);
      at += 2 + name.raw.length; // it is the same name, or else whatever it is
      if (source.charCodeAt(at) !== GREATER) at = source.indexOf('>', tag);
      if (at < 0 && !pieces.isEnd) { at = whole = tag; continue; }
      at = at < 0 ? length : at + 1; // some files lack the very last character
      open.pop();
      handler.close(name.element);
      if (!open.length) return;
      scope = outer.pop()!;
      continue;
    }
    if (next === QUESTION || next === BANG) {
      at = afterMarkup(source, tag);
      if (at < 0) {
        if (pieces.isEnd) throw new XmlError(`Unfinished markup at ${pieces.before + tag}`);
        at = whole = tag;
      } else if (source.startsWith('<![CDATA[', tag)) {
        if (open.length) handler.text?.(source.slice(tag + 9, at - 3).replace(/\r\n?/g, '\n'));
      }
      continue;
    }

    if (handler.take) {
      at = handler.take(source, tag, scope.prefixes.get(''));
      if (at > tag) continue;
    }

    // A start tag: a name, then attributes.
    let hash = 0;
    for (at++; at < length && !isSpace(code = source.charCodeAt(at)) && code !== GREATER && code !== SLASH; at++) hash = (Math.imul(hash, 31) + code) | 0;
    const nameEnd = at, nameHash = hash, around = scope;
    let attributes = NOTHING, declared = false, empty = false, problem = '';
    for (;;) {
      while (isSpace(code = source.charCodeAt(at))) at++;
      if (code === GREATER) { at++; break; }
      if (code === SLASH) { empty = true; at++; continue; }

      const start = at;
      for (hash = 0; at < length && (code = source.charCodeAt(at)) !== EQUALS && !isSpace(code) && code !== GREATER; at++) hash = (Math.imul(hash, 31) + code) | 0;
      const name = scope.name(source, start, at, hash);
      if (name.declares && !declared) {
        // The names of this tag are in the namespaces it declares, wherever in it that is. Start over with those.
        scope = declareNamespaces(source, nameEnd, scope);
        attributes = scope.unknown ? { ...scope.unknown } : NOTHING;
        declared = true;
        at = nameEnd;
        continue;
      }
      while (isSpace(code)) code = source.charCodeAt(++at);
      if (code !== EQUALS) { problem = at < length ? 'Bad attribute' : 'Unfinished tag'; break; }
      do code = source.charCodeAt(++at); while (isSpace(code));
      if (code !== QUOTE && code !== APOSTROPHE) { problem = 'Bad attribute'; break; }
      const quote = code, valueStart = ++at;
      for (coded = false; at < length && (code = source.charCodeAt(at)) !== quote; at++) if (code === AMPERSAND || code < SPACE) coded = true;
      if (at >= length) { problem = 'Unfinished attribute'; break; }
      if (!name.declares) {
        const text = source.slice(valueStart, at), value = coded ? decodeAttribute(text) : text;
        if (attributes === NOTHING) attributes = {};
        setEntry(attributes, name.attribute, name.lists ? scope.prefixesOf(value) : value);
      }
      at++;
    }
    if (problem) {
      if (at < length || pieces.isEnd) throw new XmlError(`${problem} at ${pieces.before + Math.min(at, length)}`);
      at = whole = tag;
      scope = around;
      continue;
    }

    const name = scope.name(source, tag + 1, nameEnd, nameHash);
    handler.open(name.element, attributes);
    if (empty) {
      handler.close(name.element);
      if (!open.length) return;
      scope = around;
      continue;
    }
    if (open.push(name) > deepest) throw new XmlError(`Elements are nested too deep at ${pieces.before + tag}`);
    outer.push(around);
  }
  if (open.length) throw new XmlError(`<${open.at(-1)!.element}> is not closed`);
}

// The document as far as it is needed.
class Pieces {
  isEnd = false;
  before = 0;                              // how much has gone by
  readonly #pieces: Iterator<string>;
  #length = 0;

  constructor(pieces: Iterable<string>) {
    this.#pieces = pieces[Symbol.iterator]();
  }

  // What is left, with more behind it: at least as much again, so that what is long is not gone through many times.
  behind(left: string): string {
    const parts = [left];
    let { length } = left;
    while (!this.isEnd && length <= 2 * left.length) {
      const { value, done } = this.#pieces.next();
      if (done) this.isEnd = true;
      else {
        parts.push(value);
        length += value.length;
      }
    }
    this.before += this.#length - left.length;
    this.#length = length;
    return parts.join('');                 // which gives a string that is in one place, as + does not
  }
}

// A copy of a text, which else may hold on to all that it was cut out of.
export const own = (text: string): string => (text.length > 12 ? ` ${text}`.slice(1) : text);

const NOTHING: Record<string, string> = Object.freeze({}) as Record<string, string>;

// A name in a file, and what it is here.
interface Name {
  readonly raw: string;
  readonly declares: boolean;  // xmlns, xmlns:x
  readonly element: string;    // of an element, which may be in the default namespace
  readonly attribute: string;  // of an attribute, which is in none if it has no prefix
  readonly lists: boolean;     // the value of the attribute is a list of prefixes
}

// The namespaces that are declared in some place, by the file's prefixes for them.
class Scope {
  readonly prefixes: ReadonlyMap<string, string>;          // the file's prefix → ours
  readonly unknown: Record<string, string> | undefined;    // declarations of others, which stay on the element
  readonly #names: (Name | undefined)[] = [];              // those seen last, by a hash

  constructor(prefixes: ReadonlyMap<string, string>, unknown?: Record<string, string>) {
    this.prefixes = prefixes;
    this.unknown = unknown;
  }

  name(source: string, start: number, end: number, hash: number): Name {
    const slot = (hash ^ (hash >>> 8)) & 255, known = this.#names[slot];
    if (known && known.raw.length === end - start && isAt(source, known.raw, start)) return known;
    const raw = own(source.slice(start, end));
    const element = this.#rename(raw, this.prefixes.get('') ?? ''), attribute = this.#rename(raw, '');
    const lists = attribute === 'Requires' || attribute === 'mc:Ignorable' || attribute === 'mc:MustUnderstand';
    return (this.#names[slot] = { raw, declares: raw === 'xmlns' || raw.startsWith('xmlns:'), element, attribute, lists });
  }

  prefixesOf(list: string): string {
    return list.split(/\s+/).filter(Boolean).map((prefix) => this.prefixes.get(prefix) ?? prefix).join(' ');
  }

  #rename(name: string, none: string): string {
    const colon = name.indexOf(':');
    if (colon < 0) return none ? `${none}:${name}` : name;
    const prefix = this.prefixes.get(name.slice(0, colon));
    return prefix === undefined ? name : prefix ? `${prefix}:${name.slice(colon + 1)}` : name.slice(colon + 1);
  }
}

// Names are short: this is quicker than startsWith.
function isAt(source: string, name: string, start: number): boolean {
  for (let i = 0; i < name.length; i++) if (source.charCodeAt(start + i) !== name.charCodeAt(i)) return false;
  return true;
}

// Each element that declares one gets a list of its own, so a long list would be copied without end.
const MOST_PREFIXES = 1000;

// The scope inside a tag whose attributes begin at `at`.
function declareNamespaces(source: string, at: number, around: Scope): Scope {
  const prefixes = new Map(around.prefixes), unknown: Record<string, string> = {};
  const attribute = /[\s/]*([^\s=>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  attribute.lastIndex = at;
  for (let match; (match = attribute.exec(source)); ) {
    const [, name = '', double, single] = match;
    if (name !== 'xmlns' && !name.startsWith('xmlns:')) continue;
    const theirs = name.slice(6), uri = decodeAttribute(double ?? single ?? '').trim();
    let ours = prefixOf(uri);
    if (ours === undefined) {
      ours = Object.hasOwn(namespaces, theirs) ? `${theirs}_` : theirs; // never let an unknown namespace pass for one of ours
      // That there is no namespace has to be said where one that is unknown would be the default.
      if (uri || (!theirs && around.prefixes.get('') === '')) setEntry(unknown, ours ? `xmlns:${ours}` : 'xmlns', uri);
    }
    prefixes.set(theirs, ours);
    if (prefixes.size > MOST_PREFIXES) throw new XmlError('More namespaces than anybody knows');
  }
  return new Scope(prefixes, Object.keys(unknown).length ? unknown : undefined);
}

const after = (source: string, end: string, from: number): number => { const at = source.indexOf(end, from); return at < 0 ? -1 : at + end.length; };

// Where a comment, an instruction or a declaration ends that begins at `tag`, or -1.
function afterMarkup(source: string, tag: number): number {
  if (source.startsWith('<?', tag)) return after(source, '?>', tag);
  if (source.startsWith('<!--', tag)) return after(source, '-->', tag + 4);
  if (source.startsWith('<![CDATA[', tag)) return after(source, ']]>', tag);
  // A document type may have declarations in brackets, with quotes and comments that hold anything.
  const mark = /<!--|["'[\]>]/g;
  mark.lastIndex = tag;
  let inside = false;
  for (let match; (match = mark.exec(source)); ) {
    const [found] = match;
    if (found === '>' && !inside) return mark.lastIndex;
    if (found === '[' || found === ']') inside = found === '[';
    if (found === '>' || found === '[' || found === ']') continue;
    mark.lastIndex = after(source, found === '<!--' ? '-->' : found, mark.lastIndex);
    if (mark.lastIndex < 0) return -1;
  }
  return -1;
}

// ---- entities ----

// Only those that XML has itself. Office files must not define any, and one that does may mean to make gigabytes of a few
// letters, or to have something fetched: `&name;` stays what it says.
const NAMED: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export function decodeText(text: string): string {
  return expand(text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text);
}

// In attributes white space is spaces, unless it is written as a character reference.
const decodeAttribute = (text: string): string => expand(text.replace(/\r\n|[\t\n\r]/g, ' '));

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

// Elements that are handed over as soon as each is complete, and are not in the tree then: the rows of a large table. Their
// parents go with them, from the root, as far as they have been read.
export interface XmlPieces {
  isPiece(name: string, parents: readonly XmlElement[]): boolean;
  take(piece: XmlElement, parents: readonly XmlElement[]): void;
}

// The root element. Text comes back whole, whitespace included: whether it means anything is for the reader to say.
export function parseXml(source: string | Uint8Array | Iterable<string>, pieces?: XmlPieces): XmlElement {
  type Building = { name: string; attributes: Record<string, string>; children: XmlNode[] };
  let root: Building | undefined;
  let current: Building | undefined, piece: Building | undefined;
  const parents: Building[] = [], most = limit('elements'); // the parents are those of the current one
  let count = 0, before = 0;               // the elements in the tree, and how many there were before the piece
  scanXml(source instanceof Uint8Array ? decodeXml(source) : source, {
    open(name, attributes) {
      const element: Building = { name, attributes, children: [] };
      if (++count > most) throw new XmlError(`More than ${most} elements`);
      if (current) {
        parents.push(current);
        if (pieces && !piece && pieces.isPiece(name, parents)) { piece = element; before = count - 1; }
        else current.children.push(element);
      } else root ??= element;
      current = element;
    },
    close() {
      const element = current;
      current = parents.pop();
      if (piece && element === piece) {
        piece = undefined;
        count = before;
        pieces!.take(element, current ? [...parents, current] : parents);
      }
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

// What JavaScript engines can hold in one string.
const LONGEST = 2 ** 29 - 24;

// Bytes to text, by the byte order mark, else the encoding the declaration names, else UTF-8.
export function decodeXml(data: Uint8Array): string {
  if (data.length >= LONGEST) throw new DocumentError('unsupported', `A part of ${Math.round(data.length / 1e6)} MB is too large`);
  return new TextDecoder(encodingOf(data)).decode(data);
}

// The same for what comes in pieces. The first says how it is encoded.
export function* decodePieces(pieces: Iterable<Uint8Array>): Generator<string> {
  let decoder: TextDecoder | undefined;
  for (const piece of pieces) yield (decoder ??= new TextDecoder(encodingOf(piece))).decode(piece, { stream: true });
  if (decoder) yield decoder.decode();
}

function encodingOf(data: Uint8Array): string {
  if ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0x3c && data[1] === 0)) return 'utf-16le';
  if ((data[0] === 0xfe && data[1] === 0xff) || (data[0] === 0 && data[1] === 0x3c)) return 'utf-16be';
  const head = String.fromCharCode(...data.subarray(0, 100));
  const encoding = /^[^>]*?encoding\s*=\s*["']([\w.:-]+)["']/.exec(head)?.[1]?.toLowerCase() ?? 'utf-8';
  if (encoding.startsWith('utf-16')) return 'utf-8'; // a lie, or there would be zeros
  try {
    return new TextDecoder(encoding).encoding;
  } catch {
    return 'utf-8';
  }
}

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
  for (const name of names) {
    element = element?.children.find((node): node is XmlElement => isElement(node) && node.name === name);
  }
  return element;
}

export const attribute = (element: XmlElement | undefined, name: string): string | undefined => entryOf(element?.attributes, name);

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
    if (prefix === 'xml' || prefix.startsWith('xmlns')) continue;
    // XML that was kept may have lost what a prefix stood for, and has to stay well-formed.
    const uri = entryOf(namespaces, prefix) ?? (used.has(`xmlns:${prefix}`) ? undefined : `urn:unknown:${prefix}`);
    if (!uri) continue;
    if (prefix === bare) xmlns += ` xmlns="${uri}"`;
    if (prefix !== bare || attributesUse(root, prefix)) xmlns += ` xmlns:${prefix}="${uri}"`;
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

// An element as text for a document that is written piece by piece, with that prefix left out (see `WriteXmlOptions`).
export function serializeWithin(prefix: string, node: XmlNode): string {
  const out: string[] = [];
  write(node, out, `${prefix}:`, new Set());
  return out.join('');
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
    for (const [, element, declared, attribute] of node.raw.matchAll(/<\/?([\w-]+):|\s(xmlns:[\w.-]+)\s*=|\s([\w-]+):[\w.-]+\s*=/g)) used.add((element ?? declared ?? attribute)!);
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
    if (at > 0) used.add(key.startsWith('xmlns') ? key : key.slice(0, at));
    tag += ` ${key}="${escapeAttribute(entryOf(node.attributes, key)!)}"`;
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
