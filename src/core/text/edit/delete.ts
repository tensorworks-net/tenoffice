// Deleting. What is left has to be a text again: no table without a paragraph's end before it, no half of a pair of markers,
// a last paragraph. And a paragraph that runs on into the next stays the paragraph it was.
import type { Path } from '../../document/op.ts';
import { equal } from '../../equal.ts';
import { applyDelta, mapOffset, type Patch } from '../delta.ts';
import type { CharacterProps, ParagraphProps } from '../properties.ts';
import { blockStarts, embedAt, isParagraph, locate, textLength, type Block, type Paragraph, type RichText } from '../text.ts';
import { anythingBefore } from './letters.ts';
import { isMarker, markersIn } from './markers.ts';
import { stepFrom, type Direction, type Unit } from './move.ts';
import { deltaOf, edited, newMark, newParagraph, piecesIn, type Splice } from './pieces.ts';
import { blockAt, caret, isCaret, isUnmarkedEnd, paragraphEnd, rangeOf, settle, textOf, type TextEdit, type TextSelection } from './selection.ts';

// Pairs that stay when there is nothing left between them: a bookmark is a place, a content control something to fill in.
const LASTING = new Set(['bookmarkStart', 'controlStart']);

// What has to be done to take out the text between two offsets. If something else is put there, `filled`, it needs a
// paragraph to stand in. A field or comment around it goes too when nothing is left in it, unless it is `strict`.
export function deletion(text: RichText, from: number, to: number, filled = false, strict = false): Splice[] {
  to = Math.min(to, lastMark(text));
  if (to <= from) return [];
  const { kept, emptied } = halves(text, from, to, filled, strict);
  const starts = blockStarts(text), { index } = locate(text, from), first = text.blocks[index]!;
  const look = isParagraph(first) && anythingBefore(first, from - starts[index]!) ? first : undefined; // it goes on as the one it was
  const splices: Splice[] = [];

  let dangling = filled || (isParagraph(first) && from > starts[index]!); // text that needs a mark after it
  let before = dangling || !from ? undefined : text.blocks[locate(text, from - 1).index]; // the block that ends where this begins
  let changed = false;                                             // whether anything has been deleted since `before`
  let mark: number | undefined;                                    // the first of those deleted since that could stay instead
  let joins = false;                                               // whether `first` has lost its mark, and has no other yet
  const meet = (block: Block, offset: number, needsMark = false): void => { // one that stays and comes next
    if (changed && (needsMark || dangling || cannotFollow(before, block))) {
      if (needsMark || mark === undefined) splices.push({ at: offset, insert: [newMark(newParagraph(look?.props ?? {}), look?.mark)] });
      else {
        splices.splice(splices.findIndex(({ at }) => at === mark), 1);
        if (joins) become(mark);
      }
      joins = false;
    }
    before = block;
    dangling = changed = false;
    mark = undefined;
  };
  const become = (offset: number): void => {
    const last = text.blocks[locate(text, offset).index];
    const change = look && isParagraph(last) && last !== look ? lookOf(look, last) : undefined;
    if (change) splices.push({ at: offset, retain: 1, ...change });
  };

  for (const { offset, length, embed, index: at, mark: isMark } of piecesIn(text, from, to)) {
    if (embed && kept.has(offset)) {
      if (embed.block) meet(embed as Block, offset);
      else (dangling = true, mark = undefined);
      continue;
    }
    if (isMark) (mark ??= offset, joins ||= at === index);
    changed = true;
    splices.push({ at: offset, delete: length });
  }
  const next = locate(text, to), follower = text.blocks[next.index];
  if (follower && !isParagraph(follower) && next.offset === 0) meet(follower, to, isUnmarkedEnd(text, to)); // text without a mark leaves an empty paragraph, as with one
  else if (joins && isParagraph(follower) && !follower.open) become(paragraphEnd(text, next.index));
  for (const offset of emptied) if (offset < from || offset >= to) splices.push({ at: offset, delete: 1 });
  if (!splices.length) return splices;
  // Where all of a last paragraph without a mark goes, it leaves an empty one, unless it was the only one.
  if (from > 0 && !dangling && !kept.size && to === textLength(text) && isUnmarkedEnd(text, to)) splices.push({ at: to, insert: [newMark()] });
  // Text that only a table has kept apart from what comes next stays apart from it.
  return isUnmarkedEnd(text, from) ? [{ at: from, insert: [newMark()] }, ...splices] : splices;
}

// Takes out only the marker at an offset. Text that it has kept apart from what comes next stays apart from it.
export const withoutMarker = (text: RichText, at: number): Splice[] => [...(isUnmarkedEnd(text, at) ? [{ at, insert: [newMark()] }] : []), { at, delete: 1 }];

// Where the last mark of a text is, which is not deleted.
export function lastMark(text: RichText): number {
  const last = text.blocks.findLastIndex(isParagraph);
  return last < 0 ? Infinity : paragraphEnd(text, last);
}

// Two tables without a paragraph between them would become one, and a content control around nothing is none.
const cannotFollow = (before: Block | undefined, block: Block): boolean =>
  before !== undefined && !isParagraph(before) && (isMarker(before) ? before.type.endsWith('Start') && block.type.endsWith('End') : !isMarker(block));

// Markers in the stretch whose other half is outside stay. If nothing is left between two, both go.
function halves(text: RichText, from: number, to: number, filled: boolean, strict: boolean): { readonly kept: ReadonlySet<number>; readonly emptied: ReadonlySet<number> } {
  const kept = new Set<number>(), emptied = new Set<number>();
  const { at } = markersIn(text);
  if (!at.size) return { kept, emptied };
  const isMarkerAt = (offset: number): boolean => {
    const embed = offset < 0 ? undefined : embedAt(text, offset);
    return embed !== undefined && isMarker(embed);
  };
  let left = from, right = to;
  while (isMarkerAt(left - 1)) left--;
  while (isMarkerAt(right)) right++;
  for (const { offset, embed: marker } of piecesIn(text, left, right)) {
    const pair = marker && at.get(offset);
    if (!pair || (offset === pair.end && pair.start >= left)) continue; // none, or it has been here
    const { start, end, embed } = pair, startIn = start >= from && start < to, endIn = end >= from && end < to;
    if (startIn && endIn) continue;
    const around = filled && start < from && end >= from; // what is put there is between them
    if (!strict && start >= left && end < right && !around && !LASTING.has(embed.type) && holds(text, Math.max(start + 1, from), Math.min(end, to))) {
      emptied.add(start).add(end);
      continue;
    }
    if (startIn) kept.add(start);
    if (endIn) kept.add(end);
  }
  return { kept, emptied };
}

function holds(text: RichText, from: number, to: number): boolean {
  for (const { embed } of piecesIn(text, from, to)) if (!embed || !isMarker(embed)) return true;
  return false;
}

// What makes the end of one paragraph look like that of another. Where a section ends is a matter of the place, and who
// brought the mark in or took it out one of the mark. What follows a paragraph in a frame, such as a drop cap, does not join it there.
export function lookOf(from: Paragraph, to: Paragraph): { readonly props?: Patch<CharacterProps>; readonly paragraph?: Patch<ParagraphProps> } | undefined {
  if (from.props.frame && !to.props.frame) return undefined;
  const paragraph = difference(to.props, from.props, ['section', 'formatChange']);
  const props = difference(to.mark ?? {}, from.mark ?? {}, ['inserted', 'deleted', 'movedFrom', 'movedTo', 'formatChange']);
  return paragraph || props ? { ...(props && { props }), ...(paragraph && { paragraph }) } : undefined;
}

export function difference<P extends object>(from: P, to: P, except: readonly (keyof P)[] = []): Patch<P> | undefined {
  const patch: Partial<Record<keyof P, unknown>> = {};
  let any = false;
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)] as (keyof P)[])) {
    if (except.includes(key) || equal(from[key], to[key])) continue;
    patch[key] = to[key] ?? null;
    any = true;
  }
  return any ? (patch as Patch<P>) : undefined;
}

// ---- commands ----

export function deleteSelection(document: unknown, selection: TextSelection): TextEdit {
  const { path, from, to } = rangeOf(document, selection);
  if (from === to) return { ops: [], selection };
  const text = textOf(document, path);
  return after(path, text, deletion(text, from, to), from);
}

function after(path: Path, text: RichText, splices: readonly Splice[], offset: number): TextEdit {
  const delta = deltaOf(splices), at = mapOffset(delta, offset, isUnmarkedEnd(text, offset) ? 1 : -1)!;
  // Beyond one paragraph, there may be something else now where the caret would be.
  const { index } = locate(text, offset), start = blockStarts(text)[index]!, end = blockStarts(text)[index + 1]!;
  const within = isParagraph(text.blocks[index]) && splices.every((splice) => splice.at >= start && splice.at < end - 1);
  const place = within ? at : settle(applyDelta(text, delta), at) ?? at;
  return { ops: edited(path, splices), selection: caret(path, place) };
}

// Backspace and Delete: the selection, or the letter or word beside the caret.
const deleteToward = (document: unknown, selection: TextSelection, unit: Unit, direction: Direction): TextEdit => {
  if (!isCaret(selection)) return deleteSelection(document, selection);
  const { path, offset } = selection.focus, text = textOf(document, path);
  const { index } = blockAt(text, offset), here = text.blocks[index];
  let step = stepFrom(text, offset, unit, direction);
  // At a table, an empty paragraph gives way; the table stays.
  if (step && unit !== 'text' && isBlockAt(text, step.from)) step = isParagraph(here) && !here.content.length ? { from: offset, to: offset + 1 } : undefined;
  // Text without a mark is apart from what comes after it. Between the two there is nothing to be taken away, and no way to the other.
  const isApart = step && (direction > 0 ? isParagraph(here) && here.open && step.from >= paragraphEnd(text, index) : step.to < blockStarts(text)[index]! && isUnmarkedEnd(text, step.to));
  if (isApart && unit !== 'text') step = undefined;
  if (!step) return { ops: [], selection };
  const all = deletion(text, step.from, step.to);
  // If all goes that is behind text without a mark, that needs none to be apart from it.
  const splices = unit === 'text' && direction > 0 && isUnmarkedEnd(text, offset) ? all.slice(1) : all;
  return splices.length ? after(path, text, splices, direction < 0 ? step.from : offset) : { ops: [], selection };
};
export const deleteBackward = (document: unknown, selection: TextSelection, unit: Unit = 'letter'): TextEdit => deleteToward(document, selection, unit, -1);
export const deleteForward = (document: unknown, selection: TextSelection, unit: Unit = 'letter'): TextEdit => deleteToward(document, selection, unit, 1);

function isBlockAt(text: RichText, offset: number): boolean {
  const { index, offset: at } = locate(text, offset);
  return at === 0 && !isParagraph(text.blocks[index]);
}
