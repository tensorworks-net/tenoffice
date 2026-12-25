// What stands in a block besides letters, in the cells of a table too: notes, drawings, the ends of comments. With the
// way to each, so that who finds something also knows where in the document it is.
import type { Path } from '../../core/document/op.ts';
import { blockLength, embeds, isParagraph, type Block, type RichText } from '../../core/text/text.ts';
import type { Table, TableRow, WordEmbed } from '../model.ts';
import { retyped } from '../resolve/index.ts';

export interface Within {
  readonly embed: WordEmbed;
  readonly path: Path;                     // begins with an offset in the block
}

const known = new WeakMap<Block, readonly Within[]>();

export function within(block: Block): readonly Within[] {
  let found = known.get(block);
  if (!found) known.set(block, (found = isParagraph(block)
    ? [...embeds({ blocks: [block] } as RichText)].map(({ embed, offset }) => ({ embed: embed as WordEmbed, path: [offset] }))
    : block.type === 'table' ? inCells(block as Table) : [{ embed: block as WordEmbed, path: [0] }]));
  return found;
}

function inCells(table: Table): readonly Within[] {
  const edit = retyped(table), old = edit && known.get(edit.before as unknown as Block), isEmpty = ({ rows }: Table) => edit!.rows.every((r) => !withinRow(rows[r]!).length);
  if (old && isEmpty(edit.before) && isEmpty(table)) return old;
  return table.rows.flatMap((row, r) => withinRow(row).map(({ embed, path }) => ({ embed, path: [0, 'rows', r, ...path] })));
}

const inRows = new WeakMap<TableRow, readonly Within[]>();
const NOTHING: readonly Within[] = [];

// The same with paths from the row.
export function withinRow(row: TableRow): readonly Within[] {
  let found = inRows.get(row);
  if (!found) {
    const all = row.cells.flatMap(({ content }, c) => [...withPaths(content, ['cells', c, 'content'])]);
    inRows.set(row, (found = all.length ? all : NOTHING));
  }
  return found;
}

// All of that in a text, with paths that begin with `path`, which is the text's.
export function* withPaths({ blocks }: RichText, path: Path): Generator<Within> {
  let start = 0;
  for (const block of blocks) {
    for (const { embed, path: inner } of within(block)) yield { embed, path: [...path, ...inBlock(start, inner)] };
    start += blockLength(block);
  }
}

// A path from a block as one from the text, in which the block begins at `start`.
export const inBlock = (start: number, [offset, ...rest]: Path): Path => [start + (offset as number), ...rest];
