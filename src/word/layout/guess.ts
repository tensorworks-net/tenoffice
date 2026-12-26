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
  if (own.type === 'table') return (own as Table).rows.reduce((sum, row) => sum + linesOfRow(row), 0);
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

const sums = new WeakMap<readonly Block[], Float64Array>();
// How many lines there are before each block, and at the end of the list in all.
function linesBefore({ blocks }: RichText): Float64Array {
  let all = sums.get(blocks);
  if (!all) {
    sums.set(blocks, (all = new Float64Array(blocks.length + 1)));
    for (const [i, block] of blocks.entries()) all[i + 1] = all[i]! + linesOf(block);
  }
  return all;
}

export const allLines = (text: RichText): number => linesBefore(text).at(-1)!;

export function linesTo(text: RichText, { block, row = 0 }: Place): number {
  const table = text.blocks[block], before = linesBefore(text)[Math.min(block, text.blocks.length)]!;
  return before + (row && table?.type === 'table' ? (table as Table).rows.slice(0, row).reduce((sum, each) => sum + linesOfRow(each), 0) : 0);
}

// The block after so many lines, or the row of a table.
export function placeAfter(text: RichText, lines: number): Place {
  const before = linesBefore(text);
  let low = 0, high = Math.max(text.blocks.length - 1, 0);
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (before[middle]! <= lines) low = middle; else high = middle - 1;
  }
  const table = text.blocks[low];
  if (table?.type !== 'table') return { block: low };
  const { rows } = table as Table;
  let row = 0;
  for (let rest = lines - before[low]!; row < rows.length - 1 && rest >= linesOfRow(rows[row]!); row++) rest -= linesOfRow(rows[row]!);
  return row ? { block: low, row } : { block: low };
}
