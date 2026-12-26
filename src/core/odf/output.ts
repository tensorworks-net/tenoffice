// What is collected while an OpenDocument file is written: automatic styles, which are shared by all that looks the same,
// the fonts and definitions that styles name, pictures and other documents inside this one. In the end all of it becomes a
// package, or one flat XML file.
import { resolveColor, toHex, type Color, type ColorContext } from '../color.ts';
import type { KeptPart, Media, WriteOptions } from '../document/document.ts';
import { entryOf } from '../entries.ts';
import { elements, isElement, serialize, writeXml, writeXmlPieces, xml, type XmlElement, type XmlNode } from '../package/xml.ts';
import { lockOdf } from '../package/unlock.ts';
import { packText, writeZip, type PackedFile, type ZipFile } from '../package/zip.ts';
import { writeFontFace } from './character.ts';
import { OdfMediaWriter } from './media.ts';
import { MIME, type Directory } from './package.ts';
import { encodeName } from './values.ts';

export const VERSION = '1.3';

type Content = readonly (XmlElement | undefined | false)[];
export interface StyleAttributes { readonly parent?: string | undefined; readonly [attribute: string]: string | undefined }

// How LibreOffice calls automatic styles, by family.
const PREFIXES: Readonly<Record<string, string>> = {
  paragraph: 'P', text: 'T', graphic: 'gr', presentation: 'pr', 'drawing-page': 'dp', section: 'Sect', table: 'ta', 'table-column': 'co', 'table-row': 'ro', 'table-cell': 'ce', chart: 'ch', ruby: 'Ru',
};

// The automatic styles of content.xml, or of styles.xml for what is on master pages.
const FAMILIES = [['style:font-name', 'fo:font-family'], ['style:font-name-asian', 'style:font-family-asian'], ['style:font-name-complex', 'style:font-family-complex']] as const;

export class StyleBook {
  readonly elements: XmlElement[] = [];
  readonly #prefix: string;
  readonly #names = new Map<string, string>();
  readonly #counts = new Map<string, number>();

  constructor(prefix = '') {
    this.#prefix = prefix;
  }

  // The name of a style with these properties: the parent's, if there are none.
  style(family: string, content: Content, { parent, ...attributes }: StyleAttributes = {}): string | undefined {
    const children = content.filter((element): element is XmlElement => Boolean(element)), more = Object.entries(attributes).filter(([, value]) => value !== undefined);
    if (!children.length && !more.length) return parent;
    return this.add(entryOf(PREFIXES, family) ?? 'S', (name) =>
      xml('style:style', { 'style:name': name, 'style:family': family, 'style:parent-style-name': parent, ...Object.fromEntries(more) }, children));
  }

  // Anything else that has a name: a list style, a data style, a page layout. The same one is there once.
  add(prefix: string, build: (name: string) => XmlElement | readonly XmlElement[]): string {
    const key = [build('')].flat().map(serialize).join('');
    let name = this.#names.get(key);
    if (name === undefined) {
      const count = (this.#counts.get(prefix) ?? 0) + 1;
      this.#counts.set(prefix, count);
      this.#names.set(key, (name = `${this.#prefix}${prefix}${count}`));
      this.elements.push(...[build(name)].flat());
    }
    return name;
  }
}

export interface OdfParts {
  readonly kind: string;                   // 'text', 'spreadsheet', 'presentation'
  readonly meta?: XmlElement;
  readonly settings?: XmlElement;          // office:settings
  readonly scripts?: XmlElement;
  readonly styles?: readonly XmlNode[];    // the common ones
  readonly master?: readonly XmlNode[];
  readonly body: XmlElement;               // office:text and so on
}

export interface OutputOptions {
  readonly media: Readonly<Record<string, Media>>;
  readonly colors?: ColorContext;
  readonly themeFonts?: Readonly<Record<string, string>>; // '+mn-lt': 'Calibri'
  readonly flat?: boolean;
  readonly hasOwnTheme?: boolean;          // it is a chart with colors of its own, which are not those of the theme around it
  readonly onWarning?: WriteOptions['onWarning'];
}

interface Font { readonly name: string; attributes: Readonly<Record<string, string>>; children: readonly XmlElement[] }

// A document that goes into another one. The files are those it refers to.
export interface InnerDocument { readonly content: XmlElement; readonly styles?: XmlElement; readonly files?: ReadonlyMap<string, KeptPart> }

export class OdfOutput {
  readonly content = new StyleBook();
  readonly master = new StyleBook('M');
  readonly media: OdfMediaWriter;
  readonly flat: boolean;
  colors: ColorContext;                     // these two of the page that is being written: slides have them from their master
  themeFonts: Readonly<Record<string, string>>;
  readonly #hasOwnTheme: boolean;
  readonly #lost = new Set<string>();
  readonly #warn: WriteOptions['onWarning'];
  readonly #fonts = new Map<string, Font>();
  readonly #definitions = new Map<string, XmlElement>();
  readonly #keys = new Map<string, string>();
  readonly #objects: { readonly path: string; readonly type: string; readonly files: ReadonlyMap<string, KeptPart>; readonly inner: readonly Directory[] }[] = [];

  constructor({ media, colors = {}, themeFonts = {}, flat = false, hasOwnTheme = false, onWarning }: OutputOptions) {
    this.#warn = onWarning;
    this.#hasOwnTheme = hasOwnTheme;
    this.media = new OdfMediaWriter(media, flat);
    this.flat = flat;
    this.colors = colors;
    this.themeFonts = themeFonts;
  }

  // Tells what the format has no way to say, once.
  warn(message: string): void {
    if (!this.#lost.has(message)) this.#warn?.({ message });
    this.#lost.add(message);
  }

  rgb(color: Color): string {
    return toHex(resolveColor(color, this.colors));
  }

  // The name of a font face for a family; '' for a role that the theme has no font for.
  font(family: string): string {
    const name = entryOf(this.themeFonts, family) ?? (family.startsWith('+') ? '' : family);
    if (name && !this.#fonts.has(name)) this.#fonts.set(name, { name, attributes: {}, children: [] });
    return name;
  }
  describeFont(family: string, attributes: Readonly<Record<string, string>>, children: readonly XmlElement[] = []): void {
    this.#fonts.set(family, { name: family, attributes, children });
  }

  // A gradient, marker, dash… among the common styles, under a name as near to the wanted one as can be.
  define(name: string, build: (name: string, displayName: string | undefined) => XmlElement): string {
    const key = `${name} ${serialize(build('', undefined))}`, known = this.#keys.get(key);
    if (known) return known;
    let shown = name;
    for (let i = 2; this.#definitions.has(encodeName(shown)); i++) shown = `${name} ${i}`;
    const encoded = encodeName(shown);
    this.#definitions.set(encoded, build(encoded, encoded === shown ? undefined : shown));
    this.#keys.set(key, encoded);
    return encoded;
  }

  // A document inside this one, as what draw:object says of it.
  object(kind: string, parts: InnerDocument, name = 'Object'): XmlElement {
    if (this.flat) {
      const inner = [...(parts.styles?.children ?? []), ...parts.content.children].map((node) => node);
      return xml('draw:object', null, xml('office:document', { 'office:version': VERSION, 'office:mimetype': MIME + kind }, inner));
    }
    const part = (data: XmlElement): KeptPart => ({ type: 'text/xml', data: encodeXml(data) });
    return this.#link(MIME + kind, new Map([['content.xml', part(parts.content)], ...(parts.styles ? [['styles.xml', part(parts.styles)] as const] : []), ...(parts.files ?? [])]), name);
  }
  // One that is all there is of it: a formula.
  objectOf(type: string, files: ReadonlyMap<string, Uint8Array>, name = 'Object', inner: readonly Directory[] = []): XmlElement {
    return this.#link(type, new Map([...files].map(([path, data]) => [path, { type: path.endsWith('.xml') ? 'text/xml' : 'application/octet-stream', data }])), name, inner);
  }
  // A file of some other program's.
  embed(id: string): XmlElement | undefined {
    const link = this.media.link(id, undefined, '');
    return link && xml('draw:object-ole', link.attributes, link.children);
  }
  #link(type: string, files: ReadonlyMap<string, KeptPart>, name: string, inner: readonly Directory[] = []): XmlElement {
    const path = `${name} ${this.#objects.length + 1}`;
    this.#objects.push({ path, type, files, inner });
    return xml('draw:object', { 'xlink:href': `./${path}`, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onLoad' });
  }

  // The parts of a document that goes into another one.
  document(book: StyleBook, body: XmlElement): InnerDocument {
    const version = { 'office:version': VERSION };
    return {
      content: xml('office:document-content', version, this.#faces, xml('office:automatic-styles', null, this.#standingAlone(book.elements)), body),
      styles: xml('office:document-styles', version, xml('office:styles', null, [...this.#definitions.values()])), files: this.media.files,
    };
  }

  // In the file of a chart LibreOffice looks up no font by its name, and colors of a theme in that of the document. So the
  // styles there say the family itself as well, and of colors that are in no such theme only what they are.
  #standingAlone(styles: readonly XmlElement[]): readonly XmlElement[] {
    const families = new Map([...elements(this.#faces)].map(({ attributes }) => [attributes['style:name'], attributes['svg:font-family']]));
    const said = (attributes: XmlElement['attributes']) => Object.fromEntries(FAMILIES.flatMap(([font, family]) => { const own = families.get(attributes[font]); return own === undefined ? [] : [[family, own]]; }));
    const isColor = (node: XmlNode): boolean => isElement(node) && /^loext:.*complex-color$/.test(node.name);
    const alone = (node: XmlNode): XmlNode => (isElement(node) ? {
      ...node, ...(node.name === 'style:text-properties' && { attributes: { ...node.attributes, ...said(node.attributes) } }), ...(this.#hasOwnTheme && { children: node.children.filter((child) => !isColor(child)) }),
    } : node);
    return styles.map((style) => ({ ...style, children: style.children.map(alone) }));
  }

  get #faces(): XmlElement {
    return xml('office:font-face-decls', null, [...this.#fonts.values()].map(({ name, attributes, children }) => writeFontFace(name, name, attributes, children)));
  }

  async write({ kind, meta, settings, scripts, styles = [], master = [], body }: OdfParts, kept: Readonly<Record<string, KeptPart>> = {}, password?: string): Promise<Uint8Array<ArrayBuffer>> {
    const common = xml('office:styles', null, [...this.#definitions.values()], styles), version = { 'office:version': VERSION };
    const metadata = meta ?? xml('office:meta'), masters = xml('office:master-styles', null, master), inBody = xml('office:body', null, body);
    if (this.flat) {
      return encode(writeXml(xml('office:document', { ...version, 'office:mimetype': MIME + kind }, metadata, settings, scripts, this.#faces, common,
        xml('office:automatic-styles', null, this.master.elements, this.content.elements), masters, inBody), DECLARED));
    }
    // The content may be longer than there is room for a second time, so it is compressed as it is written.
    const content = xml('office:document-content', version, scripts, this.#faces, xml('office:automatic-styles', null, this.content.elements), inBody);
    const files: ({ readonly type: string } & (ZipFile | PackedFile))[] = [
      { type: 'text/xml', ...(password ? { name: 'content.xml', data: encodeXml(content) } : await packText('content.xml', writeXmlPieces(content, DECLARED))) },
      { name: 'styles.xml', type: 'text/xml', data: encodeXml(xml('office:document-styles', version, this.#faces, common, xml('office:automatic-styles', null, this.master.elements), masters)) },
      { name: 'meta.xml', type: 'text/xml', data: encodeXml(xml('office:document-meta', version, metadata)) },
      { name: 'settings.xml', type: 'text/xml', data: encodeXml(xml('office:document-settings', version, settings ?? xml('office:settings'))) },
    ];
    for (const [name, { type, data }] of this.media.files) files.push({ name, type, data });
    const directories = this.#objects.flatMap(({ path, type, files: own, inner }) => {
      for (const [name, { type: kind_, data }] of own) files.push({ name: `${path}/${name}`, type: kind_, data });
      return [{ path: `${path}/`, type }, ...inner.map((one) => ({ path: `${path}/${one.path}`, type: one.type }))];
    });
    const names = new Set(files.map(({ name }) => name)), others = Object.entries(kept).filter(([name]) => !names.has(name) && !name.startsWith('office:') && name !== 'mimetype');
    const named = others.some(([name]) => PICTURE.test(name)) ? namedIn([content, common, ...this.master.elements, masters]) : undefined;
    for (const [name, { type, data }] of others) if (!PICTURE.test(name) || named?.has(name)) files.push({ name, type, data });
    const all = pack(MIME + kind, files, directories);
    return writeZip(password ? await lockOdf(all.filter((file): file is ZipFile => 'data' in file), password) : all);
  }
}

const PICTURE = /^Pictures\//;
// The files that anything in these elements refers to
function namedIn(roots: readonly XmlElement[]): ReadonlySet<string> {
  const found = new Set<string>(), left = [...roots];
  for (let element = left.pop(); element; element = left.pop()) {
    const href = element.attributes['xlink:href'];
    if (href) found.add(href.replace(/^\.\//, ''));
    for (const inner of elements(element)) left.push(inner);
  }
  return found;
}

// All files of a package: its type first, readable without unpacking, and the list of its files last.
export function pack(type: string, files: readonly ({ readonly type: string } & (ZipFile | PackedFile))[], directories: readonly Directory[] = []): (ZipFile | PackedFile)[] {
  const entry = (path: string, media: string): XmlElement => xml('manifest:file-entry', { 'manifest:full-path': path, 'manifest:version': path === '/' ? VERSION : undefined, 'manifest:media-type': media });
  const manifest = xml('manifest:manifest', { 'manifest:version': VERSION },
    entry('/', type), directories.map(({ path, type: inner }) => entry(path, inner)), files.filter(({ name }) => !name.startsWith('META-INF/')).map(({ name, type: media }) => entry(name, media)));
  return [
    { name: 'mimetype', data: encode(type), store: true },
    ...files.filter(({ name }) => name !== 'META-INF/manifest.xml'),
    { name: 'META-INF/manifest.xml', data: encodeXml(manifest) },
  ];
}

// Values of attributes may name prefixes too: formulas have 'of:', and links to scripts 'ooo:'.
const DECLARED = { declare: ['of', 'ooo', 'ooow', 'oooc', 'xlink', 'fo', 'style', 'text', 'draw', 'office', 'svg'] } as const;
const encode = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
const encodeXml = (root: XmlElement): Uint8Array<ArrayBuffer> => encode(writeXml(root, root.name.startsWith('manifest:') ? {} : DECLARED));
