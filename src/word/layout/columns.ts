// How wide the columns of a table are.
//
// A table with a fixed layout has them from its cells. Any other Word fits to what is in it whenever it lays it out, and what
// the file has as the grid is only what came of it the last time. How it does that is nowhere written down; the rules here
// were found with the PDFs that Word made of trial documents, and give the same widths as they have to a quarter of a point,
// which is as exact as they are (test/word-columns.corpus.ts).
import type { ContentWidth } from '../../core/text/layout.ts';
import type { TableWidth } from '../model.ts';
import type { TableFormat } from './format.ts';
import { columnCount, gapColumns, gridCells, type TableGrid } from './grid.ts';

// What a cell needs: `min` for its longest word and `max` for its longest paragraph in one line, both with its margins and
// with the space between it and its neighbors.
export interface CellNeeds extends ContentWidth {
  readonly around: number;                 // of it, the margins and the space,
  readonly space: number;                  // and the space alone, which the width that a cell asks for leaves out
  readonly keep?: number;                  // a preferred width to keep while other cells can still shrink
}
export type NeedsOf = (row: number, cell: number) => CellNeeds;

const MOST_PERCENT = 6;                    // Word takes no notice of a table wider than 600 percent
export const spacingOf = ({ rows, props }: TableFormat, row: number): number => rows[row]?.props.cellSpacing ?? props.cellSpacing ?? 0;
export function tableWidth({ props: { width } }: TableFormat, available: number): number | undefined {
  return typeof width === 'object' && width.percent > MOST_PERCENT ? undefined : points(width, available);
}
const points = (width: TableWidth | undefined, whole: number): number | undefined =>
  width === undefined || width === 'auto' ? undefined : typeof width === 'number' ? width || undefined : width.percent * whole || undefined;

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
function sumBetween(values: readonly number[], from: number, to: number): number {
  let total = 0;
  for (let i = from; i < to; i++) total += values[i]!;
  return total;
}
function edgesOf(widths: readonly number[]): readonly number[] {
  const edges = [0];
  for (const width of widths) edges.push(edges.at(-1)! + width);
  return edges;
}

// ---- a fixed layout ----

// They are the same object as long as the grid is.
const fixed = new WeakMap<TableGrid['cells'], { readonly props: TableFormat['props']; readonly available: number; readonly edges: readonly number[] }>();
export function fixedEdges(format: TableFormat, available: number): readonly number[] {
  const { props, table } = format, cells = gridCells(table), known = fixed.get(cells);
  if (known?.props === props && known.available === available) return known.edges;
  const whole = tableWidth(format, available), count = columnCount(table, cells), room = whole ?? available;
  // Cell widths leave out spacing. If a spaced table must shrink, Word leaves the
  // margins and one point for text even in fixed columns. The grid already includes spacing.
  const { asked, space, min } = columnNeeds(format, room, (r, c) => {
    const gap = spacingOf(format, r);
    if (!gap) return NOTHING;
    const { column, span } = cells[r]![c]!, { left, right } = format.rows[r]!.cells[c]!.margins;
    const space = gap * (2 + Number(!column) + Number(column + span === count));
    return { ...NOTHING, space, min: space + left + right + 1 };
  }), grid = Array.from({ length: count }, (_, i) => table.columns[i] ?? 0);
  let widths = grid.map((width, i) => asked[i] ?? (width || room / count));
  if (grid.every((width) => width > 0) && Math.abs(sum(widths) - sum(grid)) < count) widths = grid; // the same but for what was rounded
  const total = sum(widths);
  if (whole && Math.abs(total - whole) > 0.5) {
    if (!space || whole < sum(min)) widths = widths.map((width) => width * whole / total);
    else {
      const basis = resizable(widths, whole > total ? space : min), weight = sum(basis);
      widths = widths.map((width, i) => width + (whole - total) * basis[i]! / weight);
    }
  }
  const edges = edgesOf(widths);
  fixed.set(cells, { props, available, edges });
  return edges;
}

// ---- fitted to the content ----

export function fittedEdges(format: TableFormat, room: number, available: number, needsOf: NeedsOf): readonly number[] {
  const whole = tableWidth(format, available);
  return edgesOf(fitted(columnNeeds(format, whole ?? available, needsOf), whole, room, !!whole && typeof format.props.width === 'number'));
}

// The edges of a table that is wider than there is room for on a narrow screen.
export function narrowedEdges(format: TableFormat, edges: readonly number[], room: number, needsOf: NeedsOf): readonly number[] {
  const wanted = edges.slice(1).map((edge, i) => edge - edges[i]!), { min, around } = columnNeeds(format, room, needsOf);
  return edgesOf(fitted({ wanted, asked: wanted, min: min.map((width, i) => Math.min(width, wanted[i]!)),
    around: around.map((width, i) => Math.min(width, wanted[i]!)) }, room, room));
}

// How wide a table is at least, and if it has all the room it wants.
export function widthOfTable(format: TableFormat, needsOf: NeedsOf): ContentWidth {
  if (format.props.layout === 'fixed') { const width = fixedEdges(format, 0).at(-1)!; return { min: width, max: width }; }
  const { min, wanted } = columnNeeds(format, 0, needsOf), own = tableWidth(format, 0), least = Math.max(sum(min), own ?? 0);
  return { min: least, max: Math.max(least, own ?? sum(wanted)) };
}

interface ColumnNeeds {
  readonly min: readonly number[];
  readonly wanted: readonly number[];      // never less than `min`
  readonly around: readonly number[];      // of both
  readonly asked: readonly (number | undefined)[]; // what cells say themselves
  readonly space?: readonly number[];
  readonly kept?: readonly number[];
}

function columnNeeds(format: TableFormat, whole: number, needsOf: NeedsOf): ColumnNeeds {
  const { table, rows } = format, cells = gridCells(table), count = columnCount(table, cells), none = Array.from({ length: count }, () => 0);
  const min = none.slice(), max = none.slice(), around = none.slice(), asked: (number | undefined)[] = none.map(() => undefined);
  let space: number[] | undefined, kept: number[] | undefined;
  const wide: { readonly from: number; readonly to: number; readonly own: number | undefined; readonly needs: CellNeeds }[] = [];
  // With this compatibility option a later span (or gap) ending inside an earlier fitted cell does
  // not set its width. Its text still needs room (0330-doc.doc, and measured in Word 2021).
  const inside = format.autofitToFirstFixedWidthCell ? new Uint8Array(count) : undefined;
  const add = (column: number, span: number, width: TableWidth | undefined, needs: CellNeeds): void => {
    if (inside && span > 1 && needs !== NOTHING && (width === 'auto' || width === undefined)) inside.fill(1, column + 1, column + span);
    const crosses = inside && (span > 1 || needs === NOTHING) && (inside[column] || inside[column + span]);
    const own = crosses ? undefined : points(width, whole) ?? needs.keep, all = own === undefined ? undefined : own + needs.space;
    if (span > 1) {
      if (all !== undefined || needs.min || needs.max) wide.push({ from: column, to: Math.min(count, column + span), own: all, needs });
      return;
    }
    if (needs.space) {
      space ??= none.slice();
      space[column] = Math.max(space[column]!, needs.space);
    }
    if (all !== undefined) asked[column] = Math.max(asked[column] ?? 0, all);
    if (needs.keep && all) {
      kept ??= none.slice();
      kept[column] = Math.max(kept[column]!, all);
    }
    min[column] = Math.max(min[column]!, needs.min);
    max[column] = Math.max(max[column]!, needs.max);
    around[column] = Math.max(around[column]!, needs.around);
  };
  // Columns that no row has a cell in take no room, whatever the rows say is left out there (asked of Word 2021 with a table of one row).
  let from = count, to = 0;
  for (const row of cells) {
    const last = row.at(-1);
    from = Math.min(from, row[0]?.column ?? 0);
    to = Math.max(to, last ? last.column + last.span : count);
    if (!from && to === count) break;
  }
  for (const [r, row] of cells.entries()) {
    const { columnsBefore: before, columnsAfter: after, widthBefore, widthAfter } = rows[r]!.props;
    const columnsBefore = gapColumns(before), columnsAfter = gapColumns(after);
    if (columnsBefore && from === 0) add(0, columnsBefore, widthBefore, NOTHING);
    for (const [c, { column, span, rows: covered }] of row.entries()) add(column, span, rows[r]!.cells[c]!.props.width, covered ? needsOf(r, c) : NOTHING);
    if (columnsAfter && to === count) add(count - columnsAfter, columnsAfter, widthAfter, NOTHING);
  }
  const wanted = min.map((least, i) => Math.max(asked[i] ?? max[i]!, least));
  // Then cells across several columns, from row to row.
  for (const { from, to, own, needs } of wide) {
    const set = (into: number[], widths: readonly number[]): void => {
      for (let i = from; i < to; i++) into[i] = widths[i - from]!;
    };
    if (needs.min && sumBetween(min, from, to) < needs.min) {
      const least = min.slice(from, to), wants = wanted.slice(from, to), weights = least.map((width, i) => width + wants[i]!);
      set(min, sum(wants) >= needs.min ? raised(needs.min, weights, least, wants) : shared(needs.min, weights, least));
      for (let i = from; i < to; i++) wanted[i] = Math.max(wanted[i]!, min[i]!);
    }
    const total = sumBetween(wanted, from, to);
    if (own === undefined) {
      if (total < needs.max) {
        const widths = wanted.slice(from, to);
        set(wanted, shared(needs.max, widths, widths));
      }
      continue;
    }
    // Columns that nobody has asked a width for share what the others leave, else the last one gets what is missing. Those
    // that have no cell of their own are as wide as they were the last time.
    const open: number[] = [];
    for (let i = from; i < to; i++) if (asked[i] === undefined) open.push(i);
    const rest = own - total + sum(open.map((column) => wanted[column]!));
    if (open.length) {
      const has = open.map((column) => wanted[column]!), weights = sum(has) ? has : open.map((column) => table.columns[column] ?? 0);
      const widths = shared(rest, weights, open.map((column) => min[column]!));
      open.forEach((column, i) => { asked[column] = wanted[column] = widths[i]!; });
    } else if (rest > 0) asked[to - 1] = wanted[to - 1]! += rest;
    if (needs.keep) {
      kept ??= none.slice();
      const least = kept.slice(from, to).map((width, i) => Math.max(width, min[from + i]!)), most = wanted.slice(from, to);
      if (sum(least) < own) set(kept, shared(own, most, least, most));
    }
  }
  return { min, wanted, around, asked, ...(space && { space }), ...(kept && { kept }) };
}
const NOTHING: CellNeeds = { min: 0, max: 0, around: 0, space: 0 };

// Leave a column's fixed part out of its share of the extra room.
function resizable(widths: readonly number[], fixed: readonly number[]): readonly number[] {
  const basis = widths.map((width, i) => Math.max(0, width - fixed[i]!));
  return sum(basis) ? basis : widths;
}

// Brings columns to the width of the table, or if it has none to that of the page as far as they need it.
function fitted({ min, wanted, asked, around, space, kept }: ColumnNeeds, whole: number | undefined, room: number, absolute = false): readonly number[] {
  const total = sum(wanted), least = sum(min);
  // With nothing in any of its cells a table does not stand out of its room, and all columns have the same (n780563.docx).
  if (!total) return wanted.map(() => Math.min(whole ?? 0, room) / wanted.length);
  const limit = whole ?? Math.min(total, room);
  if (limit === total) return wanted;
  if (limit > total) {
    // Columns that asked for a width keep it as long as there are others to grow.
    const basis = space ? resizable(wanted, space) : wanted;
    const free = basis.map((width, i) => (asked[i] === undefined ? width : 0)), weight = sum(free), growing = weight ? free : basis;
    const divisor = weight || sum(basis);
    return wanted.map((width, i) => width + ((limit - total) * growing[i]!) / divisor);
  }
  if (limit >= least) {
    // As they do if there is room for them beside the longest words of the others.
    const own = min.map((width, i) => (asked[i] === undefined ? width : wanted[i]!));
    let floor = sum(own) <= limit ? own : min;
    if (floor === min && kept) {
      // Fixed-width noWrap cells give way only when the others have reached their minimum.
      floor = min.map((width, i) => Math.max(width, kept[i]!));
      const extra = sum(floor) - least;
      if (extra > limit - least) return min.map((width, i) => width + (floor[i]! - width) * (limit - least) / extra);
    }
    const low = sum(floor);
    return wanted.map((width, i) => floor[i]! + ((width - floor[i]!) * (limit - low)) / (total - low || 1));
  }
  // An absolute width lets the longest words take the table even past the page edge (TW11, TW14).
  // With a percentage or an automatic width they are broken there, all by the same part (TW12, TW13).
  const most = Math.max(limit, room), margins = sum(around);
  if (absolute || least <= most || least === margins) return min;
  return min.map((width, i) => around[i]! + ((width - around[i]!) * Math.max(0, most - margins)) / (least - margins));
}

// How Word makes columns wider that have room to spare, for a long word across them: each in turn takes its part of what is
// still missing then, and what remains is the same for all.
function raised(whole: number, weights: readonly number[], least: readonly number[], most: readonly number[]): readonly number[] {
  const total = sum(weights);
  let missing = whole - sum(least);
  const first = least.map((width, i) => {
    const more = Math.min((missing * weights[i]!) / total, most[i]! - width);
    missing -= more;
    return width + more;
  });
  const open = first.map((width, i) => most[i]! - width), more = shared(missing, open.map((width) => (width > 0 ? 1 : 0)), open.map(() => 0), open);
  return first.map((width, i) => width + more[i]!);
}

// Parts of a width in proportion to `weights`, but none less than its `least` or more than its `most`.
function shared(whole: number, weights: readonly number[], least: readonly number[], most?: readonly number[]): readonly number[] {
  const all = sum(weights) ? weights : weights.map(() => 1), result: number[] = [];
  const open = new Set(all.keys());
  let rest = whole, weight = sum(all);
  for (let changed = true; changed;) {
    changed = false;
    for (const i of open) {
      const share = weight ? (rest * all[i]!) / weight : 0, kept = Math.min(Math.max(share, least[i]!), most?.[i] ?? Infinity);
      if (kept === share) { result[i] = share; continue; }
      result[i] = kept; rest -= kept; weight -= all[i]!;
      open.delete(i);
      changed = true;
    }
  }
  return result;
}
