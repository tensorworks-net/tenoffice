// What is in a book, by the files that say so: `container.xml` leads to the package document, which lists the files, says in which order the
// pages are read, and what the book is called. Two kinds of tables of contents say what the chapters are.
import { entryOf } from '../../core/entries.ts';
import { DocumentError } from '../../core/error.ts';
import { decodeXml, elements, parseXml, textContent, type XmlElement } from '../../core/package/xml.ts';
import { readZip, type ZipEntry } from '../../core/package/zip.ts';

export interface BookFile {
  readonly path: string;                   // in the archive
  readonly type: string;
  readonly properties: ReadonlySet<string>;
}
export interface Place { readonly path: string; readonly id: string } // the id is empty for a file as a whole

const COPIED = 'This book is protected against copying';

export class Book {
  readonly spine: readonly BookFile[];     // the pages
  readonly metadata: XmlElement | undefined;
  readonly cover: BookFile | undefined;
  readonly #entries: ReadonlyMap<string, ZipEntry>;
  readonly #names: ReadonlyMap<string, string>; // in small letters: some tools do not care
  readonly #files = new Map<string, BookFile>(); // by path
  readonly #texts = new Map<string, string>();
  readonly #contents: BookFile | undefined;
  readonly #encrypted: ReadonlySet<string>;

  constructor(data: Uint8Array) {
    this.#entries = readZip(data);
    this.#names = new Map([...this.#entries.keys()].map((name) => [name.toLowerCase(), name]));
    this.#encrypted = this.#encryptedFiles();
    const path = this.#packagePath(), root = this.#xml(path), byId = new Map<string, BookFile>();
    if (!root) throw new DocumentError('damaged', 'The book does not say what is in it');
    for (const { attributes: { id = '', href = '', 'media-type': type = '', properties = '' } } of all(part(root, 'manifest'), 'item')) {
      const place = placeOf(href, path);
      if (!place) continue;
      const file = { path: place.path, type: type.toLowerCase(), properties: new Set(properties.split(/\s+/)) };
      byId.set(id, file);
      this.#files.set(file.path, file);
    }
    const spine = part(root, 'spine'), coverId = all(this.metadata = part(root, 'metadata'), 'meta').find(({ attributes: { name } }) => name === 'cover')?.attributes.content;
    this.spine = all(spine, 'itemref').flatMap(({ attributes: { idref = '' } }) => byId.get(idref) ?? []);
    this.cover = [...byId.values()].find(({ properties }) => properties.has('cover-image')) ?? byId.get(coverId ?? '');
    this.#contents = [...byId.values()].find(({ properties }) => properties.has('nav')) ?? byId.get(spine?.attributes.toc ?? '') ?? [...byId.values()].find(({ type }) => type === 'application/x-dtbncx+xml');
    if (this.spine.some(({ path }) => this.#encrypted.has(path))) throw new DocumentError('unsupported', COPIED);
  }

  #packagePath(): string {
    const container = this.#xml('META-INF/container.xml'), files = all(part(container, 'rootfiles'), 'rootfile');
    const { attributes: { 'full-path': path } = {} } = files.find(({ attributes }) => attributes['media-type'] === 'application/oebps-package+xml') ?? files[0] ?? {};
    const found = path === undefined ? [...this.#entries.keys()].find((name) => /\.opf$/i.test(name)) : path;
    if (found === undefined) throw new DocumentError('damaged', 'This is no book');
    return found;
  }

  // Only what the reader wants to be hidden: fonts are often said to be, and are not needed.
  #encryptedFiles(): ReadonlySet<string> {
    const paths = new Set<string>(), visit = (element: XmlElement): void => {
      for (const inner of elements(element)) {
        const place = localName(inner) === 'CipherReference' ? placeOf(inner.attributes.URI ?? '', '') : undefined;
        if (place) paths.add(place.path);
        visit(inner);
      }
    };
    const root = this.#xml('META-INF/encryption.xml');
    if (root) visit(root);
    return paths;
  }

  data(path: string): Uint8Array | undefined {
    return this.#encrypted?.has(path) ? undefined : (this.#entries.get(path) ?? this.#entries.get(this.#names.get(path.toLowerCase()) ?? ''))?.read();
  }
  text(path: string): string {
    let text = this.#texts.get(path);
    if (text === undefined) this.#texts.set(path, (text = decodeXml(this.data(path) ?? new Uint8Array())));
    return text;
  }
  typeOf(path: string): string { return this.#files.get(path)?.type ?? ''; }

  // Of a book that is a little damaged, as much is read as there is.
  #xml(path: string): XmlElement | undefined {
    const data = this.data(path);
    try {
      return data && parseXml(data);
    } catch (error) {
      if (error instanceof DocumentError) return undefined;
      throw error;
    }
  }

  // The places that the table of contents leads to, and how deep each is in it.
  contents(): readonly { readonly place: Place; readonly level: number }[] {
    const result: { place: Place; level: number }[] = [], { path = '' } = this.#contents ?? {};
    const visit = (element: XmlElement, level: number): void => {
      for (const inner of elements(element)) {
        const name = localName(inner), href = name === 'a' ? inner.attributes.href : name === 'content' ? inner.attributes.src : undefined, place = href === undefined ? undefined : placeOf(href, path);
        if (name === 'nav' && !Object.entries(inner.attributes).some(([key, value]) => /(?:^|:)type$/.test(key) && value === 'toc')) continue;
        if (name === 'pageList' || name === 'navList') continue;
        if (place) result.push({ place, level: Math.min(6, Math.max(1, level)) });
        visit(inner, name === 'ol' || name === 'navPoint' ? level + 1 : level);
      }
    };
    const root = this.#contents && this.#xml(path);
    if (root) visit(root, 0);
    return result;
  }
}

export const localName = ({ name }: XmlElement): string => name.slice(name.indexOf(':') + 1);
const all = (parent: XmlElement | undefined, name: string): readonly XmlElement[] => elements(parent).filter((element) => localName(element) === name);
const part = (parent: XmlElement | undefined, name: string): XmlElement | undefined => all(parent, name)[0];

export const addressOf = (path: string): string => `book:/${path.split('/').map(encodeURIComponent).join('/')}`;

// Where an address leads that a file at `from` has, if that is in the book.
export function placeOf(href: string, from: string): Place | undefined {
  try {
    const { protocol, pathname, hash } = new URL(href.trim(), addressOf(from));
    return protocol === 'book:' ? { path: decodeURIComponent(pathname.replace(/^\/+/, '')), id: decodeURIComponent(hash.slice(1)) } : undefined;
  } catch {
    return undefined;
  }
}

// ---- what it says of itself ----

const DAY = /^\d{4}-\d\d-\d\d/;

export function propertiesOf(metadata: XmlElement | undefined): Readonly<Record<string, string | Record<string, string>>> {
  const said = (name: string): string[] => all(metadata, name).map((element) => textContent(element).replace(/\s+/g, ' ').trim()).filter(Boolean);
  const [title] = said('title'), [description] = said('description'), [company] = said('publisher'), [language] = said('language'), [identifier] = said('identifier'), author = said('creator').join(', '), keywords = said('subject').join(', ');
  const created = said('date').find((date) => DAY.test(date)), modified = all(metadata, 'meta').filter(({ attributes }) => entryOf(attributes, 'property') === 'dcterms:modified').map(textContent).find((date) => DAY.test(date));
  return {
    ...(title && { title }), ...(author && { author }), ...(description && { description }), ...(keywords && { keywords }), ...(company && { company }), ...(language && { language }),
    ...(created && { created }), ...(modified && { modified }), ...(identifier && { custom: { identifier } }),
  };
}
