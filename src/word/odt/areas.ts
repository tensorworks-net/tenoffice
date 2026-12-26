// The room for headers and footers. In OpenDocument they stand between the page's margin and the text and take what they
// need, but Word has to be told where the text begins: so it is worked out here how high they are, about.
import { entryOf } from '../../core/entries.ts';
import { readBorders, roomIn } from '../../core/odf/borders.ts';
import { color, length, round, type Attributes } from '../../core/odf/values.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { HeaderRoom, Table, WordDocument, WordEmbed } from '../model.ts';
import { resolveParagraph } from '../resolve/index.ts';

export type Kind = 'header' | 'footer';

const LINE = 1.15;                         // the height of a line, in sizes of its font

const spacing = (of: ParagraphProps['spaceBefore'], line: number): number => (typeof of === 'number' ? of : of && typeof of === 'object' && 'lines' in of ? Number(of.lines) * line : 0);

function lineOf({ props: { lineSpacing: said } }: { readonly props: ParagraphProps }, natural: number): number {
  if (!said || typeof said !== 'object') return natural;
  return 'exactly' in said ? said.exactly : 'atLeast' in said ? Math.max(said.atLeast, natural) : 'multiple' in said ? natural * said.multiple : natural;
}

function paragraphHeight(block: Paragraph, document: WordDocument): number {
  const resolved = resolveParagraph(document, block.props), usual = resolved.text.props.size ?? 12;
  let size = block.content.length ? 0 : block.mark?.size ?? usual, tall = 0;
  for (const { text, embed, props } of block.content) {
    if (text !== undefined || embed?.type !== 'drawing') size = Math.max(size, props.size ?? usual);
    const inner = embed as WordEmbed | undefined;
    if (inner?.type === 'drawing' && !inner.anchor) tall = Math.max(tall, inner.drawing.frame?.height ?? 0);
  }
  const line = lineOf(resolved, size * LINE);
  return Math.max(line, tall) + spacing(resolved.props.spaceBefore, line) + spacing(resolved.props.spaceAfter, line);
}

export function heightOf({ blocks }: RichText, document: WordDocument): number {
  let height = 0;
  for (const block of blocks) {
    if (isParagraph(block)) height += paragraphHeight(block, document);
    else if (block.type === 'table') for (const row of (block as unknown as Table).rows) height += Math.max(row.props.height?.points ?? 0, ...row.cells.map((cell) => heightOf(cell.content, document)));
  }
  return height;
}

// The space below the last paragraph does not count.
const lastSpace = ({ blocks }: RichText, document: WordDocument): number => {
  const last = blocks.at(-1);
  return isParagraph(last) ? spacing(resolveParagraph(document, last.props).props.spaceAfter, 12) : 0;
};

// What style:header-footer-properties says.
export function readRoom(kind: Kind, attributes: Attributes | undefined): HeaderRoom {
  const own = (name: string): number | undefined => length(entryOf(attributes, name) ?? entryOf(attributes, name.replace('fo:', 'fo_:'))), fixed = own('svg:height'), least = own('fo:min-height') ?? 0;
  // The room between it and the text is part of the height, and of what grows in it if it may.
  const dynamic = attributes?.['style:dynamic-spacing'] === 'true', gap = dynamic ? 0 : own(kind === 'header' ? 'fo:margin-bottom' : 'fo:margin-top') ?? 0;
  const borders = readBorders(attributes ?? {}, undefined, true), fill = color(attributes?.['fo:background-color']);
  return { least: round(fixed ?? least), gap: round(gap), ...(fixed !== undefined && { exact: true }), ...(Object.keys(borders).length && { borders }), ...(fill && { fill }) };
}

// How much that is with one of these headers in it, about.
export const roomWith = ({ least, gap, exact, borders }: HeaderRoom, stories: readonly RichText[], document: WordDocument): number =>
  exact ? least : Math.max(least, Math.max(0, ...stories.map((story) => heightOf(story, document) - lastSpace(story, document))) + roomIn(borders?.top) + roomIn(borders?.bottom) + gap);
