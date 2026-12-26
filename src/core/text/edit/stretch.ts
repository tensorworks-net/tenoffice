// Whole paragraphs, and what stands between paragraphs, put elsewhere in their text.
import { append } from '../../lists.ts';
import { applyDelta, mapOffset, sliceText, toDelta, type Delta } from '../delta.ts';
import { blockStarts, isParagraph, locate, textLength, type Block, type RichText } from '../text.ts';
import { textProblems } from './check.ts';
import { isMarker, markersIn } from './markers.ts';
import { deltaOf, type Insertion, type Splice } from './pieces.ts';
import { isUnmarkedEnd } from './selection.ts';

export interface Moved {
  readonly deltas: readonly Delta[];       // one after the other
  readonly placeOf: (offset: number) => number; // where something that was in the stretch is now
}

// Moves what is between two offsets before a third, all of them where a paragraph or an object between paragraphs begins. If
// only one marker of a pair is in it, that one stays. Undefined if there is nothing to be done.
export function moveStretch(text: RichText, from: number, to: number, at: number): Moved | undefined {
  if (to <= from || (at >= from && at <= to)) return undefined;
  const isIn = (offset: number): boolean => offset >= from && offset < to;
  const stay = markersIn(text).pairs.flatMap(({ start, end }) => (isIn(start) === isIn(end) ? [] : [isIn(start) ? start : end])).sort((a, b) => a - b);
  const splices: Splice[] = [], insert: Insertion[] = [];
  let begin = from;
  for (const end of [...stay, to]) {
    if (end > begin) {
      splices.push({ at: begin, delete: end - begin });
      append(insert, toDelta(sliceText(text, begin, end)) as Insertion[]);
    }
    begin = end + 1;
  }
  if (!insert.length) return undefined;
  // Two tables next to each other would be one, and text without a mark one with what comes after it.
  const starts = blockStarts(text), before = (offset: number): Block | undefined => (offset ? text.blocks[locate(text, offset - 1).index] : undefined), after = (offset: number): Block | undefined => text.blocks[starts.indexOf(offset)];
  const mark: Insertion = { insert: '\n' }, first = isUnmarkedEnd(text, at) || (isObject(before(at)) && isObject(after(from))), last = isUnmarkedEnd(text, to) || (isObject(before(to)) && isObject(after(at)));
  const stays = isUnmarkedEnd(text, from) || (isObject(before(from)) && isObject(after(to)));
  if (stays) splices.push({ at: from, insert: [mark] });
  splices.push({ at, insert: [...(first ? [mark] : []), ...insert, ...(last ? [mark] : [])] });
  const delta = deltaOf(splices), moved = applyDelta(text, delta), mended = deltaOf([...textProblems(moved)].flatMap(({ fix }) => fix));
  const length = to - from - stay.length, gone = at > from ? length - (stays ? 1 : 0) : 0, start = Math.min(at - gone + (first ? 1 : 0), textLength(moved));
  const placeOf = (offset: number): number => mapOffset(mended, start + Math.min(offset - from - stay.filter((one) => one < offset).length, length - 1), 1) ?? start;
  return { deltas: mended.length ? [delta, mended] : [delta], placeOf };
}

const isObject = (block: Block | undefined): boolean => block !== undefined && !isParagraph(block) && !isMarker(block);
