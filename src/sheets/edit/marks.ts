// References in canonical texts (canonical.ts) that cannot be said as text, for they are about what came in later: how they are packed.
import type { ObjectId } from '../../core/edit/change.ts';
import type { Id } from '../../core/edit/sequence.ts';

export const MARK = '\uffff', END = '\ufffe';     // not characters, so they are in no text
export const REFERENCE = /\uffff([^\uffff\ufffe]*)\ufffe(#REF!)?/g;

// A row or column in a canonical reference: as it was in the beginning, by identity, or ('3', '-1') so far from the anchor. With several
// identities one after the other it is the first that is there (ends.ts).
export type Coordinate = number | Id | readonly number[] | string;
export interface Corner {
  readonly row: Coordinate;
  readonly column: Coordinate;
  readonly fixedRow?: boolean;
  readonly fixedColumn?: boolean;
}
export interface CanonicalArea {
  readonly from: Corner;
  readonly to?: Corner;
  readonly whole?: 'rows' | 'columns';
}

export interface Marked {
  readonly sheet?: ObjectId;
  readonly last?: ObjectId;                // of several sheets
  readonly area?: CanonicalArea;
}

export const pack = ({ sheet, last, area }: Marked): string => {
  const corner = ({ row, column, fixedRow, fixedColumn }: Corner): unknown[] => [row, column, (fixedRow ? 1 : 0) + (fixedColumn ? 2 : 0)];
  const place = area ? [area.whole ?? 0, corner(area.from), ...(area.to ? [corner(area.to)] : [])] : [];
  return MARK + JSON.stringify([sheet ?? 0, last ?? 0, ...place]) + END;
};

type Packed = readonly [row: Coordinate, column: Coordinate, fixed: number];

const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;
const isCoordinate = (value: unknown): boolean =>
  isCount(value) || (typeof value === 'string' && /^-?\d+$/.test(value)) ||
    (Array.isArray(value) && value.length > 0 && value.length % 2 === 0 && value.every(isCount));
const isPacked = (value: unknown): value is Packed => Array.isArray(value) && value.slice(0, 2).every(isCoordinate);

// Undefined if it is not what `pack` makes: it comes from someone else.
export function unpack(json: string): Marked | undefined {
  let packed: unknown;
  try {
    packed = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!Array.isArray(packed)) return undefined;
  const [sheet, last, whole, from, to] = packed as unknown[];
  if (
    [sheet, last].some((id) => id !== 0 && typeof id !== 'string') || (last && !sheet) ||
    (packed.length > 2 && !isPacked(from)) || (to !== undefined && !isPacked(to))
  ) return undefined;
  const corner = ([row, column, fixed]: Packed): Corner =>
    ({ row, column, ...(fixed & 1 && { fixedRow: true }), ...(fixed & 2 && { fixedColumn: true }) });
  return {
    ...(typeof sheet === 'string' && { sheet }), ...(typeof last === 'string' && { last }),
    ...(isPacked(from) && {
      area: { from: corner(from), ...(isPacked(to) && { to: corner(to) }), ...((whole === 'rows' || whole === 'columns') && { whole }) },
    }),
  };
}
