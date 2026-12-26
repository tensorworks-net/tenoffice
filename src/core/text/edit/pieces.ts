// Going through a stretch of text piece by piece, and putting together the edit that changes some of them.
import type { Path, TextOp } from '../../document/op.ts';
import { equal } from '../../equal.ts';
import { append } from '../../lists.ts';
import { toDelta, type Delta, type DeltaItem, type Patch } from '../delta.ts';
import type { CharacterProps, ParagraphProps } from '../properties.ts';
import { blockLength, blockStarts, inlineLength, isEmpty, isParagraph, locate, type Embed, type Paragraph, type RichText } from '../text.ts';
import { blockAt } from './selection.ts';

const NONE: CharacterProps & ParagraphProps = Object.freeze({});

// Text of one formatting, an object, or a paragraph mark. A block object belongs to no paragraph.
export interface Piece {
  readonly offset: number;
  readonly length: number;
  readonly props: CharacterProps;          // of a mark: its own
  readonly text?: string;
  readonly embed?: Embed;
  readonly mark?: true;
  readonly paragraph?: Paragraph;
  readonly index: number;                  // of the block
}

export function* piecesIn(text: RichText, from: number, to: number): Generator<Piece> {
  if (to <= from) return;
  const starts = blockStarts(text);
  for (let index = locate(text, from).index; index < text.blocks.length && starts[index]! < to; index++) {
    const block = text.blocks[index]!;
    let offset = starts[index]!;
    if (!isParagraph(block)) {
      if (offset >= from) yield { offset, length: 1, props: NONE, embed: block, index };
      continue;
    }
    for (const inline of block.content) {
      const end = offset + inlineLength(inline), start = Math.max(offset, from), stop = Math.min(end, to);
      if (start < stop) {
        const common = { offset: start, length: stop - start, props: inline.props, paragraph: block, index };
        yield inline.text === undefined ? { ...common, embed: inline.embed! } : { ...common, text: inline.text.slice(start - offset, stop - offset) };
      }
      offset = end;
      if (offset >= to) break;
    }
    if (!block.open && offset >= from && offset < to) yield { offset, length: 1, props: block.mark ?? NONE, mark: true, paragraph: block, index };
  }
}

export interface ParagraphAt {
  readonly paragraph: Paragraph;
  readonly index: number;
  readonly start: number;
  readonly end: number;                    // after its mark
}

// The paragraphs of which something is in a stretch: all of its text, or the caret. One that it only comes up to is not.
export function* paragraphsIn(text: RichText, from: number, to: number): Generator<ParagraphAt> {
  const starts = blockStarts(text);
  for (let index = (from === to ? blockAt : locate)(text, from).index; index < text.blocks.length; index++) {
    const start = starts[index]!, paragraph = text.blocks[index]!;
    if (start >= to && start > from) return;
    if (isParagraph(paragraph)) yield { paragraph, index, start, end: start + blockLength(paragraph) };
  }
}

// ---- edits ----

export type Insertion = Extract<DeltaItem, { insert: unknown }>;
type Formats = { readonly props?: Patch<CharacterProps>; readonly paragraph?: Patch<ParagraphProps> };

// A part of an edit, by where it is in the text as it was.
export type Splice = { readonly at: number } & (
  | { readonly delete: number }
  | { readonly insert: readonly Insertion[] }
  | (Formats & { readonly retain: number }));

// What belongs to the one place it is at does not go along to text that is put beside it.
export const omit = <T extends object>(props: T, ...keys: readonly string[]): T =>
  keys.some((key) => Object.hasOwn(props, key)) ? (Object.fromEntries(Object.entries(props).filter(([key]) => !keys.includes(key))) as T) : props;
export const newText = (props: CharacterProps): CharacterProps => omit(props, 'inserted', 'deleted', 'movedFrom', 'movedTo', 'formatChange', 'fitText');
export const newParagraph = (props: ParagraphProps): ParagraphProps => omit(props, 'section', 'formatChange');

export const insertion = (insert: string | Embed, props: CharacterProps): Insertion => ({ insert, ...(!isEmpty(props) && { props }) });
export const newMark = (paragraph: ParagraphProps = NONE, props: CharacterProps = NONE): Insertion =>
  ({ ...insertion('\n', newText(props)), ...(!isEmpty(paragraph) && { paragraph }) });

const insertLength = ({ insert }: Insertion): number => (typeof insert === 'string' ? insert.length : 1);
export const insertedLength = (items: readonly Insertion[]): number => items.reduce((sum, item) => sum + insertLength(item), 0);

// All of a text, to be put in before something else: with a mark at its end if it has none.
export function endedItems(text: RichText): Insertion[] {
  const last = text.blocks.at(-1);
  return [...(toDelta(text) as Insertion[]), ...(isParagraph(last) && last.open ? [newMark()] : [])];
}

// The edit made of these parts, in any order. Those at the same place are done in the order given. What is deleted is not
// formatted as well.
export function deltaOf(splices: readonly Splice[]): Delta {
  const delta: DeltaItem[] = [];
  let at = 0;
  const push = (item: DeltaItem): void => {
    if ('delete' in item) {
      // What is put in there comes after all that goes there.
      const before = delta.findLastIndex((other) => !('insert' in other)), earlier = delta[before];
      if (earlier && 'delete' in earlier) return void (delta[before] = { delete: earlier.delete + item.delete });
    }
    const last = delta.at(-1);
    const joined = last && join(last, item);
    if (joined) delta[delta.length - 1] = joined;
    else delta.push(item);
  };
  const deleted: { at: number; end: number }[] = []; // in their order, those that touch as one
  for (const splice of splices.filter((splice) => 'delete' in splice).sort((a, b) => a.at - b.at)) {
    const last = deleted.at(-1), end = splice.at + splice.delete;
    if (last && splice.at <= last.end) last.end = Math.max(last.end, end);
    else if (end > splice.at) deleted.push({ at: splice.at, end });
  }
  const formats = splices.flatMap((splice) => ('retain' in splice ? without(splice, deleted) : []));
  const all = [...splices.filter((splice) => !('retain' in splice)), ...formats].sort((a, b) => a.at - b.at);
  for (const splice of all) {
    if (splice.at > at) push({ retain: splice.at - at });
    at = Math.max(at, splice.at);
    if ('insert' in splice) splice.insert.forEach(push);
    else if ('delete' in splice) {
      const length = splice.at + splice.delete - at;
      if (length > 0) push({ delete: length });
      at += Math.max(0, length);
    } else {
      const { at: _, ...item } = splice;
      push(item);
      at += item.retain;
    }
  }
  return delta;
}

// Splices in any number of texts. The inner ones of texts within others change first: they are where they are for as long
// as those around them do not change.
export class Splices {
  readonly #texts = new Map<string, { readonly path: Path; readonly splices: Splice[] }>();

  add(path: Path, ...more: readonly (Splice | readonly Splice[])[]): void {
    const key = JSON.stringify(path), known = this.#texts.get(key), splices = more.flat();
    if (known) append(known.splices, splices);
    else this.#texts.set(key, { path, splices });
  }

  get ops(): TextOp[] {
    return [...this.#texts.values()].sort((a, b) => b.path.length - a.path.length).flatMap(({ path, splices }) => edited(path, splices));
  }
}

type Formatting = Extract<Splice, { retain: number }>;

// What is left of a formatted stretch where parts of it are deleted.
function without(splice: Formatting, deleted: readonly { readonly at: number; readonly end: number }[]): Formatting[] {
  const end = splice.at + splice.retain, rest: Formatting[] = [];
  let at = splice.at, low = 0, high = deleted.length; // `low`: the first that ends after it begins
  while (low < high) {
    const middle = (low + high) >> 1;
    if (deleted[middle]!.end <= at) low = middle + 1;
    else high = middle;
  }
  for (; low < deleted.length && deleted[low]!.at < end; low++) {
    const gone = deleted[low]!;
    if (gone.at > at) rest.push({ ...splice, at, retain: gone.at - at });
    at = gone.end;
  }
  if (at < end) rest.push({ ...splice, at, retain: end - at });
  return rest;
}

function join(a: DeltaItem, b: DeltaItem): DeltaItem | undefined {
  if ('delete' in a && 'delete' in b) return { delete: a.delete + b.delete };
  if ('retain' in a && 'retain' in b) return equal(a.props, b.props) && equal(a.paragraph, b.paragraph) ? { ...a, retain: a.retain + b.retain } : undefined;
  if (!('insert' in a && 'insert' in b) || typeof a.insert !== 'string' || typeof b.insert !== 'string') return undefined;
  return !a.insert.includes('\n') && !b.insert.includes('\n') && equal(a.props, b.props) ? { ...a, insert: a.insert + b.insert } : undefined;
}

// The operation for these parts, if there is anything to do.
export function edited(path: Path, splices: readonly Splice[]): TextOp[] {
  const delta = deltaOf(splices);
  const idle = delta.every((item) => 'retain' in item && !item.props && !item.paragraph);
  return idle ? [] : [{ path, delta }];
}
