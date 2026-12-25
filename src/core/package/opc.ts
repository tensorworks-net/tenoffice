// Open Packaging Conventions: the zip of parts, content types and relationships that every OOXML file is.
import { child, elements, parseXml, writeXml, xml, type XmlElement } from './xml.ts';
import { readZip, writeZip, type ZipEntry, type ZipFile } from './zip.ts';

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
// standard says. A part is inflated when first read.
export class Package {
  readonly #parts = new Map<string, Part>();
  readonly #relationships = new Map<string, Relationship[]>();

  static read(data: Uint8Array): Package {
    const result = new Package();
    const entries = readZip(data);
    const defaults = new Map<string, string>(), overrides = new Map<string, string>();
    const types = [...entries.values()].find((entry) => entry.name.toLowerCase() === '[content_types].xml');
    if (types) {
      for (const element of elements(parseXml(types.read()))) {
        const { Extension, PartName, ContentType = '' } = element.attributes;
        if (element.name === 'ct:Default' && Extension) defaults.set(Extension.toLowerCase(), ContentType);
        if (element.name === 'ct:Override' && PartName) overrides.set(PartName.toLowerCase(), ContentType);
      }
    }
    for (const entry of entries.values()) {
      if (entry === types) continue;
      const name = `/${entry.name.replace(/^\/+/, '')}`;
      const key = name.toLowerCase();
      result.#parts.set(key, { name, type: overrides.get(key) ?? defaults.get(extension(key)) ?? '', source: entry });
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
    return part && ('data' in part ? part.data : part.source.read());
  }

  xml(name: string): XmlElement | undefined {
    const data = this.data(name);
    return data?.length ? parseXml(data) : undefined;
  }

  set(name: string, type: string, content: Uint8Array | string | XmlElement): void {
    const data = content instanceof Uint8Array ? content : new TextEncoder().encode(typeof content === 'string' ? content : writeXml(content));
    this.#parts.set(name.toLowerCase(), { name, type, data });
  }

  delete(name: string): void {
    this.#parts.delete(name.toLowerCase());
    this.#parts.delete(relationshipsOf(name).toLowerCase());
    this.#relationships.delete(name.toLowerCase());
  }

  // The relationships of a part, or of the package itself with ''.
  relationships(source: string): readonly Relationship[] {
    const key = source.toLowerCase();
    let found = this.#relationships.get(key);
    if (!found) {
      found = [];
      for (const element of elements(this.xml(relationshipsOf(source)), 'rel:Relationship')) {
        const { Id = '', Type = '', Target = '', TargetMode } = element.attributes;
        const type = Type.slice(Type.lastIndexOf('/') + 1);
        const external = TargetMode === 'External';
        const common = Type.startsWith(RELATIONSHIPS) || Type.startsWith(STRICT_RELATIONSHIPS) || Type.startsWith(PACKAGE_RELATIONSHIPS);
        found.push({
          id: Id,
          type,
          target: external ? Target : resolveTarget(source, Target),
          ...(external && { external }),
          ...(!common && { uri: Type }),
        });
      }
      this.#relationships.set(key, found);
    }
    return found;
  }

  relationship(source: string, id: string | undefined): Relationship | undefined {
    return id === undefined ? undefined : this.relationships(source).find((relationship) => relationship.id === id);
  }

  // The part a source refers to by a type of relationship, e.g. related('/word/document.xml', 'styles').
  related(source: string, type: string): string | undefined {
    return this.relationships(source).find((relationship) => relationship.type === type && !relationship.external)?.target;
  }

  // Adds a relationship, or finds the one there is, and returns its id.
  relate(source: string, type: string, target: string, options: { external?: boolean; uri?: string; id?: string } = {}): string {
    const existing = this.relationships(source) as Relationship[];
    const same = existing.find((r) => r.type === type && r.target === target && !r.external === !options.external);
    if (same && (options.id === undefined || same.id === options.id)) return same.id;
    let id = options.id;
    for (let i = existing.length + 1; id === undefined; i++) if (!existing.some((r) => r.id === `rId${i}`)) id = `rId${i}`;
    existing.push({ id, type, target, ...(options.external && { external: true }), ...(options.uri && { uri: options.uri }) });
    return id;
  }

  write(): Uint8Array<ArrayBuffer> {
    const utf8 = new TextEncoder();
    const parts = [...this.#parts.values()].filter((part) => !part.name.toLowerCase().endsWith('.rels'));
    const defaults = new Map([['rels', 'application/vnd.openxmlformats-package.relationships+xml'], ['xml', 'application/xml']]);
    const overrides: XmlElement[] = [];
    for (const { name, type } of parts) {
      const key = extension(name.toLowerCase());
      if (!type) continue;
      if (!defaults.has(key) && !type.endsWith('+xml')) defaults.set(key, type);
      if (defaults.get(key) !== type) overrides.push(xml('ct:Override', { PartName: name, ContentType: type }));
    }
    const types = xml('ct:Types', null, [...defaults].map(([Extension, ContentType]) => xml('ct:Default', { Extension, ContentType })), overrides);

    const files: ZipFile[] = [{ name: '[Content_Types].xml', data: utf8.encode(writeXml(types, { prefix: 'ct' })) }];
    const addRelationships = (source: string): void => {
      const relationships = this.relationships(source);
      if (!relationships.length) return;
      const root = xml('rel:Relationships', null, relationships.map((r) => xml('rel:Relationship', {
        Id: r.id,
        Type: r.uri ?? (r.type === 'core-properties' || r.type === 'thumbnail' ? PACKAGE_RELATIONSHIPS : RELATIONSHIPS) + r.type,
        Target: r.external ? r.target : relativeTarget(source, r.target),
        TargetMode: r.external ? 'External' : undefined,
      })));
      files.push({ name: relationshipsOf(source).slice(1), data: utf8.encode(writeXml(root, { prefix: 'rel' })) });
    };
    addRelationships('');
    for (const { name } of parts) {
      files.push({ name: name.slice(1), data: this.data(name)! });
      addRelationships(name);
    }
    return writeZip(files);
  }
}

type Part = { readonly name: string; readonly type: string } & ({ readonly source: ZipEntry } | { readonly data: Uint8Array });

const extension = (name: string): string => name.slice(name.lastIndexOf('.') + 1);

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
  const name = `/${parts.join('/')}`;
  return name.includes('%') ? safeDecode(name) : name;
}

function safeDecode(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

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
