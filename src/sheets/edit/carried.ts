// Formulas that are carried elsewhere with what is in their row, as when it is sorted. What a formula says of its own row or column
// without a $, it says of the one it is in now: '=B5*C5' in the fifth row is '=B2*C2' in the second, as if it had been copied there.
//
// Nothing of it is written anew. A canonical text (canonical.ts) has only a note before it for which cell it was written, and in
// which it is now. So it does not matter by what way it came there, and it is as it was when it comes back.
import { BASE, type Id } from '../../core/edit/sequence.ts';
import { withReferences } from '../formula/references.ts';
import type { Cell } from '../model.ts';
import { MARK, pack, REFERENCE, unpack, type CanonicalArea, type Coordinate, type Corner } from './marks.ts';

export type CellId = readonly [row: Id, column: Id];
export interface Way {
  readonly from: CellId;
  readonly to: CellId;
}

export const NOTE = '\ufdd0';              // not a character, so it is in no text

const isId = (value: unknown): value is Id => Array.isArray(value) && value.length === 2 && value.every(Number.isSafeInteger);
const isAt = (at: Coordinate, [client, counter]: Id): boolean =>
  (typeof at === 'number' ? client === BASE && at === counter : typeof at !== 'string' && at[0] === client && at[1] === counter);
export const isSameCell = ([row, column]: CellId, [otherRow, otherColumn]: CellId): boolean => isAt(row, otherRow) && isAt(column, otherColumn);

// Whether a formula has to be read before it can be shown, though nothing has moved.
export const isNoted = (cell: Cell | undefined): boolean => cell?.formula?.startsWith(NOTE) ?? false;

// The text without the note.
export function read(text: string): { readonly text: string; readonly way?: Way } {
  if (!text.startsWith(NOTE)) return { text };
  const end = text.indexOf(NOTE, 1), rest = text.slice(end + 1).replaceAll(NOTE, '');
  try {
    const ids: unknown = JSON.parse(text.slice(1, end));
    if (Array.isArray(ids) && ids.length === 4 && ids.every(isId)) return { text: rest, way: { from: [ids[0]!, ids[1]!], to: [ids[2]!, ids[3]!] } };
  } catch { /* somebody else has made it */ }
  return { text: rest };
}

// What is in one cell, for another one.
export function carriedText(text: string, from: CellId, to: CellId): string {
  if (isSameCell(from, to)) return text;
  const { text: own, way } = read(text), start = way?.from ?? from;
  return isSameCell(start, to) ? own : NOTE + JSON.stringify([...start, ...to]) + NOTE + own;
}

// What it says of its own row and column, for where it is now.
export function onTheWay(area: CanonicalArea, { from: [row, column], to: [toRow, toColumn] }: Way): CanonicalArea {
  const { from, to, whole } = area, corner = (one: Corner): Corner => ({
    ...one, ...(!one.fixedRow && whole !== 'columns' && isAt(one.row, row) && { row: plain(toRow) }),
    ...(!one.fixedColumn && whole !== 'rows' && isAt(one.column, column) && { column: plain(toColumn) }),
  });
  return { ...area, from: corner(from), ...(to && { to: corner(to) }) };
}
const plain = (id: Id): Coordinate => (id[0] === BASE ? id[1] : id);

const OWN: Id = [0, -1];                   // no row has this

// What a formula says, whatever cell it is in, to compare it with another one; and whether it says something of other rows, or
// columns, that would be others if it were copied elsewhere.
export function seenFrom(text: string, cell: CellId): { readonly text: string; readonly leadsTo: { readonly rows: boolean; readonly columns: boolean } } {
  const { text: own, way } = read(text), leadsTo = { rows: false, columns: false };
  const seen = (area: CanonicalArea): string => {
    const now = onTheWay(area, { from: way?.from ?? cell, to: [OWN, OWN] });
    for (const { row, column, fixedRow, fixedColumn } of [now.from, now.to ?? now.from]) {
      leadsTo.rows ||= !fixedRow && now.whole !== 'columns' && row !== OWN[1];
      leadsTo.columns ||= !fixedColumn && now.whole !== 'rows' && column !== OWN[1];
    }
    return pack({ area: now });
  };
  const result = own.startsWith(MARK)
    ? own.slice(1).replace(REFERENCE, (all, json: string) => {
      const { sheet, area } = unpack(json) ?? {};
      return area && sheet === undefined ? seen(area) : all;
    })
    : withReferences(own, ({ prefix, area }) => (area && !prefix ? seen(area) : undefined));
  return { text: result, leadsTo };
}
