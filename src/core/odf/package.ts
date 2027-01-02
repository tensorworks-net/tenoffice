// An OpenDocument file: a zip of XML parts with a manifest, or all of them in one flat XML file. Either way a document
// has content, styles, settings and metadata, pictures by their path, and other documents inside it (charts, formulas).
import { fromBase64 } from '../base64.ts';
import type { ReadOptions } from '../document/document.ts';
import { DocumentError } from '../error.ts';
import { unlockOdf } from '../package/unlock.ts';
import { Allowance } from '../limits.ts';
import { child, decodePieces, decodeXml, elements, isElement, parseXml, textContent, type XmlElement, type XmlPieces } from '../package/xml.ts';
import { isZip, readZip, type ZipEntry } from '../package/zip.ts';

export type OdfPart = 'content.xml' | 'styles.xml' | 'settings.xml' | 'meta.xml';

export const MIME = 'application/vnd.oasis.opendocument.';

// Elements of the content that are not kept in its tree, but handed over one by one while it is read: the rows of sheets.
// What comes before them, the styles among it, can be read from the file by then.
export interface OdfPieces {
  readonly isPiece: XmlPieces['isPiece'];
  readonly take: (piece: XmlElement, parents: readonly XmlElement[], file: OdfFile) => void;
}

const LARGE = 2 ** 20;                     // bytes

// Whoever opened a file is told the same only once.
export function onlyOnce({ onWarning }: ReadOptions): NonNullable<ReadOptions['onWarning']> {
  const told = new Set<string>();
  return (warning) => {
    const key = `${warning.where ?? ''} ${warning.message}`;
    if (!told.has(key)) onWarning?.(warning);
    told.add(key);
  };
}

export interface Directory {
  readonly path: string;
  readonly type: string;
}

export class OdfFile {
  readonly #entries: ReadonlyMap<string, ZipEntry>;
  readonly #types: ReadonlyMap<string, string>;
  readonly #base: string;                  // of a document inside another: 'Object 1/'
  readonly #parts = new Map<string, XmlElement | undefined>();
  readonly #flat: XmlElement | undefined;
  readonly #warn: NonNullable<ReadOptions['onWarning']>;
  readonly #pieces: OdfPieces | undefined;
  readonly #allowance: Allowance | undefined; // for the elements of all parts
  #generator: string | undefined;

  private constructor(entries: ReadonlyMap<string, ZipEntry>, types: ReadonlyMap<string, string>, base: string, flat: XmlElement | undefined, warn: NonNullable<ReadOptions['onWarning']>, pieces?: OdfPieces, allowance?: Allowance) {
    this.#pieces = pieces;
    this.#allowance = allowance;
    this.#entries = entries;
    this.#types = types;
    this.#base = base;
    this.#flat = flat;
    this.#warn = warn;
  }

  // With a password, if it has one. The encryption is only loaded for files that are encrypted.
  static async open(data: Uint8Array, options: ReadOptions = {}, pieces?: OdfPieces): Promise<OdfFile> {
    if (isZip(data)) return OdfFile.#of(await unlockOdf(readZip(data, options), options.password), options, pieces);
    let file: OdfFile | undefined;
    const allowance = new Allowance('elements', options), root = parseXml(data, pieces ? { allowance, isPiece: pieces.isPiece, take: (piece, parents) => pieces.take(piece, parents, (file ??= OdfFile.flat(parents[0]!, options.onWarning))) } : { allowance });
    return file ?? OdfFile.flat(root, options.onWarning);
  }

  static read(data: Uint8Array, options: ReadOptions = {}): OdfFile {
    return isZip(data) ? OdfFile.#of(readZip(data, options), options) : OdfFile.flat(parseXml(data), options.onWarning);
  }

  static #of(entries: ReadonlyMap<string, ZipEntry>, options: ReadOptions, pieces?: OdfPieces): OdfFile {
    const warn = onlyOnce(options);
    const file = new OdfFile(entries, readManifest(entries.get('META-INF/manifest.xml'), warn), '', undefined, warn, pieces, new Allowance('elements', options));
    if (!entries.has('content.xml') && !entries.has('styles.xml')) throw new DocumentError('unsupported', 'There is no OpenDocument content in the archive');
    return file;
  }

  // A document that is one element: office:document.
  static flat(root: XmlElement, warn: NonNullable<ReadOptions['onWarning']> = () => {}): OdfFile {
    if (root.name !== 'office:document') throw new DocumentError('unsupported', `<${root.name}> is not an OpenDocument file`);
    return new OdfFile(new Map(), new Map(), '', root, warn);
  }

  get isFlat(): boolean {
    return this.#flat !== undefined;
  }

  // Its kind: 'text', 'spreadsheet', 'presentation', 'chart'…, with '-template' if it is one.
  get kind(): string {
    const type = this.#flat?.attributes['office:mimetype'] ?? this.#types.get(this.#base || '/') ?? this.text('mimetype' as OdfPart)?.trim() ?? '';
    return type.startsWith(MIME) ? type.slice(MIME.length) : '';
  }

  get names(): readonly string[] {
    return [...this.#entries.keys()].filter((name) => name.startsWith(this.#base)).map((name) => name.slice(this.#base.length));
  }

  // The documents inside this one, as the manifest has them: 'Object 1/'.
  get inner(): readonly Directory[] {
    return [...this.#types].filter(([path]) => path.endsWith('/') && path.length > this.#base.length + 1 && path.startsWith(this.#base)).flatMap(([path, type]) => (type ? [{ path: path.slice(this.#base.length), type }] : []));
  }

  // The root element of a part. In a flat file it is the same for all of them.
  xml(name: OdfPart): XmlElement | undefined {
    if (this.#flat) return this.#flat;
    if (!this.#parts.has(name)) {
      let root: XmlElement | undefined;
      try {
        const pieces = name === 'content.xml' ? this.#pieces : undefined, entry = this.#entry(name);
        // A large part is unpacked as it is read, for there may be no room for all of it.
        const data = entry?.pieces && entry.size > LARGE ? decodePieces(entry.pieces()) : this.data(name);
        root = data && (!('length' in data) || data.length) ? parseXml(data, pieces ? {
          ...(this.#allowance && { allowance: this.#allowance }), isPiece: pieces.isPiece,
          take: (piece, parents) => {
            if (!this.#parts.has(name)) this.#parts.set(name, parents[0]);
            pieces.take(piece, parents, this);
          },
        } : this.#allowance && { allowance: this.#allowance }) : undefined;
      } catch (error) {
        // A broken object in a frame can still be kept with its preview. The main document needs its content.
        if (!(error instanceof DocumentError) || (name === 'content.xml' && !this.#base)) throw error;
        this.#warn({ message: `The part could not be read: ${error.message}`, where: this.#base + name });
      }
      this.#parts.set(name, root);
    }
    return this.#parts.get(name);
  }

  // An element that is right below the root of a part: 'office:body', 'office:settings'.
  section(part: OdfPart, name: string): XmlElement | undefined {
    for (const element of elements(this.xml(part), name)) return element;
    return undefined;
  }

  // The program that wrote the file, with its version.
  get generator(): string {
    return (this.#generator ??= textContent(child(this.section('meta.xml', 'office:meta'), 'meta:generator')));
  }

  text(name: OdfPart): string | undefined {
    const data = this.data(name);
    return data && decodeXml(data);
  }

  #entry = (path: string): ZipEntry | undefined => this.#entries.get(this.#base + path) ?? this.#entries.get(path);

  data(path: string): Uint8Array | undefined {
    try {
      return this.#entry(path)?.read();
    } catch (error) {
      if (!(error instanceof DocumentError) || path === 'content.xml') throw error;
      this.#warn({ message: error.message, where: path });
      return undefined;
    }
  }

  type(path: string): string {
    return this.#types.get(this.#base + path) ?? '';
  }

  // The document an href of draw:object leads to, './Object 1', or the one that is inside the element of a flat file.
  object(href: string | undefined, element?: XmlElement): OdfFile | undefined {
    const inner = element?.children.find((node): node is XmlElement => isElement(node) && node.name === 'office:document');
    if (inner) return OdfFile.flat(inner, this.#warn);
    if (!href) return undefined;
    const base = `${resolve(this.#base, href)}/`;
    return this.#entries.has(`${base}content.xml`) ? new OdfFile(this.#entries, this.#types, base, undefined, this.#warn, undefined, this.#allowance) : undefined;
  }

  // The path in the package that an href means, if it is one: not an address of something outside.
  path(href: string): string | undefined {
    const path = resolve(this.#base, href);
    return this.#entries.has(path) ? path : undefined;
  }

  // By a path from `path` or `names`.
  at(path: string): Uint8Array | undefined {
    try {
      return this.#entries.get(path)?.read();
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      this.#warn({ message: error.message, where: path });
      return undefined;
    }
  }
  typeAt(path: string): string {
    return this.#types.get(path) ?? '';
  }
}

function resolve(base: string, href: string): string {
  let path = href;
  try {
    path = decodeURIComponent(href.replace(/^vnd\.sun\.star\.Package:/i, ''));
  } catch { /* a stray % is only that */ }
  const parts: string[] = base.split('/').filter(Boolean);
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

function readManifest(entry: ZipEntry | undefined, warn: NonNullable<ReadOptions['onWarning']>): Map<string, string> {
  const types = new Map<string, string>();
  if (!entry) return types;
  try {
    for (const { attributes } of elements(parseXml(entry.read()), 'manifest:file-entry')) {
      types.set(attributes['manifest:full-path'] ?? '', attributes['manifest:media-type'] ?? '');
    }
  } catch (error) {
    if (!(error instanceof DocumentError)) throw error;
    warn({ message: `The manifest could not be read: ${error.message}` });
  }
  return types;
}

// The bytes in an element of a flat file: <office:binary-data>.
export function binaryData(element: XmlElement | undefined): Uint8Array | undefined {
  for (const { children } of elements(element, 'office:binary-data')) return fromBase64(children.filter((node) => typeof node === 'string').join(''));
  return undefined;
}
