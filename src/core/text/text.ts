// Rich text: the content of a Word story, a shape, a table cell. It is one sequence of characters, objects and
// paragraph marks, which is what positions count and what edits and collaboration work on: an offset is the number of
// them before it. Characters count as JavaScript counts them (UTF-16), a paragraph mark is 1, any object is 1, however
// much is inside. In memory the sequence is kept as paragraphs, ready to lay out.
//
// Some characters have a meaning of their own: \t is a tab, \v a line break within the paragraph, \f a page break, \x0e a
// column break, \u00ad an optional hyphen. \n is the paragraph mark and never occurs in a run.
import type { CharacterProps, ParagraphProps } from './properties.ts';

export interface RichText {
  readonly blocks: readonly Block[];
}

// An object in the text: a picture, a table, a field's beginning, a bookmark… What it is and holds is up to the
// application. One that is `block` stands between paragraphs, as a table does. Those whose type ends in `Start` or `End` are
// markers around the text between them, which take up no room (edit/markers.ts).
export interface Embed {
  readonly type: string;
  readonly block?: true;
}

export interface Paragraph {
  readonly type: 'paragraph';
  readonly props: ParagraphProps;
  readonly mark?: CharacterProps;       // formatting of the paragraph mark itself
  readonly content: readonly Inline[];
  readonly open?: true;                 // has no mark: text left standing before a table or at the end by people's combined edits
}

export type Block = Paragraph | (Embed & { readonly block: true });

export interface Run<P = CharacterProps> {
  readonly text: string;
  readonly props: P;
}
export interface Inline<P = CharacterProps> {
  readonly text?: string;
  readonly embed?: Embed;
  readonly props: P;
}

export const LINE_BREAK = '\v', PAGE_BREAK = '\f', COLUMN_BREAK = '\x0e', OPTIONAL_HYPHEN = '\u00ad';

export const isParagraph = (block: Block | undefined): block is Paragraph => block?.type === 'paragraph';
export const isRichText = (value: unknown): value is RichText => typeof value === 'object' && value !== null && Array.isArray((value as RichText).blocks);

const NONE: Readonly<Record<string, never>> = Object.freeze({});

export const run = (text: string, props: CharacterProps = NONE): Inline => ({ text, props });
export const embedded = (embed: Embed, props: CharacterProps = NONE): Inline => ({ embed, props });

export function paragraph(content: string | readonly Inline[] = '', props: ParagraphProps = NONE, mark?: CharacterProps): Paragraph {
  const inlines = typeof content === 'string' ? (content ? [run(content)] : []) : content;
  return mark && !isEmpty(mark) ? { type: 'paragraph', props, mark, content: inlines } : { type: 'paragraph', props, content: inlines };
}

// Text from paragraphs, or from a string with one paragraph to a line.
export function richText(content: string | readonly Block[] = ''): RichText {
  return { blocks: typeof content === 'string' ? content.split('\n').map((line) => paragraph(line)) : content };
}

export const EMPTY_TEXT: RichText = richText();

// ---- positions ----

const lengths = new WeakMap<Block, number>();

export const inlineLength = (inline: Inline): number => (inline.text === undefined ? 1 : inline.text.length);

export function blockLength(block: Block): number {
  if (!isParagraph(block)) return 1;
  let length = lengths.get(block);
  if (length === undefined) {
    length = block.open ? 0 : 1;
    for (const inline of block.content) length += inlineLength(inline);
    lengths.set(block, length);
  }
  return length;
}

const starts = new WeakMap<readonly Block[], Float64Array>();

// Where each block starts, and at the end of the list the length of it all.
export function blockStarts(text: RichText): Float64Array {
  let result = starts.get(text.blocks);
  if (!result) {
    result = new Float64Array(text.blocks.length + 1);
    for (let i = 0; i < text.blocks.length; i++) result[i + 1] = result[i]! + blockLength(text.blocks[i]!);
    starts.set(text.blocks, result);
  }
  return result;
}

// For who makes blocks from those of another text, and so knows without counting.
export const knowStarts = (blocks: readonly Block[], from: Float64Array): void => void starts.set(blocks, from);

export const textLength = (text: RichText): number => blockStarts(text).at(-1)!;

export interface BlockPosition {
  readonly index: number;   // of the block
  readonly offset: number;  // into it
}

// The block an offset is in. The end of a text without a last mark is in its last block. Where an open paragraph ends before a
// table it is the table; a caret there is in the text (`blockAt` in core/text/edit).
export function locate(text: RichText, offset: number): BlockPosition {
  const from = blockStarts(text), index = startingBefore(from, offset);
  return { index, offset: offset - from[index]! };
}

// Of so many places and the end of the last, the last one that does not start after an offset.
export function startingBefore(starts: Float64Array, offset: number): number {
  let low = 0, high = Math.max(0, starts.length - 2);
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle]! <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

export const offsetOf = (text: RichText, { index, offset }: BlockPosition): number => blockStarts(text)[index]! + offset;

export function embedAt(text: RichText, offset: number): Embed | undefined {
  const at = locate(text, offset);
  const block = text.blocks[at.index];
  if (!block) return undefined;
  if (!isParagraph(block)) return at.offset === 0 ? block : undefined;
  let start = 0;
  for (const inline of block.content) {
    if (start === at.offset && inline.text !== '') return inline.embed;
    start += inlineLength(inline);
    if (start > at.offset) return undefined;
  }
  return undefined;
}

// The same text with objects in it replaced by what `change` makes of them. Nothing around them changes, not even in identity.
export function changeEmbeds(text: RichText, changes: Iterable<readonly [offset: number, change: (embed: Embed) => Embed]>): RichText {
  let blocks: Block[] | undefined;
  for (const [offset, change] of changes) {
    const at = locate(text, offset), block = (blocks ?? text.blocks)[at.index], changed = changeEmbed(block, at.offset, change);
    if (!changed) throw new RangeError(`There is no object at ${offset}`);
    if (changed !== block) (blocks ??= [...text.blocks])[at.index] = changed;
  }
  if (!blocks) return text;
  knowStarts(blocks, blockStarts(text));
  return { ...text, blocks };
}
function changeEmbed(block: Block | undefined, offset: number, change: (embed: Embed) => Embed): Block | undefined {
  if (!isParagraph(block)) return block && !offset ? (change(block) as Block) : undefined;
  let start = 0;
  const index = block.content.findIndex((inline) => {
    const here = start === offset && inline.embed !== undefined;
    start += inlineLength(inline);
    return here;
  });
  if (index < 0) return undefined;
  const inline = block.content[index]!, embed = change(inline.embed!);
  return embed === inline.embed ? block : { ...block, content: block.content.with(index, { ...inline, embed }) };
}

// All embeds with their offsets, not looking inside them.
export function* embeds(text: RichText): Generator<{ readonly offset: number; readonly embed: Embed; readonly props: CharacterProps }> {
  const from = blockStarts(text);
  for (const [index, block] of text.blocks.entries()) {
    if (!isParagraph(block)) yield { offset: from[index]!, embed: block, props: NONE };
    else {
      let offset = from[index]!;
      for (const inline of block.content) {
        if (inline.embed) yield { offset, embed: inline.embed, props: inline.props };
        offset += inlineLength(inline);
      }
    }
  }
}

// What the text says, a line to a paragraph. Objects are given by `describe`, by default as nothing.
export function plainText(text: RichText, describe: (embed: Embed) => string = () => ''): string {
  let out = '';
  for (const block of text.blocks) {
    if (!isParagraph(block)) out += describe(block);
    else {
      for (const inline of block.content) out += inline.text ?? describe(inline.embed!);
      if (!block.open) out += '\n';
    }
  }
  return out.endsWith('\n') ? out.slice(0, -1) : out;
}

export const isEmpty = (props: object): boolean => {
  for (const _ in props) return false;
  return true;
};
