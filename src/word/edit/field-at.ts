// Which field somebody is in. By itself, for menus ask that, which should not have to load what works out what fields say.
import type { Path } from '../../core/document/op.ts';
import { markersIn, type Pair } from '../../core/text/edit/markers.ts';
import { rangeOf, textOf, type TextSelection } from '../../core/text/edit/selection.ts';
import type { FieldStart, WordDocument } from '../model.ts';

export interface FieldAt {
  readonly path: Path;                     // of its start
  readonly field: FieldStart;
  readonly from: number;                   // its result
  readonly to: number;
}

export const asField = (path: Path, { start, end, embed }: Pair): FieldAt => ({ path: [...path, start], field: embed as FieldStart, from: start + 1, to: end });

// The innermost field a selection is in, of those that are asked for.
export function fieldAt(document: WordDocument, selection: TextSelection, which: (field: FieldStart) => boolean = () => true): FieldAt | undefined {
  const { path, from, to } = rangeOf(document, selection);
  const pair = markersIn(textOf(document, path)).pairs.findLast(({ start, end, embed }) =>
    embed.type === 'fieldStart' && start <= from && end + 1 >= to && (from < to || (start < from && from <= end)) && which(embed as FieldStart));
  return pair && asField(path, pair);
}

// Whether what is selected, or the caret, is in a citation (`sources.ts`).
export const citationFieldAt = (document: WordDocument, selection: TextSelection): FieldAt | undefined => fieldAt(document, selection, ({ instruction }) => /^\s*CITATION\b/i.test(instruction));
