// Whole paragraphs, and what stands between paragraphs, put elsewhere in their text.
import type { Move } from '../../document/rearranging.ts';
import { applyDelta, mapOffset, moving, type Delta } from '../delta.ts';
import { blockStarts, isParagraph, locate, textLength, type Block, type RichText } from '../text.ts';
import { textProblems } from './check.ts';
import { isMarker, markersIn } from './markers.ts';
import { deltaOf, type Insertion } from './pieces.ts';
import { isUnmarkedEnd } from './selection.ts';

export interface Moved {
  readonly steps: readonly ({ readonly delta: Delta } | Move)[]; // one after the other
  readonly placeOf: (offset: number) => number; // where something that was in the stretch is now
}

// Moves what is between two offsets before a third, all of them where a paragraph or an object between paragraphs begins. If
// only one marker of a pair is in it, that one stays. Undefined if there is nothing to be done.
export function moveStretch(text: RichText, from: number, to: number, at: number): Moved | undefined {
  if (to <= from || (at >= from && at <= to)) return undefined;
  const isIn = (offset: number): boolean => offset >= from && offset < to;
  const stay = markersIn(text).pairs.flatMap(({ start, end }) => (isIn(start) === isIn(end) ? [] : [isIn(start) ? start : end])).sort((a, b) => a - b);
  const parts = [...stay, to].map((end, i) => ({ start: i ? stay[i - 1]! + 1 : from, end })).filter(({ start, end }) => end > start);
  if (!parts.length) return undefined;
  // What a marker that stays has parted comes together, and text without a mark there would be one with what comes after it.
  const torn = stay.filter((place) => place > from && isUnmarkedEnd(text, place));
  if (torn.length) {
    const delta = deltaOf(torn.map((at) => ({ at, insert: [{ insert: '\n' }] }))), now = (offset: number): number => mapOffset(delta, offset, 1)!;
    const moved = moveStretch(applyDelta(text, delta), now(from), now(to), now(at));
    return moved && { steps: [{ delta }, ...moved.steps], placeOf: (offset) => moved.placeOf(now(offset)) };
  }
  // Two tables next to each other would be one, and text without a mark one with what comes after it.
  const starts = blockStarts(text), before = (offset: number): Block | undefined => (offset ? text.blocks[locate(text, offset - 1).index] : undefined), after = (offset: number): Block | undefined => text.blocks[starts.indexOf(offset)];
  const mark: Insertion = { insert: '\n' }, first = isUnmarkedEnd(text, at) || (isObject(before(at)) && isObject(after(from))), last = isUnmarkedEnd(text, to) || (isObject(before(to)) && isObject(after(at)));
  const stays = isUnmarkedEnd(text, from) || (isObject(before(from)) && isObject(after(to)));
  const marks = [first, last].filter(Boolean).map(() => mark), steps: Moved['steps'][number][] = [];
  if (stays || marks.length) steps.push({ delta: deltaOf([...(stays ? [{ at: from, insert: [mark] }] : []), ...(marks.length ? [{ at, insert: marks }] : [])]) });
  // With these marks, and what is moved goes between those two.
  const isBack = at < from, shift = (stays ? 1 : 0) + (isBack ? marks.length : 0), goal = at + (first ? 1 : 0) + (stays && !isBack ? 1 : 0);
  let done = 0;
  for (const { start, end } of parts) {
    const count = end - start;
    steps.push(isBack ? { move: start + shift, count, to: goal + done } : { move: start + shift - done, count, to: goal - count });
    done += count;
  }
  const moved = steps.reduce((text, step) => applyDelta(text, 'delta' in step ? step.delta : moving(text, step.move, step.count, step.to)), text);
  const mended = deltaOf([...textProblems(moved)].flatMap(({ fix }) => fix));
  const length = to - from - stay.length, gone = at > from ? length - (stays ? 1 : 0) : 0, start = Math.min(at - gone + (first ? 1 : 0), textLength(moved));
  const placeOf = (offset: number): number => mapOffset(mended, start + Math.min(offset - from - stay.filter((one) => one < offset).length, length - 1), 1) ?? start;
  return { steps: mended.length ? [...steps, { delta: mended }] : steps, placeOf };
}

const isObject = (block: Block | undefined): boolean => block !== undefined && !isParagraph(block) && !isMarker(block);
