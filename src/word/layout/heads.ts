// Which cells of a table are the heads of others, for those who have it read to them. A row that is repeated on every page is one,
// and Word has nothing else to say so; but a table whose style sets its first row or column apart shows them as heads to all who
// see it, and they are no less so for the others.
import { styleSheet } from '../resolve/index.ts';
import type { WordDocument } from '../model.ts';
import type { TableFormat } from './format.ts';

export interface Heads {
  readonly rows: ReadonlySet<number>;
  readonly column: boolean;                // the first one
}

const known = new WeakMap<TableFormat, Heads>();

export function headsOf(document: WordDocument, format: TableFormat): Heads {
  let heads = known.get(format);
  if (!heads) known.set(format, (heads = findHeads(document, format)));
  return heads;
}

function findHeads(document: WordDocument, { rows, props: { look, style } }: TableFormat): Heads {
  const conditions = style === undefined ? undefined : styleSheet(document).table(style)?.conditions, repeated = [...rows.keys()].filter((row) => rows[row]!.props.header);
  const isApart = look?.firstRow === true && conditions?.firstRow !== undefined && rows.length > 1;
  return { rows: new Set(repeated.length ? repeated : isApart ? [0] : []), column: look?.firstColumn === true && conditions?.firstColumn !== undefined };
}
