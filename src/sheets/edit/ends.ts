// Ranges that have lost an end. The canonical form (canonical.ts) knows the row that was the last one though it is gone, and the
// range is shown up to the next one before it. If somebody puts rows in right there, they stand before the one that is gone, and
// would be in the range; for Excel, which has forgotten that row, they are below it. So whoever puts them in says of such a range
// where it ends meanwhile. If its own end comes back, it ends there again.
import { BASE, type Id } from '../../core/edit/sequence.ts';
import { withControlFormulas } from '../control-formulas.ts';
import { referencesIn } from '../formula/references.ts';
import type { Area, Place } from '../refs.ts';
import { canonical, isFixed, isRanges, originOf, rangeArea, shown, shownArea, type Kind, type Structure, type Where } from './canonical.ts';
import { onTheWay, read } from './carried.ts';
import { MARK, pack, REFERENCE, unpack, type Coordinate, type Corner, type Marked } from './marks.ts';

// What a canonical text is instead, so that it is shown as `now`. No row or column that it knows is forgotten.
export function meanwhile(was: string, now: string, kind: Kind, where: Where, structure: Structure): string {
  if (kind === 'control') {
    const known: string[] = [];
    withControlFormulas(was, (formula) => (known.push(formula), formula));
    return withControlFormulas(now, (formula) => {
      const old = known.shift();
      return old === undefined ? canonical(formula, 'formula', where, structure) : meanwhile(old, formula, 'formula', where, structure);
    });
  }
  const { text, way } = read(was), wanted = areasIn(now, kind, structure), origin = originOf(kind, where);
  let next = 0, result = was.slice(0, was.length - text.length) + MARK;
  for (const part of partsOf(text, kind, structure)) {
    const { area, sheet = where.sheet } = typeof part === 'string' ? {} : part;
    const place = area && (origin && !isFixed(area) ? undefined
      : sheet !== undefined && !structure.position(sheet).shown ? undefined
      : shownArea(way && (part as Marked).sheet === undefined ? onTheWay(area, way) : area, sheet, structure));
    const target = place && wanted[next++];
    if (typeof part === 'string') result += part;
    else if (!area || !place || !target) result += pack(part);
    else {
      const { rows, columns } = structure.axes(sheet!);
      const corner = (own: Corner, from: Place, to: Place): Corner => ({
        ...own, ...(from.row !== to.row && rows && { row: orElse(own.row, rows.idAt(to.row)) }),
        ...(from.column !== to.column && columns && { column: orElse(own.column, columns.idAt(to.column)) }),
      });
      result += pack({ ...part, area: {
        ...area, from: corner(area.from, place.from, target.from),
        ...(area.to && place.to && target.to && { to: corner(area.to, place.to, target.to) }),
      } });
    }
  }
  return shown(result, kind, where, structure) === now ? result : canonical(now, kind, where, structure);
}

const MOST = 16;                           // numbers, two for each row: the first that is there counts
const orElse = (own: Coordinate, id: Id): Coordinate =>
  (typeof own === 'string' ? id : [...(typeof own === 'number' ? [BASE, own] : own).slice(0, MOST - id.length), ...id]);

// What is only text in a canonical text, and its references.
function* partsOf(text: string, kind: Kind, structure: Structure): Generator<string | Marked> {
  let from = 0;
  if (text.startsWith(MARK)) {
    text = text.slice(1);
    for (const { 0: { length }, 1: json, 2: error, index } of text.matchAll(REFERENCE)) {
      const marked = unpack(json!), end = index + length;
      yield text.slice(from, index);
      yield marked ?? text.slice(index, end);
      if (marked && error) yield error;
      from = end;
    }
  } else if (isRanges(kind)) {
    for (const { 0: name, index } of text.matchAll(/[^\s,]+/g)) {
      const area = rangeArea(name);
      if (!area) continue;
      yield text.slice(from, index);
      yield { area };
      from = index + name.length;
    }
  } else {
    for (const { at, end, prefix, behind, area } of referencesIn(text)) {
      const sheet = prefix?.sheet === undefined ? undefined : structure.originally(prefix.sheet);
      const last = prefix?.last === undefined ? undefined : structure.originally(prefix.last), isAcross = prefix?.last !== undefined;
      if (prefix && (prefix.book !== undefined || sheet === undefined || (isAcross && last === undefined))) continue;
      yield text.slice(from, at);
      yield { ...(sheet !== undefined && { sheet }), ...(last !== undefined ? { last } : area && { area }) };
      if (last !== undefined || !area) yield text.slice(behind, end);
      from = end;
    }
  }
  yield text.slice(from);
}

// The places that a text shows, but for those of which nothing is known.
function areasIn(text: string, kind: Kind, { sheetNamed }: Structure): readonly Area[] {
  if (isRanges(kind)) return text.split(/[\s,]+/).flatMap((name) => rangeArea(name) ?? []);
  return referencesIn(text).flatMap(({ prefix, area = [] }) => {
    const { book, sheet, last } = prefix ?? {};
    return !prefix || (book === undefined && last === undefined && sheet !== undefined && sheetNamed(sheet) !== undefined) ? area : [];
  });
}
