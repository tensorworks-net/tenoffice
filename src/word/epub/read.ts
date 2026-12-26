// Reads a book: all its pages as one, with a page break between them, for the reader of web pages. What most of them have in common is the
// usual look of the document; a page with other styles, such as the title, keeps its own.
import type { ReadOptions } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { readDataUrl, type HtmlPage, type Resource } from '../../core/html/page.ts';
import { parsePage } from '../../core/html/parse.ts';
import { child, elements, isElement, textContent, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { readPage } from '../html/read.ts';
import type { WordDocument } from '../model.ts';
import { addressOf, Book, placeOf, propertiesOf, type BookFile, type Place } from './book.ts';

const PAGE = 'application/xhtml+xml', PAGES = new Set([PAGE, 'text/html', 'text/x-oeb1-document', 'application/xml', 'text/xml']);
const MOST_IMPORTED = 8;                   // style sheets within one another

interface Chapter {
  readonly file: BookFile;
  readonly root: XmlElement;
  readonly styles: string;
}

export function read(data: Uint8Array, { onWarning }: ReadOptions = {}): WordDocument {
  const book = new Book(data), chapters: Chapter[] = [], seen = new Set<string>();
  for (const file of book.spine) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    if (PAGES.has(file.type) || /\.x?html?$/i.test(file.path)) {
      const { root } = parsePage(book.text(file.path), true);
      chapters.push({ file, root, styles: stylesOf(book, file, root) });
    } else if (file.type.startsWith('image/')) chapters.push({ file, root: pageOf(file), styles: '' });
    else onWarning?.({ message: `A page of the kind ${file.type} is left out`, where: file.path });
  }
  const names = new Names(chapters), contents = new Map(book.contents().map(({ place, level }) => [keyOf(place), level])), pictures = new Set<string>();
  const bodies = chapters.map((chapter) => new Pages(chapter.file, names, contents, pictures).body(chapter.root));

  // The styles that go with most of the text are those of the document.
  const sizes = new Map<string, number>(), lookOf = ({ root, styles }: Chapter): string => JSON.stringify([styles, root.attributes, child(root, 'body')?.attributes]);
  for (const chapter of chapters) sizes.set(lookOf(chapter), (sizes.get(lookOf(chapter)) ?? 0) + book.text(chapter.file.path).length);
  const usual = [...sizes].reduce((most, each) => (each[1] > most[1] ? each : most), ['', 0])[0], common = chapters.find((chapter) => lookOf(chapter) === usual);

  const { cover } = book, content: XmlElement[] = cover && !pictures.has(cover.path) && cover.type.startsWith('image/') ? [...elements(child(pageOf(cover), 'body'))] : [];
  chapters.forEach((chapter, i) => {
    const body = bodies[i]!;
    const place = { id: names.of({ path: chapter.file.path, id: '' }), ...(content.length && { style: 'page-break-before:always' }) };
    content.push({ name: 'section', attributes: place, children: lookOf(chapter) === usual ? body.children : [{ ...chapter.root, children: [headOf(chapter.styles), body] }] });
  });

  const properties = propertiesOf(book.metadata), { language } = properties, { id: _, ...looks } = common ? child(common.root, 'body')?.attributes ?? {} : {};
  const root: XmlElement = {
    name: 'html', attributes: { ...(typeof language === 'string' && { lang: language }), ...common?.root.attributes },
    children: [headOf(common?.styles ?? ''), { name: 'body', attributes: looks, children: content }],
  };
  const document = readPage({ root, quirks: false, resource: (url) => resourceOf(book, url) });
  return { ...document, properties: { ...document.properties, ...properties } };
}

const headOf = (styles: string): XmlElement => ({ name: 'head', attributes: {}, children: [{ name: 'style', attributes: {}, children: [styles] }] });
const pageOf = ({ path }: BookFile): XmlElement => ({
  name: 'html', attributes: {}, children: [{ name: 'body', attributes: {}, children: [{ name: 'p', attributes: { style: 'text-align:center' }, children: [{ name: 'img', attributes: { src: addressOf(path), alt: '' }, children: [] }] }] }],
});

function resourceOf(book: Book, url: string): Resource | undefined {
  if (/^data:/i.test(url)) return readDataUrl(url);
  const place = placeOf(url, ''), data = url.startsWith('book:') && place ? book.data(place.path) : undefined;
  return data && place && { type: book.typeOf(place.path), data };
}

// ---- style sheets ----

function stylesOf(book: Book, { path }: BookFile, root: XmlElement): string {
  const sheet = (path: string, depth: number): string => book.text(path).replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)(?=["')\s;])[^;]*;/gi, (_, href: string) => {
    const place = depth < MOST_IMPORTED ? placeOf(href, path) : undefined;
    return place ? sheet(place.path, depth + 1) : '';
  });
  return elements(child(root, 'head')).map((element) => {
    const { name, attributes: { rel = '', href = '', media = '' } } = element, place = placeOf(href, path);
    if (/print/i.test(media)) return '';
    if (name === 'style') return textContent(element).replace(/<!\[CDATA\[|\]\]>/g, '');
    return name === 'link' && /\bstylesheet\b/i.test(rel) && !/\balternate\b/i.test(rel) && place ? sheet(place.path, 0) : '';
  }).join('\n');
}

// ---- pages ----

const keyOf = ({ path, id }: Place): string => `${path}#${id}`;

// Each page has names of its own, and two may have the same one.
class Names {
  readonly #names = new Map<string, string>(); // by place
  readonly #taken = new Set<string>();

  constructor(chapters: readonly Chapter[]) {
    for (const { file: { path }, root } of chapters) {
      const visit = (element: XmlElement): void => { for (const inner of elements(element)) { if (inner.attributes.id) this.#add({ path, id: inner.attributes.id }, inner.attributes.id); visit(inner); } };
      visit(root);
    }
    chapters.forEach(({ file: { path } }, i) => this.#add({ path, id: '' }, `chapter${i + 1}`));
  }
  #add(place: Place, wanted: string): void {
    if (this.#names.has(keyOf(place))) return;
    let name = wanted;
    for (let i = this.#names.size; this.#taken.has(name); i++) name = `${wanted}-${i}`;
    this.#taken.add(name);
    this.#names.set(keyOf(place), name);
  }
  of(place: Place): string { return this.#names.get(keyOf(place)) ?? this.#names.get(keyOf({ ...place, id: '' })) ?? ''; }
}

// What books say of notes, in the words of ARIA, which the reader of pages knows.
const ROLES: Readonly<Record<string, string>> = { noteref: 'doc-noteref', footnote: 'doc-footnote', endnote: 'doc-endnote', rearnote: 'doc-endnote', footnotes: 'doc-endnotes', endnotes: 'doc-endnotes', rearnotes: 'doc-endnotes' };
const HEADING = /^h[1-6]$/, HOLDER = /^(?:p|div)$/, BLOCK = /^(?:p|div|h[1-6]|table|ul|ol|dl|section|blockquote|pre|figure)$/, LONGEST = 300;

class Pages {
  readonly #file: BookFile;
  readonly #names: Names;
  readonly #contents: ReadonlyMap<string, number>;
  readonly #pictures: Set<string>;         // that are on any page

  constructor(file: BookFile, names: Names, contents: ReadonlyMap<string, number>, pictures: Set<string>) {
    [this.#file, this.#names, this.#contents, this.#pictures] = [file, names, contents, pictures];
  }

  body(root: XmlElement): XmlElement { return this.#element(child(root, 'body') ?? { name: 'body', attributes: {}, children: [] }); }

  #node(node: XmlNode): XmlNode { return isElement(node) ? this.#element(node) : node; }

  #element(element: XmlElement): XmlElement {
    const picture = element.name === 'svg' ? onlyPicture(element) : undefined, { name, attributes, children } = picture ?? element, { id, href, src } = attributes, changed: Record<string, string> = { ...attributes };
    if (id) changed.id = this.#names.of({ path: this.#file.path, id });
    if (name === 'a' && href !== undefined) { const place = placeOf(href, this.#file.path), known = place && this.#names.of(place); if (known) changed.href = `#${encodeURIComponent(known)}`; else if (place) delete changed.href; }
    if (name === 'img' && src !== undefined) changed.src = this.#address(src);
    if (name === 'image') for (const key of ['href', 'xlink:href'] as const) if (changed[key] !== undefined) changed[key] = this.#address(changed[key]);
    const role = (attributes['epub:type'] ?? '').split(/\s+/).map((type) => entryOf(ROLES, type)).find(Boolean), level = role || attributes.role || !HOLDER.test(name) ? undefined : this.#levelOf(element);
    if (role && !attributes.role) changed.role = role;
    if (level !== undefined) { changed.role = 'heading'; changed['aria-level'] = String(level); }
    return { name, attributes: changed, children: children.map((child) => this.#node(child)) };
  }

  // Many books have headings that are only large paragraphs, but the table of contents leads to them.
  #levelOf(element: XmlElement): number | undefined {
    if (!this.#contents.size) return undefined;
    let level: number | undefined, isText = true;
    const visit = ({ attributes: { id }, children }: XmlElement): void => {
      if (id !== undefined) level ??= this.#contents.get(keyOf({ path: this.#file.path, id }));
      for (const inner of children.filter(isElement)) { if (HEADING.test(inner.name) || BLOCK.test(inner.name)) isText = false; if (isText) visit(inner); }
    };
    visit(element);
    if (level === undefined || !isText) return undefined;
    const { length } = textContent(element).trim();
    return length && length <= LONGEST ? level : undefined;
  }

  #address(url: string): string {
    const place = placeOf(url, this.#file.path);
    if (!place) return url;
    this.#pictures.add(place.path);
    return addressOf(place.path);
  }
}

// Covers are often a picture in a drawing, which makes it as large as the screen.
function onlyPicture(svg: XmlElement): XmlElement | undefined {
  const inside = elements(svg).filter(({ name }) => !/^(?:title|desc|metadata|defs)$/.test(name)), [only] = inside, href = only?.attributes['xlink:href'] ?? only?.attributes.href;
  return inside.length === 1 && only?.name === 'image' && href !== undefined ? { name: 'img', attributes: { src: href, alt: textContent(child(svg, 'title')).trim() }, children: [] } : undefined;
}
