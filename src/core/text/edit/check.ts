// What a rich text has to be, and how to make it so. Commands keep to it. What several people did at the same time may not
// add up to it, nor do all files; whatever reads a text therefore takes it as it is.
//
// - It ends with a paragraph; after that there are only the ends of block controls.
// - Text before an object that stands between paragraphs has a mark of its own.
// - Markers come in pairs, and between the two of a block there is a paragraph.
import { blockStarts, isParagraph, type RichText } from '../text.ts';
import { isMarker, markersIn } from './markers.ts';
import type { Splice } from './pieces.ts';

export interface TextProblem {
  readonly message: string;
  readonly offset: number;
  readonly fix: readonly Splice[];
}

const markAt = (at: number): Splice => ({ at, insert: [{ insert: '\n' }] });

export function* textProblems(text: RichText): Generator<TextProblem> {
  const starts = blockStarts(text), { blocks } = text;
  for (const { offset, embed } of markersIn(text).loose) yield { message: `${embed.type} without its other half`, offset, fix: [{ at: offset, delete: 1 }] };

  const last = blocks.findLastIndex((block) => isParagraph(block) || !(isMarker(block) && block.type.endsWith('End')));
  for (const [index, block] of blocks.entries()) {
    const start = starts[index]!, next = blocks[index + 1];
    if (isParagraph(block)) {
      if (block.open) yield { message: 'A paragraph without its mark', offset: starts[index + 1]!, fix: [markAt(starts[index + 1]!)] };
    } else if (index === last) yield { message: 'No paragraph at the end', offset: start + 1, fix: [markAt(start + 1)] };
    else if (next && !isParagraph(next) && isMarker(block) && isMarker(next) && block.type.endsWith('Start') && next.type.endsWith('End')) {
      yield { message: `${block.type} with nothing in it`, offset: start, fix: [markAt(start + 1)] };
    }
  }
  if (last < 0) yield { message: 'No paragraph at all', offset: 0, fix: [markAt(0)] };
}
