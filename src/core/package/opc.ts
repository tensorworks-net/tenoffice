// Open Packaging Conventions: the zip of parts, content types and relationships that every OOXML file is.
import { isFlat, readFlat, writeFlat } from './flat.ts';
import type { ReadOptions } from '../document/document.ts';
import { Allowance } from '../limits.ts';
import { inflate } from './inflate.ts';
import { Repeats } from './room.ts';
import { child, decodePieces, elements, isElement, parseXml, writeXml, xml, XmlError, type XmlElement } from './xml.ts';
import { isZip, type PackedFile, packText, readZip, writeZip, writeZipAside, type ZipEntry, type ZipFile } from './zip.ts';

export interface Relationship {
  readonly id: string;
  readonly type: string;     // the last part of its address: 'styles', 'image', 'hyperlink'…
  readonly target: string;   // a part's name with a leading slash, or an address if external
  readonly external?: boolean;
  readonly uri?: string;     // the whole address of the type, if it is not one of the common ones
}

const RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const PACKAGE_RELATIONSHIPS = 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/';
const STRICT_RELATIONSHIPS = 'http://purl.oclc.org/ooxml/officeDocument/relationships/';

// Where a package's parts come from and go to. Part names begin with a slash and are matched without case, as the
// standard says. Here they are as people read them, in the file spaces and letters beyond ASCII are percent-encoded. A
// part is inflated when first read.
export class Package {
  readonly #parts = new Map<string, Part>();
  readonly #relationships = new Map<string, Relationships>();
  readonly elements: Allowance;            // that all XML of the file may have

  constructor(options?: ReadOptions) { this.elements = new Allowance('elements', options); }

  // A zip, or a package in one XML file.
  static read(file: Uint8Array, options?: ReadOptions): Package {
    const result = new Package(options);
    if (!isZip(file) && isFlat(file)) {
      const repeats = new Repeats();
      for (const { name, type, data } of readFlat(file)) {
        let isAgain = false;
        const read = (): Uint8Array => { repeats.count(data.length, isAgain); isAgain = true; return data; }, key = decodeName(name);
        result.#parts.set(key.toLowerCase(), { name: key, type, source: { read, size: data.length } });
      }
      return result;
    }
    const entries = readZip(file, options);
    const defaults = new Map<string, string>(), overrides = new Map<string, string>();
    const types = [...entries.values()].find((entry) => entry.name.toLowerCase() === '[content_types].xml');
    if (types) {
      for (const element of elements(parseXml(types.read(), { allowance: result.elements }))) {
        const { Extension, PartName, ContentType = '' } = element.attributes;
        if (element.name === 'ct:Default' && Extension) defaults.set(Extension.toLowerCase(), ContentType);
        if (element.name === 'ct:Override' && PartName) overrides.set(decodeName(PartName).toLowerCase(), ContentType);
      }
    }
    for (const entry of entries.values()) {
      if (entry === types) continue;
      const name = decodeName(`/${entry.name.replace(/^\/+/, '')}`);
      const key = name.toLowerCase();
      if (!result.#parts.has(key)) result.#parts.set(key, { name, type: overrides.get(key) ?? defaults.get(extension(key)) ?? '', source: entry });
    }
    return result;
  }

  get names(): string[] {
    return [...this.#parts.values()].map((part) => part.name);
  }

  has(name: string): boolean {
    return this.#parts.has(name.toLowerCase());
  }

  type(name: string): string {
    return this.#parts.get(name.toLowerCase())?.type ?? '';
  }

  data(name: string): Uint8Array | undefined {
    const part = this.#parts.get(name.toLowerCase());
    return part && contentOf(part);
  }

  // The text of an XML part in pieces, which is all of it that is in memory at a time. None if there is no such part.
  text(name: string): Iterable<string> {
    const part = this.#parts.get(name.toLowerCase());
    return decodePieces(part && 'source' in part && part.source.pieces ? part.source.pieces() : [this.data(name) ?? new Uint8Array()]);
  }

  // For large XML parts with many repeated attributes, detach their values
  // from the decoded input and release each block as soon as it is parsed.
  xml(name: string, options?: { readonly compact?: boolean }): XmlElement | undefined {
    const part = this.#parts.get(name.toLowerCase());
    if (!part) return undefined;
    if (options?.compact && 'source' in part && part.source.size >= 32768 && part.source.pieces) {
      return parseXml(decodePieces(part.source.pieces()), { ownStrings: 'shared', allowance: this.elements });
    }
    const data = contentOf(part);
    return data.length ? parseXml(data, { allowance: this.elements }) : undefined;
  }

  set(name: string, type: string, content: Uint8Array | string | XmlElement): void {
    const data = content instanceof Uint8Array ? content : new TextEncoder().encode(typeof content === 'string' ? content : writeXml(content));
    this.#parts.set(name.toLowerCase(), { name, type, data });
  }

  // Text that is too long to be in memory as a whole, in pieces. It is compressed at once.
  async setText(name: string, type: string, pieces: Iterable<string>): Promise<void> {
    this.#parts.set(name.toLowerCase(), { type, ...await packText(name, pieces) });
  }

  delete(name: string): void {
    this.#parts.delete(name.toLowerCase());
    this.#parts.delete(relationshipsOf(name).toLowerCase());
    this.#relationships.delete(name.toLowerCase());
  }

  // The relationships of a part, or of the package itself with ''.
  relationships(source: string): readonly Relationship[] {
    return this.#related(source).all;
  }

  #related(source: string): Relationships {
    const key = source.toLowerCase();
    let found = this.#relationships.get(key);
    if (!found) {
      this.#relationships.set(key, (found = new Relationships()));
      for (const element of this.#relationshipsIn(relationshipsOf(source))) {
        const { Id = '', Type = '', Target = '', TargetMode } = element.attributes;
        const type = Type.slice(Type.lastIndexOf('/') + 1);
        const external = TargetMode === 'External';
        const common = Type.startsWith(RELATIONSHIPS) || Type.startsWith(STRICT_RELATIONSHIPS) || Type.startsWith(PACKAGE_RELATIONSHIPS);
        found.add({
          id: Id,
          type,
          target: external ? Target : resolveTarget(source, Target),
          ...(external && { external }),
          ...(!common && { uri: Type }),
        });
      }
    }
    return found;
  }

  // Those there are before the first damage, whatever namespace they claim to be of.
  #relationshipsIn(name: string): readonly XmlElement[] {
    const data = this.data(name), found: XmlElement[] = [];
    try {
      if (data?.length) parseXml(data, { allowance: this.elements, keepCount: true, isPiece: (element, parents) => parents.length === 1 && /(^|:)Relationship$/.test(element), take: (element) => found.push(element) });
    } catch (error) {
      if (!(error instanceof XmlError)) throw error;
    }
    return found;
  }

  relationship(source: string, id: string | undefined): Relationship | undefined {
    return id === undefined ? undefined : this.#related(source).withId(id);
  }

  // The part a source refers to by a type of relationship, e.g. related('/word/document.xml', 'styles').
  related(source: string, type: string): string | undefined {
    return this.relationships(source).find((relationship) => relationship.type === type && !relationship.external)?.target;
  }

  // Adds a relationship, or finds the one there is, and returns its id.
  relate(source: string, type: string, target: string, options: { external?: boolean; uri?: string; id?: string } = {}): string {
    const existing = this.#related(source), same = existing.to(type, target, options.external);
    if (same && (options.id === undefined || same.id === options.id)) return same.id;
    let { id } = options;
    for (let i = existing.all.length + 1; id === undefined; i++) if (!existing.withId(`rId${i}`)) id = `rId${i}`;
    existing.add({ id, type, target, ...(options.external && { external: true }), ...(options.uri && { uri: options.uri }) });
    return id;
  }

  unrelate(source: string, id: string): void {
    const rest = new Relationships();
    for (const relationship of this.relationships(source)) if (relationship.id !== id) rest.add(relationship);
    this.#relationships.set(source.toLowerCase(), rest);
  }

  write(): Uint8Array<ArrayBuffer> {
    return writeZip(this.#files());
  }

  // The same, with long parts compressed by the browser: see `packText`.
  async writeAside(): Promise<Uint8Array<ArrayBuffer>> {
    return writeZipAside(this.#files());
  }

  #files(): (ZipFile | PackedFile)[] {
    const parts = this.#all();
    const defaults = new Map([['rels', RELS], ['xml', 'application/xml']]);
    const overrides: XmlElement[] = [];
    for (const { name, type } of parts) {
      const key = extension(name.toLowerCase());
      if (!type) continue;
      if (key && !defaults.has(key) && !type.endsWith('+xml')) defaults.set(key, type);
      if (defaults.get(key) !== type) overrides.push(xml('ct:Override', { PartName: name, ContentType: type }));
    }
    const types = xml('ct:Types', null, [...defaults].map(([Extension, ContentType]) => xml('ct:Default', { Extension, ContentType })), overrides);
    return [
      { name: '[Content_Types].xml', data: new TextEncoder().encode(writeXml(types, { prefix: 'ct' })) },
      ...parts.map((part) => ('body' in part ? { ...part, name: part.name.slice(1) } : { name: part.name.slice(1), data: contentOf(part) })),
    ];
  }

  // The same in one XML file. `program` is what opens it: 'Word.Document'.
  writeFlat(program: string): Uint8Array<ArrayBuffer> {
    return writeFlat(this.#all().map((part) => ({ name: part.name, type: part.type, data: contentOf(part) })), program);
  }

  // Every part as it goes into a file, with its relationships behind it.
  #all(): Part[] {
    const relationshipsPart = (source: string): Part[] => {
      const relationships = this.relationships(source);
      if (!relationships.length) return [];
      const root = xml('rel:Relationships', null, relationships.map((r) => xml('rel:Relationship', {
        Id: r.id,
        Type: r.uri ?? (r.type === 'core-properties' || r.type === 'thumbnail' ? PACKAGE_RELATIONSHIPS : RELATIONSHIPS) + r.type,
        Target: r.external ? encodeAddress(r.target) : encodeName(relativeTarget(source, r.target)),
        TargetMode: r.external ? 'External' : undefined,
      })));
      return [{ name: relationshipsOf(source), type: RELS, data: new TextEncoder().encode(writeXml(root, { prefix: 'rel' })) }];
    };
    const parts = [...this.#parts.values()].filter((part) => !part.name.toLowerCase().endsWith('.rels'));
    return [...relationshipsPart(''), ...parts.flatMap((part) => [part, ...relationshipsPart(part.name)])]
      .map((part) => ({ ...part, name: encodeName(part.name) }));
  }
}

const RELS = 'application/vnd.openxmlformats-package.relationships+xml';

// Those of one part. Every picture and every link in it has one, so there may be many. Of two that are the same the first counts.
class Relationships {
  readonly all: Relationship[] = [];
  readonly #byId = new Map<string, Relationship>();
  readonly #byTarget = new Map<string, Relationship>();

  add(one: Relationship): void {
    const key = keyOf(one.type, one.target, one.external);
    this.all.push(one);
    if (!this.#byId.has(one.id)) this.#byId.set(one.id, one);
    if (!this.#byTarget.has(key)) this.#byTarget.set(key, one);
  }

  withId(id: string): Relationship | undefined { return this.#byId.get(id); }
  to(type: string, target: string, external?: boolean): Relationship | undefined { return this.#byTarget.get(keyOf(type, target, external)); }
}
const keyOf = (type: string, target: string, external = false): string => `${type}\n${external}\n${target}`;

type Part = { readonly name: string; readonly type: string } & ({ readonly source: Pick<ZipEntry, 'pieces' | 'size'> & { read(): Uint8Array } } | { readonly data: Uint8Array } | PackedFile);

const contentOf = (part: Part): Uint8Array => ('data' in part ? part.data : 'body' in part ? inflate(part.body, part.size) : part.source.read());

const extension = (name: string): string => /\.([^./]+)$/.exec(name)?.[1] ?? '';

function relationshipsOf(source: string): string {
  const slash = source.lastIndexOf('/');
  return `${source.slice(0, Math.max(slash, 0))}/_rels/${source.slice(slash + 1)}.rels`;
}

function resolveTarget(source: string, target: string): string {
  if (target.startsWith('#')) return target; // a place in the document itself
  const [path = ''] = target.replaceAll('\\', '/').split('#');
  const parts = path.startsWith('/') ? [] : source.split('/').slice(1, -1);
  for (const step of path.split('/')) {
    if (step === '..') parts.pop();
    else if (step && step !== '.') parts.push(step);
  }
  return decodeName(`/${parts.join('/')}`);
}

function decodeName(name: string): string {
  try {
    return name.includes('%') ? decodeURIComponent(name) : name;
  } catch {
    return name;
  }
}

// Office has no spaces and the like in addresses, and takes a file that has some for a damaged one.
function encodeAddress(address: string): string {
  let uri = address.replace(/[\s"<>^`{|}]/g, encodeURIComponent);
  // Cached images and movies from older presentations often have "[1]" in their names. Brackets in
  // the path must be quoted, unlike the ones around an IPv6 address. Leave query and fragment syntax alone.
  if (uri.includes('[') || uri.includes(']')) {
    const start = /^(?:[a-z][a-z0-9+.\-]*:)?\/\/[^/?#]*/i.exec(uri)?.[0].length ?? 0;
    const end = uri.search(/[?#]/), path = uri.slice(start, end < 0 ? undefined : end);
    uri = uri.slice(0, start) + path.replace(/[[\]]/g, encodeURIComponent) + uri.slice(start + path.length);
  }
  // OpenOffice puts the archive's URL in the authority of a package link. Literal colons there would introduce a port.
  const archive = /^(vnd\.sun\.star\.pkg:\/\/)([^/?#]*:[^/?#]*)/i.exec(uri);
  if (archive) return archive[1]! + archive[2]!.replaceAll(':', '%3A') + uri.slice(archive[0].length);
  // Only the last @ in an authority separates the host. Earlier ones are part of the user information.
  const authority = uri.includes('@') && /^(?:[a-z][a-z0-9+.\-]*:)?\/\/[^/?#]*/i.exec(uri)?.[0];
  if (authority && authority.indexOf('@') !== authority.lastIndexOf('@')) {
    const host = authority.lastIndexOf('@');
    return uri.slice(0, host).replaceAll('@', '%40') + uri.slice(host);
  }
  // Old Mac chart links use colons between folders. If the first segment
  // has a colon but no scheme, make the relative path explicit (RFC 3986 §4.2).
  return /^[^:/?#]*:/.test(uri) && !/^[a-z][a-z0-9+.\-]*:/i.test(uri) ? './' + uri : uri;
}
const encodeName = (name: string): string => (name.startsWith('#') ? name : encodeURI(name).replace(/[#?]/g, encodeURIComponent));

function relativeTarget(source: string, target: string): string {
  if (target.startsWith('#')) return target;
  if (!source) return target.slice(1);
  const from = source.split('/').slice(1, -1), to = target.split('/').slice(1);
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return '../'.repeat(from.length - same) + to.slice(same).join('/');
}

// mc:AlternateContent offers one of several versions of the same content: the first whose namespaces are all among
// those `understood`, or the fallback. Everything else in the tree is returned as it is.
export function chooseAlternates(root: XmlElement, understood: ReadonlySet<string>): XmlElement {
  if (!hasAlternates(root)) return root;
  const visit = (element: XmlElement): XmlElement => {
    let changed = false;
    const children = element.children.flatMap((node) => {
      if (typeof node === 'string' || 'raw' in node) return [node];
      if (node.name === 'mc:AlternateContent') {
        changed = true;
        for (const choice of elements(node, 'mc:Choice')) {
          const requires = (choice.attributes['Requires'] ?? '').split(/\s+/).filter(Boolean);
          if (requires.every((prefix) => understood.has(prefix))) return visit(choice).children;
        }
        const fallback = child(node, 'mc:Fallback');
        return fallback ? visit(fallback).children : [];
      }
      const inner = visit(node);
      if (inner !== node) changed = true;
      return [inner];
    });
    return changed ? { ...element, children } : element;
  };
  return visit(root);
}

const hasAlternates = ({ children }: XmlElement): boolean => children.some((node) => isElement(node) && (node.name === 'mc:AlternateContent' || hasAlternates(node)));
