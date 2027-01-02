// XML, as office files use it. Elements are plain objects, named with the prefixes of namespaces.ts whatever the
// file calls them, so `w:p` is always a Word paragraph. `scanXml` calls back as it goes and builds nothing, for parts
// that are too large for a tree (sheets); `parseXml` builds the tree; `writeXml` turns one back into text.
import { entryOf, setEntry } from '../entries.ts';
import { DamagedError, DocumentError } from '../error.ts';
import { Allowance, limit } from '../limits.ts';
import { namespaces, prefixOf } from './namespaces.ts';
import { decodeAttribute, decodeText, isSpace, writeNode, type XmlElement, type XmlNode } from './nodes.ts';

export {
  attribute, child, decodeAttribute, decodeText, elements, escapeAttribute, escapeText, fragmentWithin, isElement, serialize, serializeWithin, textContent, xml, type XmlElement, type XmlNode, type XmlRaw,
} from './nodes.ts';

export class XmlError extends DamagedError {
  override name = 'XmlError';
}

type StringStorage = boolean | 'shared';

export interface XmlHandler {
  readonly ownAttributes?: StringStorage;      // avoid retaining a large source through a few attribute values
  open(name: string, attributes: Record<string, string>, count: number): void; // `count` of attributes
  close(name: string): void;
  text?(text: string): void;
  // Called where a tag begins, for a handler that knows a form in which most of a large document is written, and takes that
  // out of the text by itself. Gives where it ends, or `at` for the scanner to go on. A name without a prefix is one of
  // `namespace` there.
  take?(source: string, at: number, namespace: string | undefined): number;
}

const SPACE = 32, BANG = 33, QUOTE = 34, AMPERSAND = 38, APOSTROPHE = 39, SLASH = 47,
  LESS = 60, EQUALS = 61, GREATER = 62, QUESTION = 63;

// Calls back for each tag and text of a document, until its root element ends. Large sheets are read with this, so it
// scans the tags once and takes names out of a table instead of the source. End tag names are not checked.
//
// The document may come in pieces that are cut anywhere (see `decodePieces`), which changes nothing in what is called back.
// What is read is a text or tag that is known to be there as a whole: up to the last < there is so far. Should a tag turn
// out to go on nevertheless, as one with a < in quotes may, it is begun anew with the next piece behind it.
export function scanXml(document: string | Iterable<string>, handler: XmlHandler): void {
  const pieces = new Pieces(typeof document === 'string' ? [document] : document);
  const open: Name[] = [], outer: Scope[] = []; // the elements around, and the scope around each of them
  let scope = new Scope(new Map([['xml', 'xml']]));
  const detach = handler.ownAttributes === 'shared' ? attributeCopies() : handler.ownAttributes ? own : undefined;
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
    // Use the engine's string search for text. Embedded images can be tens of megabytes long.
    if (source.charCodeAt(at) !== LESS) {
      const start = at, stop = source.indexOf('<', at + 1);
      at = stop < 0 ? length : stop;
      if (open.length) handler.text?.(decodeText(source.slice(start, at)));
      if (at >= whole) continue;
    }

    const tag = at, next = source.charCodeAt(at + 1);
    if (next === SLASH) {
      const name = open[open.length - 1];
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
    let hash = 0, code = 0;
    for (at++; at < length && !isSpace(code = source.charCodeAt(at)) && code !== GREATER && code !== SLASH; at++) hash = (Math.imul(hash, 31) + code) | 0;
    const nameEnd = at, nameHash = hash, around = scope;
    let attributes = NOTHING, count = 0, declared = false, empty = false, problem = '';
    for (;;) {
      while (isSpace(code = source.charCodeAt(at))) at++;
      if (code === GREATER) { at++; break; }
      if (code === SLASH) { empty = true; at++; continue; }

      // An unprefixed one-letter attribute needs no namespace lookup.
      let attribute: string | undefined, lists = false;
      if (source.charCodeAt(at + 1) === EQUALS && ((code >= 65 && code <= 90) || (code >= 97 && code <= 122))) {
        attribute = source.charAt(at++);
        code = EQUALS;
      } else {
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
        if (!name.declares) attribute = name.attribute;
        lists = name.lists;
      }
      while (isSpace(code)) code = source.charCodeAt(++at);
      if (code !== EQUALS) { problem = at < length ? 'Bad attribute' : 'Unfinished tag'; break; }
      do code = source.charCodeAt(++at); while (isSpace(code));
      if (code !== QUOTE && code !== APOSTROPHE) { problem = 'Bad attribute'; break; }
      const quote = code, valueStart = ++at;
      let coded = false;
      for (; at < length && (code = source.charCodeAt(at)) !== quote; at++) if (code === AMPERSAND || code < SPACE) coded = true;
      if (at >= length) { problem = 'Unfinished attribute'; break; }
      if (attribute !== undefined) {
        const text = source.slice(valueStart, at), value = coded ? decodeAttribute(text) : text;
        if (attributes === NOTHING) attributes = {};
        count++;
        setEntry(attributes, attribute, lists ? scope.prefixesOf(value) : detach ? detach(value) : value);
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
    handler.open(name.element, attributes, count);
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

// Some documents repeat a small vocabulary of attribute values across many
// thousands of elements. Keep one detached copy per XML part. Bound both the
// number of copies held here and the work of hashing long strings.
function attributeCopies(): (value: string) => string {
  const known = new Map<string, string>();
  return (value) => {
    if (value.length <= 1 || value.length > 256) return own(value);
    const previous = known.get(value);
    if (previous !== undefined) return previous;
    const copy = own(value);
    if (known.size < 4096) known.set(copy, copy);
    return copy;
  };
}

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

interface XmlStorage {
  readonly ownStrings?: StringStorage; // detach attributes and short texts, optionally sharing repeated attributes
  readonly allowance?: Allowance;      // for the elements of all of the file that this is a part of
}

// What an element counts for, as one can have as many attributes as others have elements.
export const weightOf = (attributes: number): number => 1 + (attributes >> 4);
const ENDS_HERE = Symbol();                // there is no room for more

// Elements that are handed over as soon as each is complete, and are not in the tree then: the rows of a large table. Their
// parents go with them, from the root, as far as they have been read.
export interface XmlPieces extends XmlStorage {
  readonly keepCount?: boolean;          // count all elements in the file towards the limit
  isPiece(name: string, parents: readonly XmlElement[]): boolean;
  take(piece: XmlElement, parents: readonly XmlElement[]): void;
}

// The root element. Text comes back whole, whitespace included: whether it means anything is for the reader to say.
export function parseXml(source: string | Uint8Array | Iterable<string>, options?: XmlPieces | XmlStorage): XmlElement {
  const pieces = options && 'isPiece' in options ? options : undefined;
  type Building = { name: string; attributes: Record<string, string>; children: XmlNode[] };
  let root: Building | undefined;
  let current: Building | undefined, piece: Building | undefined;
  const parents: Building[] = [], { allowance = new Allowance('elements') } = options ?? {}; // the parents are those of the current one
  let inPiece = 0;                         // what its elements have taken
  const read = (): void => scanXml(source instanceof Uint8Array ? decodeXml(source) : source, {
    ownAttributes: options?.ownStrings ?? false,
    open(name, attributes, count) {
      const element: Building = { name, attributes, children: [] }, weight = weightOf(count);
      if (!allowance.take(weight) && root) throw ENDS_HERE;
      inPiece += weight;
      if (current) {
        parents.push(current);
        if (pieces && !piece && pieces.isPiece(name, parents)) { piece = element; inPiece = weight; }
        else current.children.push(element);
      } else root ??= element;
      current = element;
    },
    close() {
      const element = current;
      current = parents.pop();
      if (piece && element === piece) {
        piece = undefined;
        if (!pieces!.keepCount) allowance.give(inPiece);
        pieces!.take(element, current ? [...parents, current] : parents);
      }
    },
    text(text) {
      if (!current) return;
      // Large text (typically encoded media) is itself a substantial fraction of the source.
      if (options?.ownStrings && text.length <= 8192) text = own(text);
      const last = current.children.length - 1;
      if (last >= 0 && typeof current.children[last] === 'string') current.children[last] += text;
      else current.children.push(text);
    },
  });
  try { read(); } catch (error) { if (error !== ENDS_HERE) throw error; }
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

// ---- writing ----

export interface WriteXmlOptions {
  readonly declaration?: boolean;       // <?xml …?> at the front. Default true
  readonly prefix?: string;             // written without a prefix, as `x` is in sheets
  readonly declare?: readonly string[]; // prefixes to declare even though nothing uses them (for mc:Ignorable)
}

// A document: the namespaces it uses are declared on its root.
export const writeXml = (root: XmlElement, options?: WriteXmlOptions): string => writeXmlPieces(root, options).join('');

// The same in pieces, for what is too long to be in memory as a whole (see `packText`).
export function writeXmlPieces(root: XmlElement, options: WriteXmlOptions = {}): readonly string[] {
  const { declaration = true, prefix: bare } = options;
  const used = new Set<string>(options.declare);
  const strip = bare ? `${bare}:` : undefined;
  const out: string[] = [];
  const qualified = writeNode(root, out, strip, used);
  let xmlns = '';
  for (const prefix of used) {
    if (prefix === 'xml' || prefix.startsWith('xmlns')) continue;
    // XML that was kept may have lost what a prefix stood for, and has to stay well-formed.
    const uri = entryOf(namespaces, prefix) ?? (used.has(`xmlns:${prefix}`) ? undefined : `urn:unknown:${prefix}`);
    if (!uri) continue;
    if (prefix === bare) xmlns += ` xmlns="${uri}"`;
    if (prefix !== bare || qualified) xmlns += ` xmlns:${prefix}="${uri}"`;
  }
  out[0] += xmlns;
  if (declaration) out[0] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${out[0]}`;
  return out;
}
