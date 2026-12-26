// Slides from Markdown: `createPresentation(fromMarkdown(text))`, or with a design: { ...fromMarkdown(text), theme, design }.
//
//   # The Bench            a title slide, and further on the beginning of a section
//   ## Why now             a slide, with what is below it: text, lists, a table, pictures
//   <!-- Ask who came by train. -->        what the speaker is to say there
//
// Without any `##`, each `#` is a slide. A rule between two texts makes the second a slide of its own as well.
import type { DocumentProperties, Media } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { frontMatter } from '../../core/markdown/front-matter.ts';
import { markdownToHtml } from '../../core/markdown/html.ts';
import { DEFAULT_TABLE_STYLE } from '../../core/drawing/paint/table-styles.ts';
import { decodeFile } from '../../core/package/encoding.ts';
import { elements, textContent, type XmlElement } from '../../core/package/xml.ts';
import { isParagraph, type Block, type RichText } from '../../core/text/text.ts';
import { DOT, font, picture, type NewSlide, type SlideContent } from '../content.ts';
import { openPieces, type HtmlPiece } from '../edit/clipboard/html-in.ts';

export interface MarkdownSlidesOptions {
  readonly pictures?: Readonly<Record<string, Media>>; // by the addresses that the text has for them
}

const HEADS = '<style>th:not([align]) { text-align: left }</style>'; // browsers center them

interface Draft { layout?: string; title?: RichText; notes: string[]; pieces: HtmlPiece[]; section?: string }

export function fromMarkdown(source: string | Uint8Array, { pictures = {} }: MarkdownSlidesOptions = {}): { readonly slides: NewSlide[]; readonly properties: DocumentProperties } {
  const { properties, rest } = frontMatter(typeof source === 'string' ? source : decodeFile(source).text), html = HEADS + markdownToHtml(rest).replace(/<!--([^]*?)(?:-->|$)/g, '<aside>$1</aside>');
  const { root, piecesOf } = openPieces(html, { code: font('Consolas'), resource: (url) => entryOf(pictures, url) });
  const all = [...bodyOf(root)], hasSmall = all.some(({ name }) => name === 'h2'), drafts: Draft[] = [];
  const begin = (draft: Partial<Draft> = {}): Draft => { const made = { notes: [], pieces: [], ...draft }; drafts.push(made); return made; };
  for (const element of all) {
    const { name } = element;
    if (name === 'h1' || name === 'h2') {
      const isPart = name === 'h1' && hasSmall, isFirst = !drafts.length, said = textContent(element).trim();
      begin({ title: titleOf(piecesOf(element)), ...(isPart && { layout: isFirst ? 'Title Slide' : 'Section Header', ...(!isFirst && { section: said }) }) });
    } else if (name === 'hr') begin();
    else if (name === 'aside') (drafts.at(-1) ?? begin()).notes.push(textContent(element).trim());
    else (drafts.at(-1) ?? begin()).pieces.push(...piecesOf(element));
  }
  return { slides: drafts.filter(({ title, pieces, notes }) => title || pieces.length || notes.length).flatMap(slidesOf), properties };
}

const bodyOf = (root: XmlElement): Iterable<XmlElement> => {
  const inner = root.name === 'body' ? root : [...elements(root)].find(({ name }) => name === 'body' || name === 'html');
  return !inner ? elements(root) : inner.name === 'html' ? bodyOf(inner) : elements(inner);
};

const titleOf = (pieces: readonly HtmlPiece[]): RichText => {
  const [first] = pieces;
  return first && 'text' in first ? { blocks: first.text.blocks.map((block) => (isParagraph(block) ? { ...block, content: block.content.map(({ props: { bold: _, ...props }, ...inline }) => ({ ...inline, props })) } : block)) } : { blocks: [] };
};

// All text goes into one place, the first table or picture beside it. Each further one gets a slide with the same title.
function slidesOf({ title, layout, section, notes, pieces }: Draft): NewSlide[] {
  const blocks = pieces.flatMap((piece): readonly Block[] => ('text' in piece ? piece.text.blocks.map(listed) : [])), [first, ...others] = pieces.flatMap(objectOf);
  const slide = (content: readonly SlideContent[]): NewSlide => ({ ...(title && { title }), content });
  return [
    { ...slide([...(blocks.length ? [{ blocks }] : []), ...(first ? [first] : [])]), ...(layout && { layout }), ...(section && { section }), ...(notes.length && { notes: notes.join('\n') }) },
    ...others.map((object) => slide([object])),
  ];
}

const listed = (block: Block): Block => (isParagraph(block) && block.props.bullet?.type === 'character' ? { ...block, props: { ...block.props, bullet: DOT } } : block);

const objectOf = (piece: HtmlPiece): SlideContent[] => ('table' in piece ? [{ type: 'table', name: 'Table', locks: ['group'], table: { style: DEFAULT_TABLE_STYLE, ...piece.table } }]
  : 'picture' in piece ? [picture(piece.picture, { ...(piece.description !== undefined && { description: piece.description }) })] : []);
