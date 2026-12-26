// What was changed in one copy of a text, done to another copy that is not quite the same: it may be formatted in another way,
// and may have been changed itself in the meantime.
import { mapOffset, patch, sliceText, toDelta, type Delta } from '../delta.ts';
import type { CharacterProps } from '../properties.ts';
import { textLength, type RichText } from '../text.ts';
import { difference } from './delete.ts';
import { allLetters } from './letters.ts';
import { deltaOf, piecesIn, type Insertion, type Piece, type Splice } from './pieces.ts';

// How much two strings have in common at their starts, and after that at their ends. The last letter is their ends' first: it is
// the mark that no text can be without, so when a last paragraph is gone it is the mark before it that went.
function common(a: string, b: string): { readonly start: number; readonly end: number } {
  const most = Math.min(a.length, b.length);
  let start = 0, end = most > 0 && a.at(-1) === b.at(-1) ? 1 : 0;
  while (start < most - end && a[start] === b[start]) start++;
  while (end < most - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { start, end };
}

// Undefined if nothing was changed. The last mark of the copy stays, whatever became of the other's.
export function changeFor(copy: RichText, { from, to }: { readonly from: RichText; readonly to: RichText }): Delta | undefined {
  const [was, now, own] = [from, to, copy].map(allLetters) as [string, string, string], { start, end } = common(was, now), last = textLength(copy) - 1;
  const others = common(was, own), aside: Delta = [{ retain: others.start }, { delete: was.length - others.start - others.end }, { insert: own.slice(others.start, own.length - others.end) }]
    .filter((item) => Object.values(item)[0] !== 0 && Object.values(item)[0] !== '') as Delta;
  const there = (offset: number, side: -1 | 1 = 1): number => Math.max(0, Math.min(last, mapOffset(aside, offset, side)!)), splices: Splice[] = [];

  // Letters that are new look like those beside them, but for what they had there that those did not have.
  const isDone = own === now; // the same was done there
  const inserted = isDone ? [] : toDelta(sliceText(to, start, now.length - end)) as Insertion[], at = there(start), gone = isDone ? 0 : there(was.length - end, -1) - at;
  if (gone > 0) splices.push({ at, delete: gone });
  if (inserted.length) {
    const [beside, ownBeside] = [neighbor(from, start), neighbor(copy, at)];
    splices.push({ at, insert: inserted.map((item): Insertion => {
      const props = patch(ownBeside?.props ?? {}, difference(beside?.props ?? {}, item.props ?? {}));
      const paragraph = item.insert === '\n' ? patch(ownBeside?.paragraph?.props ?? {}, difference(beside?.paragraph?.props ?? {}, item.paragraph ?? {})) : undefined;
      return { insert: item.insert, ...(Object.keys(props).length && { props }), ...(paragraph && Object.keys(paragraph).length && { paragraph }) };
    }) });
  }
  for (const [first, second, length] of [[0, 0, start], [was.length - end, now.length - end, end]] as const) {
    const shift = first - second, pieces = [...piecesIn(to, second, second + length)];
    let i = 0;
    for (const old of piecesIn(from, first, first + length)) {
      for (; i < pieces.length; i++) {
        const one = pieces[i]!, left = Math.max(old.offset, one.offset + shift), right = Math.min(old.offset + old.length, one.offset + shift + one.length);
        if (left < right) {
          const props = difference<CharacterProps>(old.props, one.props), paragraph = old.mark && one.mark ? difference(old.paragraph!.props, one.paragraph!.props) : undefined;
          const place = there(left), retain = (left === was.length - 1 ? last + 1 : there(right, -1)) - place; // the last mark is one letter further than anything else can be
          if ((props || paragraph) && retain > 0) splices.push({ at: place, retain, ...(props && { props }), ...(paragraph && { paragraph }) });
        }
        if (one.offset + shift + one.length > old.offset + old.length) break; // it goes on in the next
      }
    }
  }
  return splices.length ? deltaOf(splices) : undefined;
}

// The letter before a place in the same paragraph, or else the one after it.
function neighbor(text: RichText, offset: number): Piece | undefined {
  const [before] = offset > 0 ? piecesIn(text, offset - 1, offset) : [], [after] = piecesIn(text, offset, offset + 1);
  return before && !before.mark ? before : after ?? before;
}
