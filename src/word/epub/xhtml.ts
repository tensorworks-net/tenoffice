// What the HTML writer makes of a document, as the pages of a book: looks become classes, pictures files, and links find the page that
// their target is on. A page has to be valid XML and HTML, or readers show nothing of it.
import { entryOf, setEntry } from '../../core/entries.ts';
import { html } from '../../core/html/write.ts';
import { VOID } from '../../core/html/parse.ts';
import { safeLink } from '../../core/links.ts';
import { isElement, serialize, textContent, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { PictureFiles } from './pictures.ts';
import { directionIn, type Classes } from './styles.ts';

export interface PageFile {
  readonly name: string;                   // 'chapter1.xhtml'
  readonly nodes: readonly XmlNode[];
}
export interface Heading {
  readonly level: number;
  readonly text: string;
  readonly href: string;
}
interface Place { readonly file: string; readonly id: string }

const HEADING = /^h[1-6]$/, TEXTS = /^(?:p|span|h[1-6])$/, BLOCK = /^(?:div|table|ul|ol|p|h[1-6]|hr|blockquote|pre|section)$/, NAME = /^[A-Za-z_][\w.-]*$/, UNKNOWN = new Set(['summary', 'data-src', 'cite']); // that HTML no longer has, and who has changed something, which is no address
const KINDS: Readonly<Record<string, string>> = { 'doc-noteref': 'noteref', 'doc-endnotes': 'footnotes' }; // what readers show in a window of its own

export function* sourcesIn(nodes: readonly XmlNode[]): Generator<string> {
  for (const node of nodes.filter(isElement)) {
    if (node.name === 'img' && node.attributes.src !== undefined) yield node.attributes.src;
    yield* sourcesIn(node.children);
  }
}

export class Pages {
  readonly headings: Heading[] = [];
  readonly #classes: Classes;
  readonly #pictures: PictureFiles;
  readonly #places = new Map<string, Place>(); // by the names that the document has for them
  readonly #taken = new Set<string>();     // names of places
  readonly #written = new Set<string>();
  #file = '';
  #count = 0;

  constructor(files: readonly PageFile[], classes: Classes, pictures: PictureFiles) {
    [this.#classes, this.#pictures] = [classes, pictures];
    for (const { name, nodes } of files) this.#collect(name, nodes);
  }
  #collect(file: string, nodes: readonly XmlNode[]): void {
    for (const { attributes: { id }, children } of nodes.filter(isElement)) {
      if (id !== undefined && !this.#places.has(id)) {
        const place = { file, id: NAME.test(id) && !this.#taken.has(id) ? id : this.#unused('place') };
        this.#taken.add(place.id);
        this.#places.set(id, place);
      }
      this.#collect(file, children);
    }
  }

  // The page as text, and whether there are formulas in it.
  write({ name, nodes }: PageFile, title: string, language: string, isRtl: boolean): { readonly text: string; readonly hasMath: boolean } {
    this.#file = name;
    const from = this.headings.length, body = nodes.flatMap((node) => ['\n', ...this.#node(node)]), text = pageOf(this.headings[from]?.text ?? title, language, isRtl, [...body, '\n']);
    return { text, hasMath: text.includes('<math ') };
  }

  #node(node: XmlNode): XmlNode[] {
    if (typeof node === 'string') return [node];
    if ('raw' in node) return [];
    if (node.name === 'math') return [{ ...node, attributes: { xmlns: 'http://www.w3.org/1998/Math/MathML', ...node.attributes } }];
    if (node.name === 'img') return this.#picture(node);
    const href = node.name === 'a' ? this.#href(node.attributes.href) : undefined, attributes = this.#attributes(node, href), children = node.children.flatMap((child) => this.#node(child));
    // A link that leads nowhere, or is only a place that links lead to.
    if (node.name === 'a' && href === undefined) return Object.keys(attributes).length ? [filled('span', attributes, children)] : children;
    if (HEADING.test(node.name)) {
      const text = textContent(node).replace(/\s+/g, ' ').trim();
      if (text) this.headings.push({ level: Number(node.name.slice(1)), text, href: `${this.#file}#${attributes.id ??= this.#unused('heading')}` });
    }
    // A text box in a line of text has a list or a table in it.
    if (!TEXTS.test(node.name) || !children.some(hasBlock)) return [filled(node.name, attributes, children)];
    return [filled('div', { ...attributes, ...(HEADING.test(node.name) && { role: 'heading', 'aria-level': node.name.slice(1) }) }, children)];
  }

  #attributes({ attributes }: XmlElement, href?: string): Record<string, string> {
    const result: Record<string, string> = {}, { style, class: names, id, role, lang } = attributes;
    for (const name in attributes) if (!UNKNOWN.has(name) && !/^(?:style|class|id|href)$/.test(name)) setEntry(result, name, entryOf(attributes, name)!);
    const direction = style?.includes('direction') ? directionIn(style) : undefined, look = [names, style && this.#classes.of(style)].filter(Boolean).join(' '), place = id === undefined ? undefined : this.#places.get(id)!;
    if (look) result.class = look;
    if (direction) result.dir = direction;
    if (href !== undefined) result.href = href;
    if (lang !== undefined) result['xml:lang'] = lang;
    const kind = role && entryOf(KINDS, role);
    if (kind) result['epub:type'] = names === 'endnotes' ? names : kind;
    if (place && place.file === this.#file && !this.#written.has(place.id)) { this.#written.add(place.id); result.id = place.id; }
    return result;
  }
  #unused(kind: string): string {
    let id: string;
    do id = `${kind}${++this.#count}`; while (this.#taken.has(id));
    this.#taken.add(id);
    return id;
  }

  #href(href: string | undefined): string | undefined {
    if (href === undefined) return undefined;
    if (href.startsWith('#')) {
      const name = href.slice(1), place = this.#places.get(name) ?? this.#places.get(decoded(name));
      return place && (place.file === this.#file ? `#${place.id}` : `${place.file}#${place.id}`);
    }
    // What was beside the document is not in the book.
    try { return safeLink(href) === undefined ? undefined : new URL(href).href; } catch { return undefined; }
  }

  #picture(node: XmlElement): XmlNode[] {
    const file = this.#pictures.of(node.attributes.src), { src: _, ...attributes } = this.#attributes(node), { alt = '', ...rest } = attributes;
    return file ? [html('img', { src: file.name, alt, ...rest })] : alt ? [html('span', null, alt)] : [];
  }
}

const hasBlock = (node: XmlNode): boolean => isElement(node) && (BLOCK.test(node.name) || node.children.some(hasBlock));
const decoded = (name: string): string => { try { return decodeURIComponent(name); } catch { return name; } };

// Some programs read the pages as HTML, to which <span/> is one that begins and does not end.
const filled = (name: string, attributes: Record<string, string>, children: readonly XmlNode[]): XmlElement => ({ name, attributes, children: children.length || VOID.has(name) ? children : [''] });

export function pageOf(title: string, language: string, isRtl: boolean, body: readonly XmlNode[]): string {
  const root = html('html', { xmlns: 'http://www.w3.org/1999/xhtml', 'xmlns:epub': 'http://www.idpf.org/2007/ops', lang: language, 'xml:lang': language, ...(isRtl && { dir: 'rtl' }) },
    '\n', html('head', null, html('title', null, title), html('link', { rel: 'stylesheet', type: 'text/css', href: 'style.css' })), '\n', html('body', null, [...body]), '\n');
  return `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n${serialize(root)}\n`;
}

// The table of contents, as lists within lists: below a heading stands what is less than it, however much less.
export function contentsOf(headings: readonly Heading[]): XmlElement {
  interface Item extends Heading { readonly inside: Item[] }
  const all: Item[] = [], open: Item[] = [];
  for (const heading of headings) {
    const item = { ...heading, inside: [] };
    while (open.length && open.at(-1)!.level >= heading.level) open.pop();
    (open.at(-1)?.inside ?? all).push(item);
    open.push(item);
  }
  const list = (items: readonly Item[]): XmlElement => html('ol', null, items.map(({ href, text, inside }) => html('li', null, html('a', { href }, text), inside.length ? list(inside) : undefined)));
  return list(all);
}
