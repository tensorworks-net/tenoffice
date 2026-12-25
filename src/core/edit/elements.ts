// What the elements of a sequence are in the document: the characters of a text, the items of a list. A replica keeps
// their order and what people did to them; here is how it reads them, and which operations bring the document up to date.
import type { Op, Path, TextOp } from '../document/op.ts';
import { equal } from '../equal.ts';
import { applyDelta, sliceText, toDelta, type DeltaItem, type Patch } from '../text/delta.ts';
import type { ParagraphProps } from '../text/properties.ts';
import { isEmpty, isParagraph, richText, textLength, type RichText } from '../text/text.ts';
import type { Insertion } from './change.ts';
import type { Run } from './sequence.ts';
import type { Letters } from './typing.ts';

// `C` is the content of some elements in a row, as it is kept while they are not in the document.
export interface Elements<C = unknown> {
  readonly limit?: number;                 // how many the document has room for. Those behind wait outside
  length(value: unknown): number;
  blank?(count: number): C;                // of elements that come without any, such as rows
  slice(value: unknown, from: number, to: number): C;
  split(content: C, offset: number): readonly [C, C];
  pieces(content: C): readonly Piece[];
  format(content: C, count: number, formats: Formatting): C;
  // Relative to where the value is. The steps are in order, and count as `value`, which is before all of them. The runs
  // are already as they will be.
  ops(steps: readonly Step<C>[], value: unknown): Op[];
  // What letters come to that were typed behind some content, if that is easily said.
  typed?(content: C, letters: string): C | undefined;
}

export interface Formatting {
  readonly props?: Patch<object>;
  readonly paragraph?: Patch<ParagraphProps>; // for the paragraph marks among them
}

export type Step<C> = { readonly run: Run<unknown>; readonly at: number; readonly count: number } & (
  | { readonly insert: C }
  | { readonly remove: C }
  | { readonly format: Formatting });

// Elements that are formatted alike.
export interface Piece {
  readonly length: number;
  readonly props: object;
  readonly paragraph?: object;
}

export const LIST: Elements<readonly unknown[]> = {
  length: (value) => (value as readonly unknown[] | undefined)?.length ?? 0,
  slice: (value, from, to) => (value as readonly unknown[]).slice(from, to),
  split: (content, offset) => [content.slice(0, offset), content.slice(offset)],
  pieces: () => [],
  format: (content) => content,
  ops(steps) {
    const ops: { readonly path: Path; readonly at: number; remove: number; readonly insert: unknown[] }[] = [];
    let shift = 0;
    for (const step of steps) {
      const insert = 'insert' in step ? step.insert : [], remove = 'remove' in step ? step.count : 0, at = step.at + shift;
      let last = ops.at(-1);
      if (!last || last.at + last.insert.length !== at) ops.push((last = { path: [], at, remove: 0, insert: [] }));
      last.remove += remove;
      for (const item of insert) last.insert.push(item);
      shift += insert.length - remove;
    }
    return ops;
  },
};

// What someone types is one piece of text for as long as it is not in the document.
type Written = RichText | Letters;
const NO_TEXT: RichText = richText([]);
const isPlainText = (content: Written): content is Letters => 'insert' in content;
const plain = ({ insert, props }: Letters, from: number, to?: number): Letters => ({ insert: insert.slice(from, to), ...(props && { props }) });

export const TEXT: Elements<Written> = {
  length: (value) => textLength(value as RichText),
  slice: (value, from, to) => sliceText(value as RichText, from, to),
  split: (content, offset) => (isPlainText(content)
    ? [plain(content, 0, offset), plain(content, offset)]
    : [sliceText(content, 0, offset), sliceText(content, offset, textLength(content))]),
  pieces: (content) => (isPlainText(content) ? [{ length: content.insert.length, props: content.props ?? {} }]
    : content.blocks.flatMap((block): Piece[] => (isParagraph(block)
      ? [
        ...block.content.map((inline) => ({ length: inline.text?.length ?? 1, props: inline.props })),
        ...(block.open ? [] : [{ length: 1, props: block.mark ?? {}, paragraph: block.props }]),
      ]
      : [{ length: 1, props: {} }]))),
  format: (content, count, formats) => applyDelta(isPlainText(content) ? applyDelta(NO_TEXT, [content]) : content, [retain(count, formats)]),
  typed: (content, letters) => (isPlainText(content) ? { ...content, insert: content.insert + letters } : undefined),
  ops(steps): TextOp[] {
    const delta: DeltaItem[] = [];
    let at = 0;
    for (const step of steps) {
      if (step.at > at) delta.push({ retain: step.at - at });
      if ('insert' in step) for (const item of isPlainText(step.insert) ? [step.insert] : toDelta(step.insert)) append(delta, item);
      else append(delta, 'remove' in step ? { delete: step.count } : retain(step.count, step.format));
      at = step.at + ('insert' in step ? 0 : step.count);
    }
    return delta.length ? [{ path: [], delta }] : [];
  },
};

export function written(items: readonly Insertion[]): Written {
  const [item] = items;
  if (items.length > 1 || !item || typeof item.insert !== 'string' || item.insert.includes('\n')) return applyDelta(NO_TEXT, items);
  return { insert: item.insert, ...(item.props && !isEmpty(item.props) && { props: item.props }) };
}

const retain = (count: number, { props = {}, paragraph = {} }: Formatting): DeltaItem =>
  ({ retain: count, ...(!isEmpty(props) && { props }), ...(!isEmpty(paragraph) && { paragraph }) });

// Adds an item, as part of the last one if it says the same.
function append(delta: DeltaItem[], item: DeltaItem): void {
  const last = delta.at(-1);
  if (last && 'delete' in last && 'delete' in item) delta[delta.length - 1] = { delete: last.delete + item.delete };
  else if (last && 'insert' in last && 'insert' in item && isPlain(last.insert) && isPlain(item.insert) && equal(last.props, item.props)) {
    delta[delta.length - 1] = { ...last, insert: last.insert + item.insert };
  }
  else if (last && 'retain' in last && 'retain' in item && equal(last.props, item.props) && equal(last.paragraph, item.paragraph)) {
    delta[delta.length - 1] = { ...last, retain: last.retain + item.retain };
  }
  else delta.push(item);
}

const isPlain = (insert: unknown): insert is string => typeof insert === 'string' && insert !== '\n';
