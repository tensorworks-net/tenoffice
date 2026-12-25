// Edits of rich text: a delta goes through the text from its start and says what to keep, insert and delete, and how
// to format what it keeps. It is the same form Quill and Yjs use, with a paragraph mark's own properties kept apart.
import { equal } from '../equal.ts';
import type { CharacterProps, ParagraphProps } from './properties.ts';
import { blockLength, isEmpty, isParagraph, textLength, type Block, type Embed, type Inline, type Paragraph, type RichText } from './text.ts';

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
  #block = 0;
  #inline = 0;  // in the block; past the content is the mark
  #offset = 0;  // in the inline

  constructor(text: RichText) {
    this.#blocks = text.blocks;
  }

  get done(): boolean {
    return this.#block >= this.#blocks.length;
  }

  // The current block, if nothing of it has been read and it is no longer than `max`. Not an open paragraph: what is
  // written next may belong to it.
  wholeBlock(max: number): { readonly block: Block; readonly length: number } | undefined {
    const block = this.#blocks[this.#block];
    if (!block || this.#inline || this.#offset || (isParagraph(block) && block.open)) return undefined;
    const length = blockLength(block);
    if (length > max) return undefined;
    this.#block++;
    return { block, length };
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

class Writer {
  readonly blocks: Block[] = [];
  #content: Inline[] = [];

  // Whether part of a paragraph has been written that a whole block cannot simply follow.
  get midway(): boolean {
    return this.#content.length > 0;
  }

  add(piece: Piece): void {
    if ('mark' in piece) this.#end(piece.paragraph, piece.mark);
    else if ('embed' in piece) {
      if (piece.embed.block) {
        this.#open();
        this.blocks.push(piece.embed as Block);
      } else this.#content.push({ embed: piece.embed, props: piece.props });
    } else if (piece.text) {
      const last = this.#content.at(-1);
      if (last?.text !== undefined && equal(last.props, piece.props)) this.#content[this.#content.length - 1] = { text: last.text + piece.text, props: last.props };
      else this.#content.push({ text: piece.text, props: piece.props });
    }
  }

  finish(): Block[] {
    this.#open();
    return this.blocks;
  }

  #end(props: ParagraphProps, mark: CharacterProps): void {
    const block: Paragraph = { type: 'paragraph', props, ...(!isEmpty(mark) && { mark }), content: this.#content };
    this.blocks.push(block);
    this.#content = [];
  }

  #open(): void {
    if (!this.#content.length) return;
    this.blocks.push({ type: 'paragraph', props: NONE, content: this.#content, open: true });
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
    else copy(reader, writer, item.retain, item.props || item.paragraph ? item : undefined);
  }
  copy(reader, writer, Infinity);
  return { ...text, blocks: writer.finish() };
}

function advance(reader: Reader, length: number): void {
  while (length > 0) length -= reader.wholeBlock(length)?.length ?? pieceLength(reader.next(length) ?? pastEnd());
}

function copy(reader: Reader, writer: Writer, length: number, formats?: Formats): void {
  while (length > 0 && !(reader.done && length === Infinity)) {
    const whole = formats || writer.midway ? undefined : reader.wholeBlock(length);
    if (whole) {
      writer.blocks.push(whole.block);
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
  return { blocks: applyDelta({ blocks: text.blocks }, [{ delete: from }, { retain: to - from }, { delete: textLength(text) - to }]).blocks };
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
