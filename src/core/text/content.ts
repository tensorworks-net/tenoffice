// Text as somebody writes it in code, for new documents of all kinds: strings, runs and paragraphs, one in the other as it
// comes.
import { equal } from '../equal.ts';
import type { CharacterProps, ParagraphProps } from './properties.ts';
import { isParagraph, LINE_BREAK, paragraph as plainParagraph, run as plainRun, type Block, type Inline, type Paragraph, type RichText } from './text.ts';

// Text and objects of a line. A new line in a string is a line break.
export type Content = string | Inline | readonly Content[];
// Paragraphs, and whatever else stands between them. A string is a paragraph, or several if it has several lines.
export type Blocks = string | Block | RichText | readonly Blocks[];

export const paragraph = (content: Content = '', props: ParagraphProps = {}): Paragraph => plainParagraph(joined(inlinesOf(content)), props);

// Text that looks like this, but for what parts of it say themselves.
export const run = (content: Content, props: CharacterProps): Inline[] => inlinesOf(content).map((inline) => ({ ...inline, props: { ...props, ...inline.props } }));

export function inlinesOf(content: Content): Inline[] {
  if (typeof content === 'string') return content ? [plainRun(content.replaceAll('\n', LINE_BREAK))] : [];
  return 'props' in content ? [content] : content.flatMap(inlinesOf);
}
export function blocksOf(content: Blocks): readonly Block[] {
  if (typeof content === 'string') return content.split('\n').map((line) => paragraph(line));
  return 'blocks' in content ? content.blocks : 'type' in content ? [content] : content.flatMap(blocksOf);
}
// As a text of its own, which has to end with a paragraph, or with the ends of markers after one. What is one is taken as it is.
export function textOf(content: Blocks): RichText {
  if (typeof content === 'object' && 'blocks' in content) return content;
  const blocks = blocksOf(content);
  return { blocks: isParagraph(blocks.findLast(({ type }) => !type.endsWith('End'))) ? blocks : [...blocks, paragraph()] };
}

// Text that looks the same is one run, as everywhere.
function joined(inlines: readonly Inline[]): Inline[] {
  const result: Inline[] = [];
  for (const inline of inlines) {
    const last = result.at(-1);
    if (last?.text !== undefined && inline.text !== undefined && equal(last.props, inline.props)) result[result.length - 1] = { ...last, text: last.text + inline.text };
    else result.push(inline);
  }
  return result;
}
