// Where pages end. Rows and columns are filled into pages one by one until the next has no room, or until someone said that
// a page begins there. Rows that are repeated take their room on every page after their own.
import type { CellRange } from '../../grid.ts';
import type { PageSetup } from '../../model.ts';
import type { Axis } from '../axis.ts';
import type { Titles } from './setup.ts';

export type Stretch = readonly [first: number, last: number];

export interface PageStretch {
  readonly from: number;
  readonly to: number;
  readonly titles?: Stretch;               // repeated before it
}

const SLACK = 0.01;
const SPARE = 1.002;                       // the scales that Excel has saved leave so much of the page

// One direction: rows down the pages, or columns across them.
export function breakAxis(axis: Axis, first: number, last: number, room: number, breaks: readonly number[] = [], titles?: Stretch): PageStretch[] {
  const pages: PageStretch[] = [], forced = new Set(breaks);
  const titleSize = titles ? axis.end(titles[1]) - axis.start(titles[0]) : 0;
  const repeats = titles !== undefined && titleSize > 0 && titleSize < room;
  let from = axis.visible(first, 1);
  while (from !== undefined && from <= last) {
    const titled = repeats && from > titles[1], space = room - (titled ? titleSize : 0), begin = axis.start(from);
    // The last one that still fits: the one at the place where the page would end, or the one before it.
    let to = Math.min(last, axis.at(begin + space + SLACK));
    if (to > from && axis.end(to) - begin > space + SLACK) to = axis.visible(to - 1, -1) ?? from;
    to = Math.max(to, from);
    const next = nextForced(forced, from, to);
    if (next !== undefined) to = next - 1;
    pages.push({ from, to, ...(titled && { titles }) });
    from = axis.visible(to + 1, 1);
  }
  return pages;
}

function nextForced(forced: ReadonlySet<number>, from: number, to: number): number | undefined {
  let found: number | undefined;
  for (const at of forced) if (at > from && at <= to && (found === undefined || at < found)) found = at;
  return found;
}

export interface Area {
  readonly rows: Axis;
  readonly columns: Axis;
  readonly range: CellRange;
  readonly titles: Titles;
  readonly breaks: { readonly rows: readonly number[]; readonly columns: readonly number[] };
}
export interface Room {
  readonly width: number;
  readonly height: number;
}

export interface PageCells {
  readonly rows: PageStretch;
  readonly columns: PageStretch;
}

function stretches({ rows, columns, range, titles, breaks }: Area, room: Room, scale: number, own: boolean) {
  return {
    down: breakAxis(rows, range.top, range.bottom, room.height / scale, own ? breaks.rows : [], titles.rows),
    across: breakAxis(columns, range.left, range.right, room.width / scale, own ? breaks.columns : [], titles.columns),
  };
}

// The largest whole percentage at which everything takes no more pages than asked for. It never enlarges.
export function fittingScale(
  areas: readonly Area[], roomAt: (scale: number) => Room, { fitWidth = 0, fitHeight = 0 }: Pick<PageSetup, 'fitWidth' | 'fitHeight'>,
): number {
  const fits = (percent: number): boolean => areas.every((area) => {
    const { down, across } = stretches(area, roomAt(percent / 100), (percent / 100) * SPARE, false);
    return (!fitWidth || across.length <= fitWidth) && (!fitHeight || down.length <= fitHeight);
  });
  let low = 10, high = 100;
  if (fits(high)) return 1;
  while (low < high - 1) {
    const middle = (low + high) >> 1;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return low / 100;
}

// Which pages have something on them. Whole rows and columns of pages without anything are left out first.
export interface ShownPages {
  hasRows(from: number, to: number): boolean;
  hasColumns(from: number, to: number): boolean;
  hasPage(range: CellRange): boolean;
}

export const rangeOfPage = ({ rows, columns }: PageCells): CellRange => ({ top: rows.from, left: columns.from, bottom: rows.to, right: columns.to });

export function pagesOfArea(area: Area, room: Room, scale: number, fitted: boolean, order: PageSetup['order'], shown?: ShownPages): PageCells[] {
  const all = stretches(area, room, scale, !fitted);
  const down = shown ? all.down.filter(({ from, to }) => shown.hasRows(from, to)) : all.down;
  const across = shown ? all.across.filter(({ from, to }) => shown.hasColumns(from, to)) : all.across;
  const pages = order === 'overThenDown' ? down.flatMap((rows) => across.map((columns) => ({ rows, columns })))
    : across.flatMap((columns) => down.map((rows) => ({ rows, columns })));
  return shown ? pages.filter((page) => shown.hasPage(rangeOfPage(page))) : pages;
}
