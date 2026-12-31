// About how far into a document something is, before the pages there are laid out: in lines of an ordinary width, by the
// length of the text. How many of them go on a page is known from the pages there are.
import { inlineLength, isParagraph, type Block, type RichText } from '../../core/text/text.ts';
import type { SectionProps, Table, TableRow, WordEmbed } from '../model.ts';
import type { Cursor } from './types.ts';

const LETTERS = 80, POINTS = 14;           // in a line, and its height
// On a page of a section, before there is one.
export const linesOn = ({ height, marginTop, marginBottom }: SectionProps): number => Math.max(1, (height - Math.abs(marginTop) - Math.abs(marginBottom)) / POINTS);
export type Place = Pick<Cursor, 'block' | 'row'>;

const known = new WeakMap<Block | TableRow, number>();
function remembered<T extends Block | TableRow>(what: T, count: (what: T) => number): number {
  let lines = known.get(what);
  if (lines === undefined) known.set(what, (lines = count(what)));
  return lines;
}

const linesOf = (block: Block): number => remembered(block, (own) => {
  if (own.type === 'table') return linesBefore((own as Table).rows, linesOfRow).at(-1)!;
  if (!isParagraph(own)) return 1;
  let letters = 0, lines = 1;
  for (const inline of own.content) {
    const embed = inline.embed as WordEmbed | undefined;
    if (embed?.type === 'drawing' && !embed.anchor) lines += (embed.drawing.frame?.height ?? 0) / POINTS;
    else letters += inlineLength(inline);
  }
  return lines + Math.floor(letters / LETTERS);
});
// Its cells stand side by side, and share the width.
const linesOfRow = (row: TableRow): number => remembered(row, ({ cells }) =>
  cells.reduce((most, { content }) => Math.max(most, content.blocks.reduce((sum, block) => sum + 1 + (linesOf(block) - 1) * cells.length, 0)), 1));

const sums = new WeakMap<readonly (Block | TableRow)[], Float64Array>();
// How many lines there are before each block or row, and at the end of the list in all.
function linesBefore<T extends Block | TableRow>(items: readonly T[], count: (item: T) => number): Float64Array {
  let all = sums.get(items);
  if (!all) {
    sums.set(items, (all = new Float64Array(items.length + 1)));
    for (let i = 0; i < items.length; i++) all[i + 1] = all[i]! + count(items[i]!);
  }
  return all;
}

export const allLines = (text: RichText): number => linesBefore(text.blocks, linesOf).at(-1)!;

export function linesTo(text: RichText, { block, row = 0 }: Place): number {
  const table = text.blocks[block], before = linesBefore(text.blocks, linesOf)[Math.min(block, text.blocks.length)]!;
  if (!row || table?.type !== 'table') return before;
  const { rows } = table as Table;
  return before + linesBefore(rows, linesOfRow)[Math.min(row, rows.length)]!;
}

function indexAfter(before: Float64Array, lines: number): number {
  let low = 0, high = Math.max(before.length - 2, 0);
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (before[middle]! <= lines) low = middle; else high = middle - 1;
  }
  return low;
}

// The block after so many lines, or the row of a table.
export function placeAfter(text: RichText, lines: number): Place {
  const before = linesBefore(text.blocks, linesOf), block = indexAfter(before, lines), table = text.blocks[block];
  if (table?.type !== 'table') return { block };
  const row = indexAfter(linesBefore((table as Table).rows, linesOfRow), lines - before[block]!);
  return row ? { block, row } : { block };
}
