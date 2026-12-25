// The text of a shape or of a cell on a slide, which has been laid out as a block: its paragraphs with their lists, each in its place.
import type { MathWords } from '../math/speech/index.ts';
import { paragraphTag } from '../paint/tags.ts';
import type { BlockLayout, BlockPart } from '../text/layout.ts';
import { isParagraph, type Paragraph, type RichText } from '../text/text.ts';
import { equationNode } from './equation.ts';
import { isNumber, withLists, type ListedNode } from './lists.ts';
import { textNodes, type TextMark } from './text.ts';
import type { AccessNode } from './tree.ts';
import type { AccessWords } from './words.ts';

export interface BlockTextOptions {
  readonly words: AccessWords;
  readonly mathWords?: MathWords;
  readonly language?: string;              // of what is around it
  readonly heading?: number;               // its paragraphs are headings of this level: the title of a slide
  readonly marks?: (paragraph: Paragraph, start: number) => readonly TextMark[];
}

export const blockNodes = (text: RichText, block: BlockLayout, options: BlockTextOptions): AccessNode[] =>
  withLists(block.parts.map((part) => partNode(text, part, block.width, options)));

function partNode({ blocks }: RichText, { index, start, layout, lines, x, y }: BlockPart, width: number, { words, mathWords, language, heading, marks }: BlockTextOptions): ListedNode {
  const paragraph = blocks[index], top = lines[0]!, bottom = lines.at(-1)!, own = languageOf(lines) ?? language, isKnown = isParagraph(paragraph), rtl = layout.paragraph.rtl;
  const children = textNodes(lines, {
    ...(own && { language: own }), ...(isKnown && marks && { marks: marks(paragraph, start) }),
    object: ({ embed, start: at }, box) => (embed?.type === 'math' && 'omml' in embed && typeof embed.omml === 'string' ? equationNode({ omml: embed.omml }, at, box, words, mathWords) : undefined),
  });
  const node: AccessNode = {
    role: heading && children.length ? 'heading' : 'paragraph', start: start + top.start, children, ...(paragraph && { tag: paragraphTag(paragraph) }), ...(top !== layout.lines[0] && { continued: true }),
    box: { x, y: y + top.top, width: Math.max(width, ...lines.map((line) => line.x + line.width)), height: bottom.top + bottom.height - top.top },
    ...(heading && children.length && { level: heading }), ...(rtl && { rtl }), ...(own && own !== language && { language: own }),
  };
  const label = layout.paragraph.label;
  return { node, ...(label && !heading && children.length && { place: { list: '', level: (isKnown && paragraph.props.level) || 0, ordered: isNumber(label.text) } }) };
}

export function languageOf(lines: BlockPart['lines']): string | undefined {
  for (const { fragments } of lines) for (const { kind, style } of fragments) if (kind === 'text' && style.language) return style.language;
  return undefined;
}
