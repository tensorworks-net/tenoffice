// References that mean the same for everyone, whatever rows, columns and sheets come and go.
//
// What people send each other says 'A5' for the cell that was in the fifth row in the document everyone started from, and
// 'Data' for the sheet that had that name then. That is the canonical form of a text. So the texts of the original
// document are canonical as they are. Only what came in later has to be named by its identity: a text with such places
// begins with a MARK, and has each reference that is not simply text between MARK and END.
//
// `shown` gives what the document shows for a canonical text, as Excel would have it: a range shrinks to what is left of
// it, what is gone is #REF!. It is a function of the text and of where everything is now, so all see the same, and what was
// lost comes back when the rows do. `canonical` is the way back, for what someone writes.
import type { ObjectId } from '../../core/edit/change.ts';
import { BASE, type Id } from '../../core/edit/sequence.ts';
import { referencesIn, renumbered, withReferences, type Reference } from '../formula/references.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import {
  areaName, areaOf, bounds, parseRange, parseRanges, placeOf, prefixName, rangeName, rangeOf, sameName, type Area,
  type Place,
} from '../refs.ts';
import type { Axis } from './axis.ts';

// How a text is to be read.
export type Kind =
  | 'formula'
  | 'name'                                 // the formula of a defined name: only what has a $ is a place, the rest is how far from A1
  | 'relative'                             // of a condition: what has no $ is how far it is from the first cell of `ranges`
  | 'range'                                // of cells of the sheet it is in
  | 'ranges'                               // several, with spaces between them
  | 'point'                                // a cell; the next one if it goes
  | 'points'                               // as ranges, with the same patience
  | 'corner'                               // a cell that is always as far from another one, which `ranges` says
  | 'place'                                // a cell by its name, whatever moves
  | 'title';                               // the name of a sheet

export interface Where {
  readonly sheet?: ObjectId;               // the one the text is in
  readonly ranges?: { readonly shown: string; readonly canonical: string }; // that a relative formula, or a corner, counts from
}

// Where everything is at some moment.
export interface Structure {
  readonly ids: readonly ObjectId[];                      // of the sheets, in order
  readonly names: readonly string[];
  sheetNamed(name: string): ObjectId | undefined;         // the one that is called so now
  originally(name: string): ObjectId | undefined;         // the one that was called so in the beginning
  originalName(sheet: ObjectId): string | undefined;
  position(sheet: ObjectId): { readonly index: number; readonly shown: boolean }; // if it is gone, how many are before it
  axes(sheet: ObjectId): Axes;
}
// Of rows and columns that nobody has touched there is none: they are where they were when the sheet came.
export interface Axes {
  readonly rows: Axis | undefined;
  readonly columns: Axis | undefined;
}
const UNTOUCHED: Axes = { rows: undefined, columns: undefined };

const MARK = '\uffff', END = '\ufffe';     // not characters, so they are in no text
const REFERENCE = /\uffff([^\uffff\ufffe]*)\ufffe(#REF!)?/g;
export const LOST = '#REF!';

// Whether a canonical text may refer to another sheet than the one it is in.
export const leadsElsewhere = (text: string): boolean => text.startsWith(MARK) || text.includes('!');

// A row or column in a canonical reference: as it was in the beginning, by identity, or ('3', '-1') so far from the anchor.
type Coordinate = number | Id | string;
interface Corner {
  readonly row: Coordinate;
  readonly column: Coordinate;
  readonly fixedRow?: boolean;
  readonly fixedColumn?: boolean;
}
interface CanonicalArea {
  readonly from: Corner;
  readonly to?: Corner;
  readonly whole?: 'rows' | 'columns';
}

// What relative places count from: a cell as it is shown, and as it is in the canonical text if that says it plainly.
interface Origin {
  readonly row: number;
  readonly column: number;
  readonly plain?: { readonly row: number; readonly column: number };
}
const A1: Origin = { row: 0, column: 0, plain: { row: 0, column: 0 } };
const NOWHERE: Origin = { row: NaN, column: NaN, plain: { row: 0, column: 0 } }; // of a condition whose cells are gone

function originOf(kind: Kind, { ranges }: Where): Origin | undefined {
  if (kind === 'name') return A1;
  if ((kind !== 'relative' && kind !== 'corner') || !ranges) return undefined;
  const now = bounds(parseRanges(ranges.shown));
  const plain = ranges.canonical.startsWith(MARK) ? undefined : bounds(parseRanges(ranges.canonical));
  return now && { row: now.top, column: now.left, ...(plain && { plain: { row: plain.top, column: plain.left } }) };
}

// ---- from canonical to shown ----

export function shown(text: string, kind: Kind, where: Where, structure: Structure): string {
  if (kind === 'title' || kind === 'place') return text;
  const isMarked = text.startsWith(MARK);
  if (isRanges(kind)) return shownRanges(text, kind, where, structure);
  const origin = originOf(kind, where) ?? (kind === 'relative' ? NOWHERE : undefined);
  if (isMarked) {
    return text.slice(1).replace(REFERENCE, (_, json: string, error = '') => {
      const marked = unpack(json);
      if (!marked) return LOST;
      const { sheet, last, area } = marked;
      const prefix = last !== undefined ? threeDimensional(sheet!, last, structure) : sheet === undefined ? '' : prefixOf(sheet, structure);
      const place = area ? shownArea(area, sheet ?? where.sheet, structure, origin) : undefined;
      const rest = area ? (place ? areaName(place) : LOST) : error;
      return prefix === undefined ? lost(rest) : prefix + rest;
    });
  }
  if (!origin && where.sheet !== undefined) {
    const { rows, columns } = structure.axes(where.sheet), quick = renumbered(text, rows?.now ?? stays, columns?.now ?? stays);
    if (quick !== undefined) return quick;
  }
  return withReferences(text, (reference) => shownReference(text, reference, where.sheet, structure, origin));
}
const stays = (index: number): number => index;

// Undefined if it is written as it is shown.
function shownReference(
  text: string, { end, prefix, behind, area }: Reference, home: ObjectId | undefined, structure: Structure,
  origin: Origin | undefined,
): string | undefined {
  if (prefix && (prefix.book !== undefined || prefix.sheet === undefined)) return undefined;
  const rest = (): string => text.slice(behind, end);
  if (prefix?.last !== undefined) {
    const first = structure.originally(prefix.sheet!), last = structure.originally(prefix.last);
    if (first === undefined || last === undefined) return undefined;
    const now = threeDimensional(first, last, structure);
    return now === undefined ? lost(rest()) : now === prefixName(prefix) ? undefined : now + rest();
  }
  const sheet = prefix ? structure.originally(prefix.sheet!) : home;
  if (prefix && sheet === undefined) return undefined;
  const place = area && shownArea(area, sheet, structure, origin);
  const now = place === area ? undefined : place ? areaName(place) : LOST;
  if (!prefix) return now;
  const { index, shown: isThere } = structure.position(sheet!);
  if (!isThere) return lost(now ?? rest());
  const name = structure.names[index]!;
  if (!sameName(name, prefix.sheet!)) return prefixName({ sheet: name }) + (now ?? rest());
  return now === undefined ? undefined : prefixName(prefix) + now;
}

// Of a sheet that is gone.
const lost = (rest: string): string => (rest === LOST ? LOST : LOST + rest);

const prefixOf = (sheet: ObjectId, structure: Structure): string | undefined => {
  const { index, shown: isThere } = structure.position(sheet);
  return isThere ? prefixName({ sheet: structure.names[index]! }) : undefined;
};

// From one sheet to another. If one of them is gone, it ends at the next one between them.
function threeDimensional(first: ObjectId, last: ObjectId, structure: Structure): string | undefined {
  const a = structure.position(first), b = structure.position(last);
  if (a.shown && b.shown) return prefixName({ sheet: structure.names[a.index]!, last: structure.names[b.index]! });
  // With as many before both, the one that is gone comes first.
  const [low, high] = a.index < b.index || (a.index === b.index && !a.shown) ? [a, b] : [b, a];
  const names = structure.names.slice(low.index, high.index + (high.shown ? 1 : 0));
  return names.length ? prefixName({ sheet: names[0]!, ...(names.length > 1 && { last: names.at(-1)! }) }) : undefined;
}

// The same object if nothing about it changed; undefined if it is gone.
function shownArea(
  area: CanonicalArea, sheet: ObjectId | undefined, structure: Structure, origin?: Origin, isLoose = false,
): Area | undefined {
  const { rows, columns } = sheet === undefined ? UNTOUCHED : structure.axes(sheet);
  const { from, to = from, whole } = area;
  let top: number, left: number, bottom: number, right: number;
  if (origin && !isFixed(area)) {
    const row = ({ row: at, fixedRow }: Corner): number =>
      whole === 'columns' ? (at as number)
        : fixedRow ? nearest(rows, at, MAX_ROWS)
        : fromOrigin(at, origin.row, origin.plain?.row, rows, MAX_ROWS, isLoose);
    const column = ({ column: at, fixedColumn }: Corner): number =>
      whole === 'rows' ? (at as number)
        : fixedColumn ? nearest(columns, at, MAX_COLUMNS)
        : fromOrigin(at, origin.column, origin.plain?.column, columns, MAX_COLUMNS, isLoose);
    [top, left, bottom, right] = [row(from), column(from), row(to), column(to)];
  } else {
    top = end(rows, from.row, to.row, MAX_ROWS, isLoose);
    left = end(columns, from.column, to.column, MAX_COLUMNS, isLoose);
    bottom = from === to ? top : end(rows, to.row, from.row, MAX_ROWS, isLoose);
    right = from === to ? left : end(columns, to.column, from.column, MAX_COLUMNS, isLoose);
  }
  if (top < 0 || left < 0 || bottom < 0 || right < 0) return undefined;
  if (top === from.row && left === from.column && bottom === to.row && right === to.column) return area as Area;
  const first = placeOf(top, left, from.fixedRow, from.fixedColumn);
  if (!area.to) return { from: first };
  const last = placeOf(bottom, right, to.fixedRow, to.fixedColumn);
  return whole ? { whole, from: first, to: last } : { from: first, to: last };
}


const isFixed = ({ from, to = from, whole }: CanonicalArea): boolean =>
  [from, to].every(({ fixedRow, fixedColumn }) => (fixedRow || whole === 'columns') && (fixedColumn || whole === 'rows'));

// These give -1 for what is gone.

const find = (axis: Axis | undefined, at: Coordinate): number => {
  if (typeof at === 'number') return axis ? axis.find(BASE, at) : at;
  return axis ? axis.find((at as Id)[0], (at as Id)[1]) : (at as Id)[1];
};

// Where one end of a range is, if the other one is at `other`. If it is gone, it is at the next row inside of the range.
// If none is left between the two, all of it is gone, or loosely, it is the row after.
function end(axis: Axis | undefined, one: Coordinate, other: Coordinate, limit: number, isLoose: boolean): number {
  if (!axis && typeof one === 'number') return one;
  if ((one === 0 && other === limit - 1) || (one === limit - 1 && other === 0)) return one; // from edge to edge, whatever is there
  const index = find(axis, one);
  if (index >= 0) return index;
  const before = ~index, theirs = find(axis, other), isLast = (theirs < 0 ? ~theirs : theirs) < before;
  if (isLast) return before - 1;
  if (theirs === ~before) return isLoose ? Math.min(before, limit - 1) : -1;
  return before;
}

function nearest(axis: Axis | undefined, at: Coordinate, limit: number): number {
  const index = find(axis, at);
  return Math.min(index < 0 ? ~index : index, limit - 1);
}

// Loosely, what would be over the end is at the end.
function fromOrigin(
  at: Coordinate, origin: number, plain: number | undefined, axis: Axis | undefined, limit: number, isLoose: boolean,
): number {
  if (typeof at !== 'string' && plain === undefined) return nearest(axis, at, limit);
  const index = origin + (typeof at === 'string' ? Number(at) : typeof at === 'number' ? at - plain! : 0);
  return index >= 0 && index < limit ? index : isLoose ? Math.min(Math.max(index, 0), limit - 1) : -1;
}

const RANGE_KINDS = ['range', 'ranges', 'point', 'points', 'corner'] as const;
type RangeKind = (typeof RANGE_KINDS)[number];
const isRanges = (kind: Kind): kind is RangeKind => (RANGE_KINDS as readonly Kind[]).includes(kind);
const isList = (kind: RangeKind): boolean => kind === 'ranges' || kind === 'points';

function shownRanges(text: string, kind: RangeKind, where: Where, structure: Structure): string {
  const isMarked = text.startsWith(MARK), isLoose = kind !== 'range' && kind !== 'ranges', { sheet } = where;
  const origin = originOf(kind, where);
  if (!isMarked && (sheet === undefined || !(structure.axes(sheet).rows || structure.axes(sheet).columns))) return text;
  let isSame = !isMarked;
  const names: string[] = [];
  for (const part of isMarked ? text.slice(1).split(' ') : isList(kind) ? text.split(/[\s,]+/) : [text]) {
    const area = part.startsWith(MARK) ? unpack(part.slice(1, -1))?.area : rangeArea(part);
    const place = area && shownArea(area, sheet, structure, origin, isLoose);
    if (!area) names.push(part);
    else if (place) names.push(place === area ? part : rangeName(rangeOf(place)));
    if (place !== area) isSame = false;
  }
  return isSame ? text : names.filter(Boolean).join(' ') || LOST;
}

// A range from its first corner to its last, without $.
function rangeArea(text: string): Area | undefined {
  const range = parseRange(text);
  return range && areaOf(range);
}

// ---- from shown to canonical ----

// A part of a text: what it is instead, if it can be said plainly, and marked.
interface Part {
  readonly at: number;
  readonly end: number;
  readonly plain: string | undefined;
  readonly marked: () => string;
}

export function canonical(text: string, kind: Kind, where: Where, structure: Structure): string {
  if (text.includes(MARK)) text = text.replaceAll(MARK, '');
  if (kind === 'title' || kind === 'place') return text;
  const parts: Part[] = [], origin = originOf(kind, where);
  if (isRanges(kind)) {
    for (const { 0: name, index: at } of isList(kind) ? text.matchAll(/[^\s,]+/g) : [Object.assign([text], { index: 0 })]) {
      const area = rangeArea(name!), end = at + name!.length;
      if (area) parts.push({ at, end, ...canonicalArea(area, name!, where.sheet, structure, origin) });
    }
  } else {
    for (const reference of referencesIn(text)) {
      const part = canonicalReference(text, reference, where.sheet, structure, origin);
      if (part) parts.push({ at: reference.at, end: reference.end, ...part });
    }
  }
  const join = (write: (part: Part) => string): string => {
    let result = '', from = 0;
    for (const part of parts) {
      result += text.slice(from, part.at) + write(part);
      from = part.end;
    }
    return result + text.slice(from);
  };
  return parts.every(({ plain }) => plain !== undefined) ? join(({ plain }) => plain!) : MARK + join(({ marked }) => marked());
}

type Written = Pick<Part, 'plain' | 'marked'>;

// Undefined if it stays as it is in both forms.
function canonicalReference(
  text: string, { at, end, prefix, behind, area }: Reference, home: ObjectId | undefined, structure: Structure,
  origin: Origin | undefined,
): Written | undefined {
  if (!prefix) return canonicalArea(area!, text.slice(at, end), home, structure, origin);
  if (prefix.book !== undefined || prefix.sheet === undefined) return undefined;
  const { originally, originalName, sheetNamed } = structure, rest = text.slice(behind, end);
  // A sheet that is not there. If one was called so in the beginning, that is not the one that is meant.
  const unknown = (names: readonly string[]): Written | undefined =>
    (names.some((name) => originally(name) !== undefined) ? { plain: undefined, marked: () => text.slice(at, end) } : undefined);
  if (prefix.last !== undefined) {
    const first = sheetNamed(prefix.sheet), last = sheetNamed(prefix.last);
    if (first === undefined || last === undefined) return unknown([prefix.sheet, prefix.last]);
    const names = [originalName(first), originalName(last)] as const;
    const isSame = originally(prefix.sheet) === first && originally(prefix.last) === last;
    return {
      plain: isSame ? text.slice(at, end)
        : names[0] === undefined || names[1] === undefined ? undefined
        : prefixName({ sheet: names[0], last: names[1] }) + rest,
      marked: () => pack({ sheet: first, last }) + rest,
    };
  }
  const sheet = sheetNamed(prefix.sheet);
  if (sheet === undefined) return unknown([prefix.sheet]);
  const name = originalName(sheet);
  const start = originally(prefix.sheet) === sheet ? text.slice(at, behind) : name === undefined ? undefined : prefixName({ sheet: name });
  const inside = area ? canonicalArea(area, rest, sheet, structure, origin, true) : { plain: rest, marked: () => pack({ sheet }) + rest };
  return { plain: start === undefined || inside.plain === undefined ? undefined : start + inside.plain, marked: inside.marked };
}

function canonicalArea(
  area: Area, text: string, sheet: ObjectId | undefined, structure: Structure, origin: Origin | undefined, isPrefixed = false,
): Written {
  const { rows, columns } = sheet === undefined ? UNTOUCHED : structure.axes(sheet);
  const { from, to, whole } = area, isAnchored = origin !== undefined && !isFixed(area);
  const isTall = to !== undefined && from.row === 0 && to.row === MAX_ROWS - 1;
  const isWide = to !== undefined && from.column === 0 && to.column === MAX_COLUMNS - 1;
  const row = ({ row: index, fixedRow }: Place): Coordinates =>
    coordinates(
      rows, index, isTall && (!isAnchored || whole === 'columns'),
      isAnchored && !fixedRow && whole !== 'columns' ? [origin.row, origin.plain?.row] : undefined, MAX_ROWS,
    );
  const column = ({ column: index, fixedColumn }: Place): Coordinates =>
    coordinates(
      columns, index, isWide && (!isAnchored || whole === 'rows'),
      isAnchored && !fixedColumn && whole !== 'rows' ? [origin.column, origin.plain?.column] : undefined, MAX_COLUMNS,
    );
  const top = row(from), left = column(from), bottom = to ? row(to) : top, right = to ? column(to) : left;
  const marked = (): string => pack({
    ...(isPrefixed && { sheet: sheet! }),
    area: {
      from: { ...from, row: top[1], column: left[1] }, ...(to && { to: { ...to, row: bottom[1], column: right[1] } }),
      ...(whole && { whole }),
    },
  });
  if (top[0] === undefined || left[0] === undefined || bottom[0] === undefined || right[0] === undefined) {
    return { plain: undefined, marked };
  }
  // It would look as if it went from edge to edge, which it does not.
  if (
    !isAnchored &&
    ((!isTall && top[0] === 0 && bottom[0] === MAX_ROWS - 1) || (!isWide && left[0] === 0 && right[0] === MAX_COLUMNS - 1))
  ) return { plain: undefined, marked };
  const isSame = top[0] === from.row && left[0] === from.column && (!to || (bottom[0] === to.row && right[0] === to.column));
  return {
    plain: isSame
      ? text
      : areaName({
        ...area, from: { ...from, row: top[0], column: left[0] },
        ...(to && { to: { ...to, row: bottom[0], column: right[0] } }),
      }),
    marked,
  };
}

type Coordinates = readonly [plain: number | undefined, marked: Coordinate];

// A row or column plainly, if it can be said so, and marked.
function coordinates(
  axis: Axis | undefined, index: number, isEdge: boolean,
  origin: readonly [shown: number, plain: number | undefined] | undefined, limit: number,
): Coordinates {
  if (isEdge) return [index, index];
  if (origin) {
    const offset = index - origin[0], plain = origin[1] === undefined ? -1 : origin[1] + offset;
    return [plain >= 0 && plain < limit ? plain : undefined, String(offset)];
  }
  const id: Id = axis ? axis.idAt(index) : [BASE, index];
  return [id[0] === BASE && id[1] < limit ? id[1] : undefined, id];
}

// ---- marked references ----

interface Marked {
  readonly sheet?: ObjectId;
  readonly last?: ObjectId;                // of several sheets
  readonly area?: CanonicalArea;
}

const pack = ({ sheet, last, area }: Marked): string => {
  const corner = ({ row, column, fixedRow, fixedColumn }: Corner): unknown[] => [row, column, (fixedRow ? 1 : 0) + (fixedColumn ? 2 : 0)];
  const place = area ? [area.whole ?? 0, corner(area.from), ...(area.to ? [corner(area.to)] : [])] : [];
  return MARK + JSON.stringify([sheet ?? 0, last ?? 0, ...place]) + END;
};

type Packed = readonly [row: Coordinate, column: Coordinate, fixed: number];

const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;
const isCoordinate = (value: unknown): boolean =>
  isCount(value) || (typeof value === 'string' && /^-?\d+$/.test(value)) ||
    (Array.isArray(value) && value.length === 2 && value.every(isCount));
const isPacked = (value: unknown): value is Packed => Array.isArray(value) && value.slice(0, 2).every(isCoordinate);

// Undefined if it is not what `pack` makes: it comes from someone else.
function unpack(json: string): Marked | undefined {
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
