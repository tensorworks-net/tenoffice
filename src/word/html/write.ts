// Writes a page: headings, lists, tables and links as the elements that HTML has for them, and how it looks as inline
// styles, which every program understands that the page is pasted into. Pictures are in the page itself.
import type { Media, WriteOptions } from '../../core/document/document.ts';
import { resolveColor, toHex, type ColorContext } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { html, writeHtml } from '../../core/html/write.ts';
import type { XmlElement, XmlNode } from '../../core/package/xml.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { FieldStart, Note, SectionProps, WordDocument } from '../model.ts';
import { linkOf } from '../fields/instruction.ts';
import { formatNumber, resolveParagraph, resolveRun, styleSheet } from '../resolve/index.ts';
import { tellLosses } from '../text/losses.ts';
import { embedsIn, textsIn } from '../walk.ts';
import { BlockWriter, TYPES } from './write-blocks.ts';
import { InlineWriter } from './write-inline.ts';
import { characterCss, inheritedCss, points, written, type Css } from './write-look.ts';
import { PictureWriter } from './write-pictures.ts';

export interface WriteHtmlOptions extends WriteOptions {
  readonly plain?: boolean;                // what things are, but not how they look
  readonly fonts?: Fonts;                  // with them shapes, charts and old pictures are shown too: they have to be painted
  readonly picture?: (id: string, media: Media) => string; // the address of one that is kept elsewhere, and not in the page
  readonly formulas?: 'mathml' | 'latex';  // elements that browsers show, which is usual, or what MathJax and its like want: <span class="math inline">\(x\)</span>
  readonly linked?: boolean;               // pictures that the document only has the address of are fetched by whoever shows the page
}

// What all parts of the writer share.
export class Page {
  readonly document: WordDocument;
  readonly colors: ColorContext;
  readonly isPlain: boolean;
  readonly isLatex: boolean;
  readonly inline: InlineWriter;
  readonly pictures: PictureWriter;
  readonly blocks: BlockWriter;
  readonly language: string | undefined;
  readonly #linked: ReadonlySet<string>;   // the bookmarks that links lead to
  readonly #notes: { readonly note: Note; readonly number: number }[] = [];
  readonly #counts = { footnote: 0, endnote: 0 };

  constructor(document: WordDocument, text: RichText, around: Css, isPlain: boolean, options: Pick<WriteHtmlOptions, 'picture' | 'linked' | 'formulas'> = {}) {
    [this.document, this.isPlain, this.isLatex] = [document, isPlain, options.formulas === 'latex'];
    this.colors = styleSheet(document).colors;
    this.language = document.defaults.character.language;
    this.inline = new InlineWriter(this);
    this.blocks = new BlockWriter(this, around);
    this.pictures = new PictureWriter(document, isPlain, (inner) => this.blocks.text(inner), options);
    this.#linked = linkedIn([text, ...notesIn(text)]);
  }

  isLinked(name: string): boolean { return this.#linked.has(name); }

  // Where a note is called. The note itself comes at the end.
  note(note: Note): XmlElement {
    const number = ++this.#counts[note.type], { name, sign } = this.#nameOf(note, number);
    this.#notes.push({ note, number });
    return html('sup', null, html('a', { href: `#${name}`, id: `${name}ref`, role: 'doc-noteref' }, note.mark || sign));
  }
  #formatOf(type: Note['type']): string {
    const { settings: { footnotes, endnotes } } = this.document;
    return (type === 'footnote' ? footnotes : endnotes)?.format ?? (type === 'footnote' ? 'decimal' : 'lowerRoman');
  }
  #nameOf({ type }: Note, number: number): { readonly name: string; readonly sign: string } {
    return { name: `${type}${number}`, sign: formatNumber(number, this.#formatOf(type)) };
  }

  // Those that were called since they were last asked for: a book has them at the end of each chapter.
  notes(): XmlNode[] {
    const items = { footnote: [] as XmlElement[], endnote: [] as XmlElement[] }, first = { footnote: 1, endnote: 1 };
    for (let i = 0; i < this.#notes.length; i++) { // a note may have others
      const { note, number } = this.#notes[i]!, { name } = this.#nameOf(note, number), back = html('a', { href: `#${name}ref`, role: 'doc-backlink', 'aria-label': 'Back' }, '↩');
      const nodes = this.blocks.text(withoutMark(note.content)), last = nodes.at(-1), hasText = typeof last === 'object' && 'name' in last && last.name === 'p';
      if (!items[note.type].length) first[note.type] = number;
      items[note.type].push(html('li', { id: name }, hasText ? [...nodes.slice(0, -1), { ...last, children: [...last.children, ' ', back] }] : [...nodes, html('p', null, back)]));
    }
    this.#notes.length = 0;
    return (['footnote', 'endnote'] as const).flatMap((kind) => (items[kind].length ? [html('section', { class: `${kind}s`, role: 'doc-endnotes', 'aria-label': kind === 'footnote' ? 'Footnotes' : 'Endnotes' }, html('hr'),
      html('ol', { type: usualType(this.#formatOf(kind)), start: first[kind] > 1 ? String(first[kind]) : undefined }, items[kind]))] : []));
  }
}

const usualType = (format: string): string | undefined => (format === 'decimal' ? undefined : entryOf(TYPES, format));

// ---- pages and pieces ----

export async function write(document: WordDocument, { plain = false, fonts, onWarning, ...options }: WriteHtmlOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  tellLosses(document, onWarning, [...(plain ? ['looks'] as const : []), ...(fonts ? [] : ['shapes'] as const), 'comments', 'headers', 'sections', 'formatChanges', 'controls', 'fields', 'objects', 'unknown', 'parts']);
  const { body, properties, background, defaults: { character: { language } } } = document, base = plain ? {} : baseCss(document), page = new Page(document, body, base, plain, options), nodes = await nodesOf(page, body, { fonts, onWarning });
  const title = properties.title || headingIn(document) || 'Document', color: Css = background && !('auto' in background) ? { 'background-color': `#${toHex(resolveColor(background, page.colors)).toLowerCase()}` } : {};
  const named = (name: string, content: string | undefined): XmlNode[] => (content ? [html('meta', { name, content })] : []);
  const root = html('html', language && language !== 'x-none' ? { lang: language } : null, '\n',
    html('head', null, [
      html('meta', { charset: 'utf-8' }), html('meta', { name: 'viewport', content: 'width=device-width' }), html('title', null, title), ...named('author', properties.author), ...named('description', properties.description), ...named('keywords', properties.keywords),
      ...(plain ? [] : [html('style', null, `\n${pageRule(document.section)}\nbody { max-width: ${points(document.section.width - document.section.marginLeft - document.section.marginRight)}; margin: 0 auto; padding: 1em }\nimg { max-width: 100% }\n`)]),
    ].flatMap((each) => ['\n', each]), '\n'), '\n',
    html('body', plain ? null : { style: written({ ...base, ...color }) }, nodes.flatMap((node) => ['\n', node]), '\n'), '\n');
  return new TextEncoder().encode(`<!DOCTYPE html>\n${writeHtml(root)}\n`);
}

// What the text says, as elements without any looks.
export const plainNodes = (document: WordDocument, options: WriteHtmlOptions = {}): Promise<XmlNode[]> => nodesOf(new Page(document, document.body, {}, true, options), document.body, options);

async function nodesOf(page: Page, text: RichText, { fonts, onWarning }: { readonly fonts?: Fonts | undefined; readonly onWarning?: WriteOptions['onWarning'] | undefined }): Promise<XmlNode[]> {
  if (fonts) await page.pictures.prepare([text, ...notesIn(text)], fonts);
  const nodes = [...page.blocks.text(text), ...page.notes()], { missing, linked } = page.pictures;
  if (missing) onWarning?.({ message: `Pictures of a kind that browsers cannot show: ${missing}` });
  if (linked) onWarning?.({ message: `Pictures that are not in the document but elsewhere, and are not fetched: ${linked}` });
  return nodes;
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

export const baseCss = (document: WordDocument): Css => {
  const paragraph = resolveParagraph(document, {}), { indentFirst: _, ...props } = paragraph.props;
  return { ...characterCss(resolveRun(document, {}, paragraph), styleSheet(document).colors), ...inheritedCss(props) };
};
const pageRule = ({ width, height, marginTop, marginRight, marginBottom, marginLeft }: SectionProps): string => `@page { size: ${points(width)} ${points(height)}; margin: ${[marginTop, marginRight, marginBottom, marginLeft].map((each) => points(Math.abs(each))).join(' ')} }`;

// ---- what is in a text ----

export function* notesIn(text: RichText): Generator<RichText> {
  for (const { embed } of embedsIn(text)) if (embed.type === 'footnote' || embed.type === 'endnote') { yield (embed as Note).content; yield* notesIn((embed as Note).content); }
}

function linkedIn(texts: readonly RichText[]): ReadonlySet<string> {
  const names = new Set<string>(), add = (link: Hyperlink | undefined): void => { if (link?.anchor && link.url === undefined) names.add(link.anchor); };
  for (const outer of texts) {
    for (const { blocks } of textsIn(outer)) {
      for (const { props, embed } of blocks.filter(isParagraph).flatMap(({ content }) => content)) {
        add(props.link);
        if (embed?.type === 'fieldStart') add(linkOf((embed as FieldStart).instruction));
      }
    }
  }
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

export function headingIn(document: WordDocument): string | undefined {
  for (const block of document.body.blocks) {
    if (!isParagraph(block) || !/^(?:title|heading 1)$/i.test(entryOf(document.styles, block.props.style ?? '')?.name ?? '')) continue;
    const text = block.content.map(({ text = '' }) => text).join('').replace(/\s+/g, ' ').trim();
    if (text) return text.slice(0, 200);
  }
  return undefined;
}
