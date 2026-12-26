// Writes a document as a book: a page for each chapter, one style sheet for all of them, pictures as files, the table of contents, and
// what the book says of itself. Text flows as the reader likes it, so sheets of paper, their headers and page numbers are not in it.
import type { DocumentProperties, Media, WriteOptions } from '../../core/document/document.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { html } from '../../core/html/write.ts';
import { sha1 } from '../../core/package/crypto/hash.ts';
import { writeXml, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { writeZip, type ZipFile } from '../../core/package/zip.ts';
import { colorText, written } from '../html/write-look.ts';
import { baseCss, headingIn, notesIn, Page } from '../html/write.ts';
import type { WordDocument } from '../model.ts';
import { styleSheet } from '../resolve/index.ts';
import { tellLosses } from '../text/losses.ts';
import { chaptersOf } from './chapters.ts';
import { addressOf, PictureFiles, type PictureFile } from './pictures.ts';
import { Classes, declarations } from './styles.ts';
import { contentsOf, pageOf, Pages, sourcesIn, type PageFile } from './xhtml.ts';

export interface WriteEpubOptions extends WriteOptions {
  readonly plain?: boolean;                // what things are, and not how they look: that is up to the reader
  readonly fonts?: Fonts;                  // with them shapes, charts and old pictures are shown too: they have to be painted
  readonly cover?: Media;                  // a picture; without one, that which the document begins with
  readonly chapterLevel?: number;          // every heading down to this level begins a page. Usually the highest there are several of; 0: none
}

export async function write(document: WordDocument, { plain = false, fonts, onWarning, cover, chapterLevel }: WriteEpubOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  tellLosses(document, onWarning, [...(plain ? ['looks'] as const : []), ...(fonts ? [] : ['shapes'] as const), 'hidden', 'comments', 'headers', 'sections', 'revisions', 'controls', 'fields', 'objects', 'unknown', 'parts']);
  const { body, background, properties, defaults, section } = document, base = plain ? {} : baseCss(document), size = Number.parseFloat(base['font-size'] ?? '') || 12;
  const page = new Page(document, body, base, plain, { picture: addressOf });
  if (fonts) await page.pictures.prepare([body, ...notesIn(body)], fonts);
  const files = chaptersOf(document, chapterLevel).map(({ text, labels }, i): PageFile => ({ name: `chapter${i + 1}.xhtml`, nodes: [...page.blocks.text(text, {}, labels), ...page.notes()] }));

  const pictures = new PictureFiles(document.media, fonts), coverFile = cover && await pictures.addMedia(cover);
  for (const { nodes } of files) for (const source of sourcesIn(nodes)) await pictures.add(source);
  const missing = page.pictures.missing + pictures.missing;
  if (missing) onWarning?.({ message: `Pictures of a kind that books cannot have: ${missing}` });

  const title = properties.title || headingIn(document) || 'Document', language = languageOf(properties.language) ?? languageOf(defaults.character.language) ?? 'und', isRtl = section.rtl ?? defaults.paragraph.rtl ?? false;
  const classes = new Classes(size), pages = new Pages(files, classes, pictures), spine: Item[] = [];
  if (coverFile) spine.push({ name: 'cover.xhtml', text: pageOf(title, language, isRtl, [html('p', { class: 'cover' }, html('img', { src: coverFile.name, alt: title }))]) });
  for (const file of files) spine.push({ name: file.name, ...pages.write(file, title, language, isRtl) });
  const headings = pages.headings.length ? pages.headings : [{ level: 1, text: title, href: files[0]!.name }];
  const contents = pageOf(title, language, isRtl, [html('nav', { 'epub:type': 'toc', role: 'doc-toc' }, html('h1', null, title), contentsOf(headings))]);

  const ground = background && !('auto' in background) && !plain ? `; background-color: ${colorText(background, styleSheet(document).colors)}` : '';
  const { 'font-size': _, ...look } = base, style = `body { ${declarations(written(look), size)}${ground} }\nimg { max-width: 100%; height: auto }\ntable { max-width: 100% }\n.cover { margin: 0; text-align: center }\n${classes.rules()}`;
  const about = { ...properties, title, language }, front = coverFile ?? pictures.of(firstPicture(files));
  return writeZip([
    file('mimetype', 'application/epub+zip', true), file('META-INF/container.xml', CONTAINER),
    file('EPUB/package.opf', writeXml(packageOf(about, identifierOf(document, title), spine, pictures.all, front, isRtl))),
    file('EPUB/nav.xhtml', contents), file('EPUB/style.css', style), ...spine.map(({ name, text }) => file(`EPUB/${name}`, text)),
    ...pictures.all.map(({ name, type, data }): ZipFile => ({ name: `EPUB/${name}`, data, store: type !== 'image/svg+xml' })),
  ]);
}

const file = (name: string, text: string, store = false): ZipFile => ({ name, data: new TextEncoder().encode(text), store });
const CONTAINER = '<?xml version="1.0" encoding="utf-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
  + '<rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>\n';

const languageOf = (tag: string | undefined): string | undefined => (tag && /^[a-z]{2,3}(?:-[a-z\d]{2,8})*$/i.test(tag) && tag !== 'x-none' ? tag : undefined);

// The picture that comes before any text is the cover.
function firstPicture(files: readonly PageFile[]): string | undefined {
  const search = (nodes: readonly XmlNode[]): string | null | undefined => { // null: there is text before it
    for (const node of nodes) {
      if (typeof node === 'object' && 'name' in node && node.name === 'img') return node.attributes.src ?? null;
      const found = typeof node === 'string' ? (node.trim() ? null : undefined) : 'name' in node ? search(node.children) : undefined;
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return search(files[0]?.nodes ?? []) ?? undefined;
}

// ---- what the book says of itself ----

interface Item { readonly name: string; readonly text: string; readonly hasMath?: boolean }

// The same for the same document, however often it is saved. A book that was read keeps what it had.
function identifierOf({ properties: { custom, author, created }, body }: WordDocument, title: string): string {
  if (typeof custom?.identifier === 'string' && custom.identifier.trim()) return custom.identifier.trim();
  const text = body.blocks.map((block) => ('content' in block && Array.isArray(block.content) ? block.content.map(({ text = '' }: { readonly text?: string }) => text).join('') : '')).join('\n');
  const hash = sha1(new TextEncoder().encode(JSON.stringify([title, author, created, text]))), hex = (from: number, to: number): string => [...hash.subarray(from, to)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  hash[6] = (hash[6]! & 0x0f) | 0x50;      // that it was made of the content, as RFC 9562 wants to know
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  return `urn:uuid:${hex(0, 4)}-${hex(4, 6)}-${hex(6, 8)}-${hex(8, 10)}-${hex(10, 16)}`;
}

const timeOf = (text: string | undefined): string | undefined => { const time = Date.parse(text ?? ''); return Number.isNaN(time) ? undefined : new Date(time).toISOString().replace(/\.\d+Z$/, 'Z'); };

function packageOf({ title, language, author, description, subject, keywords, company, created, modified }: DocumentProperties, identifier: string, spine: readonly Item[], pictures: readonly PictureFile[], cover: PictureFile | undefined, isRtl: boolean): XmlElement {
  const said = (name: string, text: string | undefined): XmlElement[] => (text?.trim() ? [xml(name, null, text.trim())] : []), meta = (property: string, text: string): XmlElement => xml('meta', { property }, text);
  const words = [...new Set([...(subject ? [subject] : []), ...(keywords ?? '').split(/[,;]/)].map((word) => word.trim()).filter(Boolean))], day = timeOf(created)?.slice(0, 10);
  return xml('package', { xmlns: 'http://www.idpf.org/2007/opf', version: '3.0', 'unique-identifier': 'id' },
    xml('metadata', { 'xmlns:dc': 'http://purl.org/dc/elements/1.1/' },
      xml('dc:identifier', { id: 'id' }, identifier), said('dc:title', title), said('dc:language', language), said('dc:creator', author), said('dc:description', description), words.map((word) => xml('dc:subject', null, word)),
      said('dc:publisher', company), said('dc:date', day), meta('dcterms:modified', timeOf(modified) ?? timeOf(created) ?? timeOf(new Date().toISOString())!),
      meta('schema:accessMode', 'textual'), pictures.length ? meta('schema:accessMode', 'visual') : undefined, ['tableOfContents', 'readingOrder', 'structuralNavigation'].map((each) => meta('schema:accessibilityFeature', each)),
      meta('schema:accessibilityHazard', 'unknown'), cover ? xml('meta', { name: 'cover', content: idOf(cover.name) }) : undefined),
    xml('manifest', null,
      xml('item', { id: 'nav', href: 'nav.xhtml', 'media-type': 'application/xhtml+xml', properties: 'nav' }), xml('item', { id: 'style', href: 'style.css', 'media-type': 'text/css' }),
      spine.map(({ name, hasMath }) => xml('item', { id: idOf(name), href: name, 'media-type': 'application/xhtml+xml', properties: hasMath ? 'mathml' : undefined })),
      pictures.map((picture) => xml('item', { id: idOf(picture.name), href: picture.name, 'media-type': picture.type, properties: picture === cover ? 'cover-image' : undefined }))),
    xml('spine', { 'page-progression-direction': isRtl ? 'rtl' : undefined }, spine.map(({ name }) => xml('itemref', { idref: idOf(name) }))));
}
const idOf = (name: string): string => name.replace(/\.\w+$/, '').replace('images/', 'image');
