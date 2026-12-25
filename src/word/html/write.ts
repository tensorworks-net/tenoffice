// Writes a page: headings, lists, tables and links as the elements that HTML has for them, and how it looks as inline
// styles, which every program understands that the page is pasted into. Pictures are in the page itself.
import type { WriteOptions } from '../../core/document/document.ts';
import { resolveColor, toHex, type ColorContext } from '../../core/color.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { html, writeHtml } from '../../core/html/write.ts';
import type { XmlElement, XmlNode } from '../../core/package/xml.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { FieldStart, Note, SectionProps, WordDocument } from '../model.ts';
import { linkOf } from '../fields/instruction.ts';
import { formatNumber, resolveParagraph, resolveRun, styleSheet } from '../resolve/index.ts';
import { embedsIn } from '../walk.ts';
import { BlockWriter } from './write-blocks.ts';
import { InlineWriter } from './write-inline.ts';
import { characterCss, inheritedCss, points, written, type Css } from './write-look.ts';
import { PictureWriter } from './write-pictures.ts';

export interface WriteHtmlOptions extends WriteOptions {
  readonly plain?: boolean;                // what things are, but not how they look
  readonly fonts?: Fonts;                  // with them shapes, charts and old pictures are shown too: they have to be painted
}

// What all parts of the writer share.
export class Page {
  readonly document: WordDocument;
  readonly colors: ColorContext;
  readonly isPlain: boolean;
  readonly inline: InlineWriter;
  readonly pictures: PictureWriter;
  readonly blocks: BlockWriter;
  readonly language: string | undefined;
  readonly #linked: ReadonlySet<string>;   // the bookmarks that links lead to
  readonly #notes: { readonly note: Note; readonly number: number }[] = [];
  readonly #counts = { footnote: 0, endnote: 0 };

  constructor(document: WordDocument, text: RichText, around: Css, isPlain: boolean) {
    [this.document, this.isPlain] = [document, isPlain];
    this.colors = styleSheet(document).colors;
    this.language = document.defaults.character.language;
    this.inline = new InlineWriter(this);
    this.blocks = new BlockWriter(this, around);
    this.pictures = new PictureWriter(document, isPlain, (inner) => this.blocks.text(inner));
    this.#linked = linkedIn([text, ...notesIn(text)]);
  }

  isLinked(name: string): boolean { return this.#linked.has(name); }

  // Where a note is called. The note itself comes at the end.
  note(note: Note): XmlElement {
    const number = ++this.#counts[note.type], { name, sign } = this.#nameOf(note, number);
    this.#notes.push({ note, number });
    return html('sup', null, html('a', { href: `#${name}`, id: `${name}ref`, role: 'doc-noteref' }, note.mark || sign));
  }
  #nameOf({ type }: Note, number: number): { readonly name: string; readonly sign: string } {
    const { settings } = this.document, format = (type === 'footnote' ? settings.footnotes : settings.endnotes)?.format ?? (type === 'footnote' ? 'decimal' : 'lowerRoman');
    return { name: `${type}${number}`, sign: formatNumber(number, format) };
  }

  notes(): XmlNode[] {
    const items = { footnote: [] as XmlElement[], endnote: [] as XmlElement[] };
    for (let i = 0; i < this.#notes.length; i++) { // a note may have others
      const { note, number } = this.#notes[i]!, { name } = this.#nameOf(note, number), back = html('a', { href: `#${name}ref`, role: 'doc-backlink', 'aria-label': 'Back' }, '↩');
      const nodes = this.blocks.text(withoutMark(note.content)), last = nodes.at(-1), hasText = typeof last === 'object' && 'name' in last && last.name === 'p';
      items[note.type].push(html('li', { id: name }, hasText ? [...nodes.slice(0, -1), { ...last, children: [...last.children, ' ', back] }] : [...nodes, html('p', null, back)]));
    }
    return (['footnote', 'endnote'] as const).flatMap((kind) => (items[kind].length ? [html('section', { class: `${kind}s`, role: 'doc-endnotes', 'aria-label': kind === 'footnote' ? 'Footnotes' : 'Endnotes' }, html('hr'), html('ol', null, items[kind]))] : []));
  }
}

// ---- pages and pieces ----

export async function write(document: WordDocument, { plain = false, fonts }: WriteHtmlOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const { body, properties, background, defaults: { character: { language } } } = document, base = plain ? {} : baseCss(document), page = new Page(document, body, base, plain);
  if (fonts) await page.pictures.prepare([body, ...notesIn(body)], fonts);
  const nodes = page.blocks.text(body), notes = page.notes(), title = properties.title || headingIn(document) || 'Document', color = background && !('auto' in background) ? { 'background-color': `#${toHex(resolveColor(background, page.colors)).toLowerCase()}` } : {};
  const named = (name: string, content: string | undefined): XmlNode[] => (content ? [html('meta', { name, content })] : []);
  const root = html('html', language && language !== 'x-none' ? { lang: language } : null, '\n',
    html('head', null, [
      html('meta', { charset: 'utf-8' }), html('meta', { name: 'viewport', content: 'width=device-width' }), html('title', null, title), ...named('author', properties.author), ...named('description', properties.description), ...named('keywords', properties.keywords),
      ...(plain ? [] : [html('style', null, `\n${pageRule(document.section)}\nbody { max-width: ${points(document.section.width - document.section.marginLeft - document.section.marginRight)}; margin: 0 auto; padding: 1em }\nimg { max-width: 100% }\n`)]),
    ].flatMap((each) => ['\n', each]), '\n'), '\n',
    html('body', plain ? null : { style: written({ ...base, ...color }) }, [...nodes, ...notes].flatMap((node) => ['\n', node]), '\n'), '\n');
  return new TextEncoder().encode(`<!DOCTYPE html>\n${writeHtml(root)}\n`);
}

// What the clipboard gets. Every paragraph says all about itself, for it is not known what will be around it.
export function writeFragment(document: WordDocument, text: RichText = document.body, { plain = false }: Pick<WriteHtmlOptions, 'plain'> = {}): string {
  const page = new Page(document, text, {}, plain), { blocks } = text, [only] = blocks;
  // Part of a paragraph is no paragraph.
  const nodes = blocks.length === 1 && isParagraph(only) && only.open ? unwrapped(page.blocks.text(text)) : page.blocks.text(text);
  return [...nodes, ...page.notes()].map(writeHtml).join('');
}
function unwrapped(nodes: readonly XmlNode[]): readonly XmlNode[] {
  const [only] = nodes;
  if (nodes.length !== 1 || typeof only !== 'object' || !('name' in only) || !/^(?:p|h[1-6])$/.test(only.name)) return nodes;
  const css = (only.attributes.style ?? '').split(';').filter((each) => /^(?:font|color|letter-spacing|text-transform|white-space)/.test(each)).join(';');
  return css ? [html('span', { style: css }, only.children)] : only.children;
}

const baseCss = (document: WordDocument): Css => {
  const paragraph = resolveParagraph(document, {}), { indentFirst: _, ...props } = paragraph.props;
  return { ...characterCss(resolveRun(document, {}, paragraph), styleSheet(document).colors), ...inheritedCss(props) };
};
const pageRule = ({ width, height, marginTop, marginRight, marginBottom, marginLeft }: SectionProps): string => `@page { size: ${points(width)} ${points(height)}; margin: ${[marginTop, marginRight, marginBottom, marginLeft].map((each) => points(Math.abs(each))).join(' ')} }`;

// ---- what is in a text ----

function* notesIn(text: RichText): Generator<RichText> {
  for (const { embed } of embedsIn(text)) if (embed.type === 'footnote' || embed.type === 'endnote') { yield (embed as Note).content; yield* notesIn((embed as Note).content); }
}

function linkedIn(texts: readonly RichText[]): Set<string> {
  const names = new Set<string>(), add = (name: string | undefined): void => { if (name) names.add(name); };
  const visit = (text: RichText): void => {
    for (const block of text.blocks) if (isParagraph(block)) for (const { props } of block.content) if (props.link && props.link.url === undefined) add(props.link.anchor);
    for (const { embed, props } of embedsIn(text)) {
      if (props.link && props.link.url === undefined) add(props.link.anchor);
      if (embed.type === 'fieldStart') { const link = linkOf((embed as FieldStart).instruction); if (link && link.url === undefined) add(link.anchor); }
      if (embed.type === 'table') for (const row of (embed as unknown as { readonly rows: readonly { readonly cells: readonly { readonly content: RichText }[] }[] }).rows) for (const { content } of row.cells) visitParagraphs(content);
    }
  };
  const visitParagraphs = (text: RichText): void => { for (const block of text.blocks) if (isParagraph(block)) for (const { props } of block.content) if (props.link && props.link.url === undefined) add(props.link.anchor); };
  texts.forEach(visit);
  return names;
}

// The number that a note begins with is that of the list which it is in.
function withoutMark({ blocks }: RichText): RichText {
  const [first, ...others] = blocks;
  if (!isParagraph(first)) return { blocks };
  const at = first.content.findIndex(({ embed }) => embed?.type === 'noteMark'), rest = first.content.filter((_, i) => i !== at), next = rest[at];
  if (at < 0) return { blocks };
  if (next?.text !== undefined && /^[ \t\u00a0]/.test(next.text)) rest[at] = { ...next, text: next.text.slice(1) };
  return { blocks: [{ ...first, content: rest.filter(({ text }) => text !== '') }, ...others] };
}

function headingIn(document: WordDocument): string | undefined {
  for (const block of document.body.blocks) {
    if (!isParagraph(block) || !/^(?:title|heading 1)$/i.test(document.styles[block.props.style ?? '']?.name ?? '')) continue;
    const text = block.content.map(({ text = '' }) => text).join('').replace(/\s+/g, ' ').trim();
    if (text) return text.slice(0, 200);
  }
  return undefined;
}
