// Edits of rich text: a delta goes through the text from its start and says what to keep, insert and delete, and how
// to format what it keeps. It is the same form Quill and Yjs use, with a paragraph mark's own properties kept apart.
import { equal } from '../equal.ts';
import type { CharacterProps, ParagraphProps } from './properties.ts';
import { blockLength, blockStarts, inlineLength, isEmpty, isParagraph, knowStarts, locate, startingBefore, textLength, type Block, type Embed, type Inline, type Paragraph, type RichText } from './text.ts';

// Properties to change: one that is null is taken away.
export type Patch<P> = { readonly [K in keyof P]?: P[K] | null };

export type DeltaItem =
  | { readonly retain: number; readonly props?: Patch<CharacterProps>; readonly paragraph?: Patch<ParagraphProps> }
  | { readonly delete: number }
  // '\n' on its own is a paragraph mark, with the properties of the paragraph that it ends.
  | { readonly insert: string | Embed; readonly props?: CharacterProps; readonly paragraph?: ParagraphProps };

export type Delta = readonly DeltaItem[];

export function patch<P extends object>(props: P, change: Patch<P> | undefined): P {
  if (!change) return props;
  const result = { ...props } as Record<string, unknown>;
  let changed = false;
  for (const key in change) {
    const value = change[key] ?? undefined;
    if (equal(result[key], value)) continue;
    changed = true;
    if (value === undefined) delete result[key];
    else result[key] = value;
  }
  return changed ? (result as P) : props;
}

// ---- the text as a sequence of pieces ----

type Piece =
  | { readonly text: string; readonly props: CharacterProps }
  | { readonly embed: Embed; readonly props: CharacterProps }
  | { readonly mark: CharacterProps; readonly paragraph: ParagraphProps };

const NONE = Object.freeze({});
const pieceLength = (piece: Piece): number => ('text' in piece ? piece.text.length : 1);

// Reads a text from its start, a whole block or a part of a run at a time.
class Reader {
  readonly #blocks: readonly Block[];
  readonly #starts: Float64Array;
  #block = 0;
  #inline = 0;  // in the block; past the content is the mark
  #offset = 0;  // in the inline

  constructor(text: RichText) {
    this.#blocks = text.blocks;
    this.#starts = blockStarts(text);
  }

  get done(): boolean {
    return this.#block >= this.#blocks.length;
  }

  // The blocks from here on that are whole and together no longer than `max`: from one index up to another. The last is
  // not an open paragraph, for what is written next may belong to it.
  wholeBlocks(max: number): { readonly from: number; readonly to: number; readonly length: number } | undefined {
    if (this.#inline || this.#offset) return undefined;
    const from = this.#block, start = this.#starts[from]!;
    let low = from, high = this.#blocks.length;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.#starts[middle]! - start <= max) low = middle;
      else high = middle - 1;
    }
    while (low > from && isOpen(this.#blocks[low - 1]!)) low--;
    if (low === from) return undefined;
    this.#block = low;
    return { from, to: low, length: this.#starts[low]! - start };
  }

  next(length: number): Piece | undefined {
    for (;;) {
      const block = this.#blocks[this.#block];
      if (!block) return undefined;
      if (!isParagraph(block)) {
        this.#block++;
        return { embed: block, props: NONE };
      }
      const inline = block.content[this.#inline];
      if (!inline) {
        this.#block++;
        this.#inline = 0;
        if (block.open) continue;
        return { mark: block.mark ?? NONE, paragraph: block.props };
      }
      if (inline.text === undefined) {
        this.#inline++;
        return { embed: inline.embed!, props: inline.props };
      }
      const text = inline.text.slice(this.#offset, this.#offset + length);
      this.#offset += text.length;
      if (this.#offset >= inline.text.length) {
        this.#inline++;
        this.#offset = 0;
      }
      if (text) return { text, props: inline.props };
    }
  }
}

const isOpen = (block: Block): boolean => isParagraph(block) && block.open === true;

class Writer {
  readonly #blocks: Block[] = [];
  readonly #kept: { readonly at: number; readonly from: number; readonly to: number }[] = []; // whole blocks of the old text
  #content: Inline[] = [];

  // Whether part of a paragraph has been written that a whole block cannot simply follow.
  get midway(): boolean {
    return this.#content.length > 0;
  }

  keep(blocks: readonly Block[], from: number, to: number): void {
    this.#kept.push({ at: this.#blocks.length, from, to });
    for (let i = from; i < to; i++) this.#blocks.push(blocks[i]!);
  }

  add(piece: Piece): void {
    if ('mark' in piece) this.#end(piece.paragraph, piece.mark);
    else if ('embed' in piece) {
      if (piece.embed.block) {
        this.#open();
        this.#blocks.push(piece.embed as Block);
      } else this.#content.push({ embed: piece.embed, props: piece.props });
    } else if (piece.text) {
      const last = this.#content.at(-1);
      if (last?.text !== undefined && equal(last.props, piece.props)) this.#content[this.#content.length - 1] = { text: last.text + piece.text, props: last.props };
      else this.#content.push({ text: piece.text, props: piece.props });
    }
  }

  // What was written over a text, whose blocks it kept some of. Where they start is known without counting again.
  finish(old: RichText): Block[] {
    this.#open();
    const blocks = this.#blocks, before = blockStarts(old), starts = new Float64Array(blocks.length + 1);
    let i = 0;
    const count = (until: number): void => {
      for (; i < until; i++) starts[i + 1] = starts[i]! + blockLength(blocks[i]!);
    };
    for (const { at, from, to } of this.#kept) {
      count(at);
      const shift = starts[at]! - before[from]!;
      for (let k = from + 1; k <= to; k++) starts[++i] = before[k]! + shift;
    }
    count(blocks.length);
    knowStarts(blocks, starts);
    return blocks;
  }

  #end(props: ParagraphProps, mark: CharacterProps): void {
    const block: Paragraph = { type: 'paragraph', props, ...(!isEmpty(mark) && { mark }), content: this.#content };
    this.#blocks.push(block);
    this.#content = [];
  }

  #open(): void {
    if (!this.#content.length) return;
    this.#blocks.push({ type: 'paragraph', props: NONE, content: this.#content, open: true });
    this.#content = [];
  }
}

interface Formats {
  readonly props?: Patch<CharacterProps>;
  readonly paragraph?: Patch<ParagraphProps>;
}

function reformat(piece: Piece, item: Formats): Piece {
  if ('mark' in piece) return { mark: patch(piece.mark, item.props), paragraph: patch(piece.paragraph, item.paragraph) };
  if ('embed' in piece && piece.embed.block) return piece;
  return { ...piece, props: patch(piece.props, item.props) };
}

function insertPieces(item: { insert: string | Embed; props?: CharacterProps; paragraph?: ParagraphProps }): Piece[] {
  const props = item.props ?? NONE;
  if (typeof item.insert !== 'string') return [{ embed: item.insert, props }];
  if (!item.insert.includes('\n')) return [{ text: item.insert, props }];
  const mark: Piece = { mark: props, paragraph: item.paragraph ?? NONE };
  return item.insert.split('\n').flatMap((text, i): Piece[] => (i ? [mark, { text, props }] : [{ text, props }]));
}

// The text after an edit. Blocks the edit does not touch are the same objects as before.
export function applyDelta(text: RichText, delta: Delta): RichText {
  const reader = new Reader(text), writer = new Writer();
  for (const item of delta) {
    if ('insert' in item) insertPieces(item).forEach((piece) => writer.add(piece));
    else if ('delete' in item) advance(reader, item.delete);
    else copy(text, reader, writer, item.retain, item.props || item.paragraph ? item : undefined);
  }
  copy(text, reader, writer, Infinity);
  return { ...text, blocks: writer.finish(text) };
}

function advance(reader: Reader, length: number): void {
  while (length > 0) length -= reader.wholeBlocks(length)?.length ?? pieceLength(reader.next(length) ?? pastEnd());
}

function copy({ blocks }: RichText, reader: Reader, writer: Writer, length: number, formats?: Formats): void {
  while (length > 0 && !(reader.done && length === Infinity)) {
    const whole = formats || writer.midway ? undefined : reader.wholeBlocks(length);
    if (whole) {
      writer.keep(blocks, whole.from, whole.to);
      length -= whole.length;
      continue;
    }
    const piece = reader.next(length);
    if (!piece) {
      if (length === Infinity) return;
      pastEnd();
    }
    length -= pieceLength(piece!);
    writer.add(formats ? reformat(piece!, formats) : piece!);
  }
}

const pastEnd = (): never => {
  throw new RangeError('The edit goes past the end of the text');
};

// ---- parts of a text ----

// What is between two offsets, as a text of its own. Its last paragraph is open unless its mark is included.
export function sliceText(text: RichText, from: number, to: number): RichText {
  if (from < 0 || from > to || to > textLength(text)) pastEnd();
  if (from === to) return { blocks: [] };
  const first = locate(text, from), last = locate(text, to - 1);
  if (first.index === last.index) return { blocks: [cutBlock(text.blocks[first.index]!, first.offset, last.offset + 1)] };
  const blocks = text.blocks.slice(first.index, last.index + 1);
  blocks[0] = cutBlock(blocks[0]!, first.offset, Infinity);
  blocks.push(cutBlock(blocks.pop()!, 0, last.offset + 1));
  return { blocks };
}

// Where each piece of a paragraph starts, and its end. If there are thousands, whoever takes one after the other out of it should
// not have to count them all for each.
const MANY = 50, inlines = new WeakMap<Paragraph, Float64Array>();
function inlineStarts(paragraph: Paragraph): Float64Array {
  let starts = inlines.get(paragraph);
  if (!starts) {
    inlines.set(paragraph, (starts = new Float64Array(paragraph.content.length + 1)));
    for (const [i, inline] of paragraph.content.entries()) starts[i + 1] = starts[i]! + inlineLength(inline);
  }
  return starts;
}

function cutBlock(block: Block, from: number, to: number): Block {
  if (!isParagraph(block) || (from <= 0 && to >= blockLength(block) && !block.open)) return block;
  const content: Inline[] = [], starts = block.content.length > MANY ? inlineStarts(block) : undefined, first = starts ? startingBefore(starts, from) : 0;
  let at = starts?.[first] ?? 0;
  for (let i = first; i < block.content.length && at < to; i++) {
    const inline = block.content[i]!, start = Math.max(0, from - at), end = Math.min(inlineLength(inline), to - at);
    if (end > start) content.push(inline.text === undefined || end - start === inline.text.length ? inline : { text: inline.text.slice(start, end), props: inline.props });
    at += inlineLength(inline);
  }
  return block.open || at >= to ? { type: 'paragraph', props: NONE, content, open: true } : { ...block, content };
}

// A text as the edit that writes it, for putting one into another.
export function toDelta(text: RichText): DeltaItem[] {
  const reader = new Reader(text), delta: DeltaItem[] = [];
  for (let piece = reader.next(Infinity); piece; piece = reader.next(Infinity)) {
    if ('mark' in piece) delta.push({ insert: '\n', ...(!isEmpty(piece.mark) && { props: piece.mark }), ...(!isEmpty(piece.paragraph) && { paragraph: piece.paragraph }) });
    else delta.push({ insert: 'text' in piece ? piece.text : piece.embed, ...(!isEmpty(piece.props) && { props: piece.props }) });
  }
  return delta;
}

// What it comes to in letters when a stretch of a text is moved: `to` counts without it.
export function moving(text: RichText, move: number, count: number, to: number): Delta {
  const insert = toDelta(sliceText(text, move, move + count));
  return to < move
    ? [{ retain: to }, ...insert, { retain: move - to }, { delete: count }]
    : [{ retain: move }, { delete: count }, { retain: to - move }, ...insert];
}

// Where an offset ends up after an edit. Text inserted exactly there goes after it with side -1, before it with side 1.
// Undefined if `strict` and what was at the offset has been deleted.
export function mapOffset(delta: Delta, offset: number, side: -1 | 1 = 1, strict = false): number | undefined {
  let before = 0, after = 0; // positions reached in the old and the new text
  for (const item of delta) {
    if (before > offset || (before === offset && (side < 0 || !('insert' in item)) && !('delete' in item && strict))) break;
    if ('insert' in item) after += typeof item.insert === 'string' ? item.insert.length : 1;
    else if ('delete' in item) {
      if (offset < before + item.delete) return strict ? undefined : after;
      before += item.delete;
    } else {
      if (offset < before + item.retain) return after + offset - before;
      before += item.retain;
      after += item.retain;
    }
  }
  return after + offset - before;
}

// The same for many offsets: it looks for the place in the edit by halves.
export function offsetsAfter(delta: Delta): (offset: number, side?: -1 | 1) => number {
  const before: number[] = [], after: number[] = []; // where each item but for insertions begins, in the old and the new text
  const ends: number[] = [];                         // and where in the new one it does so for what stays ahead of an insertion there
  const gone: boolean[] = [];
  let old = 0, now = 0, end = 0;
  for (const item of delta) {
    if ('insert' in item) now += typeof item.insert === 'string' ? item.insert.length : 1;
    else {
      const isGone = 'delete' in item;
      before.push(old); after.push(now); ends.push(end); gone.push(isGone);
      old += isGone ? item.delete : item.retain;
      if (!isGone) now += item.retain;
      end = now;
    }
  }
  before.push(old); after.push(now); ends.push(end); gone.push(false);
  return (offset, side = 1) => {
    let low = 0, high = before.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (before[middle]! <= offset) low = middle + 1;
      else high = middle;
    }
    const at = low - 1, into = offset - before[at]!;
    return into === 0 && side < 0 ? ends[at]! : after[at]! + (gone[at] ? 0 : into);
  };
}
