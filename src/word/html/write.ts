// Writes a page: headings, lists, tables and links as the elements that HTML has for them. How they look is first written as
// inline styles, which every program understands that they are pasted into. In a file these become rules and classes, as
// somebody would write them who publishes it. Pictures are in the page itself.
import type { Media, WriteOptions } from '../../core/document/document.ts';
import type { ColorContext } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { className, withClasses } from '../../core/html/classes.ts';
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
import { mailBody } from './mail.ts';
import { InlineWriter } from './write-inline.ts';
import { WordLists } from './word-lists.ts';
import { characterCss, colorText, inheritedCss, points, sides, type Css } from './write-look.ts';
import { PictureWriter } from './write-pictures.ts';

export interface WriteHtmlOptions extends WriteOptions {
  readonly for?: 'page' | 'mail';          // default 'page': looks are rules and classes in its head. In a mail each element has its own, and the text is in a table
  readonly plain?: boolean;                // what things are, but not how they look
  readonly fonts?: Fonts;                  // with them shapes, charts and old pictures are shown too: they have to be painted
  readonly picture?: (id: string, media: Media) => string; // the address of one that is kept elsewhere, and not in the page
  readonly formulas?: 'mathml' | 'latex' | 'text'; // elements that browsers show, which is usual, what MathJax and its like want: <span class="math inline">\(x\)</span>, or as one types them: x^2
  readonly linked?: boolean;               // pictures that the document only has the address of are fetched by whoever shows the page
}

interface PageOptions extends Pick<WriteHtmlOptions, 'picture' | 'linked' | 'formulas'> { readonly isNamed?: boolean; readonly isForWord?: boolean }
const USUAL_NAMES = /^(?:normal(?: table)?|heading \d|(?:followed)?hyperlink|default paragraph font|strong|emphasis)$/i;

// What all parts of the writer share.
export class Page {
  readonly document: WordDocument;
  readonly colors: ColorContext;
  readonly isPlain: boolean;
  readonly formulas: NonNullable<WriteHtmlOptions['formulas']>;
  readonly isNamed: boolean;               // elements have the styles of the document as classes
  readonly inline: InlineWriter;
  readonly pictures: PictureWriter;
  readonly lists: WordLists | undefined;   // for the clipboard: a page has nothing that only Word reads
  readonly blocks: BlockWriter;
  readonly language: string | undefined;
  readonly #linked: ReadonlySet<string>;   // the bookmarks that links lead to
  readonly #notes: { readonly note: Note; readonly number: number }[] = [];
  readonly #counts = { footnote: 0, endnote: 0 };

  constructor(document: WordDocument, text: RichText, around: Css, isPlain: boolean, options: PageOptions = {}) {
    [this.document, this.isPlain, this.formulas, this.isNamed] = [document, isPlain, options.formulas ?? 'mathml', options.isNamed ?? false];
    this.colors = styleSheet(document).colors;
    this.language = document.defaults.character.language;
    this.lists = options.isForWord ? new WordLists(document) : undefined;
    this.inline = new InlineWriter(this);
    this.blocks = new BlockWriter(this, around);
    this.pictures = new PictureWriter(document, isPlain, (inner) => this.blocks.text(inner), options);
    this.#linked = linkedIn([text, ...notesIn(text)]);
  }

  isLinked(name: string): boolean { return this.#linked.has(name); }

  // For an element that a style of the document gives its looks, unless it is one that everything has, or that HTML has an element for.
  named(style: string | undefined): { readonly class?: string } {
    const name = !this.isNamed || style === undefined ? '' : entryOf(this.document.styles, style)?.name ?? '';
    return name && !USUAL_NAMES.test(name) ? { class: className(name) } : {};
  }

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

export async function write(document: WordDocument, { plain = false, for: kind = 'page', fonts, onWarning, ...options }: WriteHtmlOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const isMail = kind === 'mail' && !plain;
  tellLosses(document, onWarning, [...(plain ? ['looks'] as const : []), ...(fonts ? [] : ['shapes'] as const), 'hidden', 'comments', 'headers', 'sections', 'formatChanges', 'controls', 'fields', 'objects', 'unknown', 'parts']);
  const { body, properties, section, background, defaults: { character: { language } } } = document, base = plain ? {} : baseCss(document);
  const page = new Page(document, body, base, plain, { ...(isMail && { formulas: 'text' }), ...options, isNamed: !isMail && !plain }), nodes = await nodesOf(page, body, { fonts, onWarning });
  const title = properties.title || headingIn(document) || 'Document', ground = plain || !background || 'auto' in background ? undefined : colorText(background, page.colors), width = section.width - section.marginLeft - section.marginRight;
  if (isMail && !options.picture && page.pictures.isInPage) onWarning?.({ message: 'Pictures are in the page itself, where some programs for mail do not show them' });
  const named = (name: string, content: string | undefined): XmlNode[] => (content ? [html('meta', { name, content })] : []);
  const { nodes: content, rules } = plain || isMail ? { nodes, rules: [] } : withClasses(nodes, { leaves: isIdle, spreads: ['white-space', 'pre-wrap'] });
  const look = [pageRule(section), `body { ${ruleText({ 'max-width': points(width), margin: '0 auto', padding: '1em', ...base, ...(ground && { 'background-color': ground }) })} }`, 'img { max-width: 100% }', ...rules];
  const root = html('html', language && language !== 'x-none' ? { lang: language } : null, '\n',
    html('head', null, [
      html('meta', { charset: 'utf-8' }), html('meta', { name: 'viewport', content: 'width=device-width' }), html('title', null, title), ...named('author', properties.author), ...named('description', properties.description), ...named('keywords', properties.keywords),
      ...(plain || isMail ? [] : [html('style', null, `\n${look.join('\n')}\n`)]),
    ].flatMap((each) => ['\n', each]), '\n'), '\n',
    isMail ? mailBody(content, base, width, ground) : html('body', null, content.flatMap((node) => ['\n', node]), '\n'), '\n');
  return new TextEncoder().encode(`<!DOCTYPE html>\n${writeHtml(root)}\n`);
}
// Only Word knows it, or it is so anyway.
const isIdle = (tag: string, property: string, value: string): boolean => property.startsWith('mso-') || (tag === 'li' && property === 'margin' && value === '0');
const ruleText = (css: Css): string => Object.entries(css).map(([name, value]) => `${name}: ${value}`).join('; ');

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
  const page = new Page(document, text, {}, plain, { isForWord: !plain }), { blocks } = text, [only] = blocks;
  // Part of a paragraph is no paragraph.
  const nodes = blocks.length === 1 && isParagraph(only) && only.open ? unwrapped(page.blocks.text(text)) : page.blocks.text(text);
  const all = [...nodes, ...page.notes()], lists = page.lists?.css();
  return [...(lists ? [html('style', null, `\n${lists}\n`)] : []), ...all].map(writeHtml).join('');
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
const pageRule = ({ width, height, marginTop, marginRight, marginBottom, marginLeft }: SectionProps): string => {
  const away = (margin: number): string => points(Math.abs(margin));
  return `@page { ${ruleText({ size: `${points(width)} ${points(height)}`, ...sides('margin', [away(marginTop), away(marginRight), away(marginBottom), away(marginLeft)]) })} }`;
};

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
