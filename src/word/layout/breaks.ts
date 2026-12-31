// Where text may be broken, and what has to stay together.
import { equal } from '../../core/equal.ts';
import type { Line, ParagraphLayout } from '../../core/text/layout.ts';
import type { BlockFormat, ParagraphFormat, RowFormat, Story } from './format.ts';
import type { Cursor } from './types.ts';

export const TOLERANCE = 0.02; // what is over by less than this fits. A twentieth of a point is too much for Word (word-units.docx U7b), and so is 0.028 (word-stops-text3.docx PB7h)

export function breaksBefore(format: BlockFormat): boolean {
  if (format.kind === 'paragraph') return format.props.pageBreakBefore === true;
  const first = format.kind === 'table' ? format.rows[0]?.cells[0]?.story.format(0) : undefined;
  return first !== undefined && breaksBefore(first);
}

// Where a paragraph kept together is too tall for a whole column, Word breaks it between
// pages, never between columns on the same page (word-keep-together.docx K1 to K4).
export function splitsKept(story: Story, next: Cursor): boolean {
  if (!next.offset && !next.cells) return false;
  const format = story.format(next.block);
  if (format.kind === 'table' && next.row !== undefined) {
    // A row kept as one, and lines kept together within a cell, break in the same places
    // (word-stops-tables.docx RW11, word-stops-rows2.docx RW19).
    return !!format.rows[next.row]?.props.cantSplit || !!next.cells?.some(({ row, cell, from }) =>
      from && splitsKept(format.rows[row]!.cells[cell]!.story, from));
  }
  return format.kind === 'paragraph' && format.props.keepLines === true;
}

// The frame that a block stands in. A table is in one if its rows are, and for Word a row is where its first paragraph is, whatever the others
// say. (It takes the rows that are not out of the frame; here the table is in it as a whole or not at all.) One that is placed as tables
// are since Word 2000 says the same of its paragraphs, for programs before that.
export function frameAround(format: BlockFormat): ParagraphFormat['frame'] {
  if (format.kind === 'paragraph') return format.frame;
  if (format.kind === 'empty' || format.props.floating) return undefined;
  const frame = frameOfRow(format.rows[0]);
  return frame && !frame.dropCap && format.rows.every((row) => equal(frameOfRow(row), frame)) ? frame : undefined;
}
function frameOfRow(row: RowFormat | undefined): ParagraphFormat['frame'] {
  const first = row?.cells[0]?.story.format(0);
  return first?.kind === 'paragraph' ? first.frame : undefined;
}

// Whether something in a block may be above it, beside the text of the blocks before.
export const reachesUp = (format: BlockFormat): boolean => (format.kind === 'paragraph'
  ? (format.frame?.y?.offset ?? 0) < 0 || format.floats.some(({ drawing }) => (drawing.anchor?.y?.offset ?? 0) < 0)
  : format.kind === 'table' && (format.props.floating?.y?.offset ?? 0) < 0);

export function keepsWithNext(format: BlockFormat): boolean {
  if (format.kind === 'paragraph') return format.props.keepWithNext === true || format.frame !== undefined;
  return format.kind === 'table' && (format.props.floating !== undefined || frameAround(format) !== undefined);
}

// How many lines may stay when only those before `count` fit: usually two at least on each side of a break, all or none of a
// paragraph whose lines are kept together. If there is nothing above to go on without, they stay as they fit.
export function breakableAt(format: ParagraphFormat, total: number, first: number, count: number, continued: boolean,
  occupied: boolean): number {
  if (count === total) return count;
  const { keepLines, widowControl = true, widows = 2, orphans = 2 } = format.props;
  if (keepLines && occupied && !continued) return first;
  if (!widowControl) return count;
  const kept = Math.min(count, total - Math.max(1, widows));
  if (kept >= first + (continued ? 1 : Math.max(1, orphans))) return kept;
  return occupied ? first : Math.max(count, first + 1);
}

// The line that a cursor points to. A layout from an offset begins there; one of the whole paragraph is used again if
// a line of it begins there too.
export function firstLine(layout: ParagraphLayout, offset: number): number {
  if (!offset) return 0;
  let low = 0, high = layout.lines.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (layout.lines[middle]!.start < offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

// After a page break at the end of a paragraph there is only its mark, which stays on the page, and its number is not seen. After a column break it
// is a line of its own in the next column (word-balance.docx W1).
export function restIsEmpty({ lines }: ParagraphLayout, count: number, takesMark: boolean): boolean {
  return !takesMark && count === lines.length - 1 && lines[count - 1]?.ends !== 'column'
    && lines[count]!.fragments.every((fragment) => fragment.kind === 'mark' || fragment.kind === 'label' || !fragment.width);
}

// With a hyphen that is not in the text.
export const isDivided = ({ fragments }: Line): boolean => fragments.some(({ text, start, end }) => text === '-' && start === end);
export const breaksHere = ({ ends }: Line): boolean => ends === 'page' || ends === 'column';
export const onlyMark = ({ fragments }: Line): boolean => fragments.every((fragment) => fragment.kind === 'mark' || !fragment.width);
