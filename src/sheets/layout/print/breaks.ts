// Where pages end. Rows and columns are filled into pages one by one until the next has no room, or until someone said that
// a page begins there. Rows that are repeated take their room on every page after their own.
import type { CellRange } from '../../grid.ts';
import type { PageSetup } from '../../model.ts';
import type { Axis } from '../axis.ts';
import { filtered, kept } from './later.ts';
import type { Titles } from './setup.ts';

export type Stretch = readonly [first: number, last: number];

export interface PageStretch {
  readonly from: number;
  readonly to: number;
  readonly titles?: Stretch;               // repeated before it
}

const SLACK = 0.01;
const SPARE = 1.002;                       // the scales that Excel has saved leave so much of the page

// One direction: rows down the pages, or columns across them. `reach` makes sure that the lines up to a place have been measured.
export function* breakAxis(
  axis: Axis, first: number, last: number, room: number, breaks: readonly number[] = [], titles?: Stretch, reach?: (place: number) => void, afterTitles = 0,
  nextShown?: (from: number) => number,
): Generator<PageStretch> {
  const forced = new Set(breaks);
  const titleSize = titles ? axis.end(titles[1]) - axis.start(titles[0]) + afterTitles : 0;
  const repeats = titles !== undefined && titleSize > 0 && titleSize < room;
  let from = axis.visible(first, 1), wanted = -1;
  while (from !== undefined && from <= last) {
    if (nextShown && wanted < from) {
      wanted = nextShown(from);
      if (wanted < 0 || wanted > last) return;
    }
    const titled = repeats && from > titles[1], space = room - (titled ? titleSize : 0), begin = axis.start(from);
    reach?.(begin + space + SLACK);
    // The last one that still fits: the one at the place where the page would end, or the one before it.
    let to = Math.min(last, axis.at(begin + space + SLACK));
    if (to > from && axis.end(to) - begin > space + SLACK) to = axis.visible(to - 1, -1) ?? from;
    to = Math.max(to, from);
    const next = nextForced(forced, from, to);
    if (next !== undefined) to = next - 1;
    if (wanted <= to) yield { from, to, ...(titled && { titles }) };
    else if (!repeats && !forced.size && axis.uniform) {
      // Skip whole empty pages. The next measurement can change the heights,
      // in which case the intervening breaks have to be found the usual way.
      const count = to + 1 - from, jump = from + Math.floor((wanted - from) / count) * count;
      if (jump > to + 1) {
        reach?.(axis.start(jump));
        if (axis.uniform) {
          from = jump;
          continue;
        }
      }
    }
    from = axis.visible(to + 1, 1);
  }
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
  readonly reach?: (place: number) => void; // measures its rows as far as that
}
export interface Room {
  readonly width: number;
  readonly height: number;
}

export interface PageCells {
  readonly rows: PageStretch;
  readonly columns: PageStretch;
}

type Broken = (area: Area, room: Room, scale: number, own: boolean, shown?: ShownPages) => Iterable<PageStretch>;
const down: Broken = ({ rows, range, titles, breaks, reach }, { height }, scale, own, shown) =>
  breakAxis(rows, range.top, range.bottom, height / scale, own ? breaks.rows : [], titles.rows, reach, titles.afterRows,
    shown && ((from) => shown.nextRow(from)));
const across: Broken = ({ columns, range, titles, breaks }, { width }, scale, own) =>
  breakAxis(columns, range.left, range.right, width / scale, own ? breaks.columns : [], titles.columns);

// Whether everything has room on so many pages. `whole`: one that is longer than a page has none.
const haveRoom = (count: number, pages: Iterable<PageStretch>, axis: Axis, room: number, whole: boolean): boolean => {
  for (const { from, to } of pages) if (--count < 0 || (whole && from === to && axis.size(from) > room + SLACK)) return false;
  return true;
};

// What is to be printed, and the room for it on a page.
export interface Printed {
  readonly areas: readonly Area[];
  roomAt(scale: number): Room;
}

// The largest whole percentage at which everything takes no more pages than asked for. It never enlarges. `printedAt` is for
// rows and columns that are a little longer or shorter in one size than in another, which is so in Excel: there the longest has to
// have room too.
export function fittingScale(printed: Printed, { fitWidth = 0, fitHeight = 0 }: Pick<PageSetup, 'fitWidth' | 'fitHeight'>, printedAt?: (scale: number) => Printed): number {
  const fits = (percent: number, { areas, roomAt } = printed): boolean => areas.every((area) => {
    const room = roomAt(percent / 100), whole = printedAt !== undefined, scale = (percent / 100) * (whole ? 1 : SPARE);
    return (!fitWidth || haveRoom(fitWidth, across(area, room, scale, false), area.columns, room.width / scale, whole))
      && (!fitHeight || haveRoom(fitHeight, down(area, room, scale, false), area.rows, room.height / scale, whole));
  });
  let low = 10, high = 100;
  if (fits(high)) low = high;
  while (low < high - 1) {
    const middle = (low + high) >> 1;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  if (!printedAt) return low / 100;
  let percent = Math.min(100, low + 1);
  while (percent > 10 && !fits(percent, printedAt(percent / 100))) percent--;
  return percent / 100;
}

// Which pages have something on them. Whole rows and columns of pages without anything are left out first.
export interface ShownPages {
  nextRow(from: number): number;           // -1 when no later row has anything on it
  hasColumns(from: number, to: number): boolean;
  hasPage(range: CellRange): boolean;
}
// How far down there is something in some columns, and how far across in some rows. Excel prints no empty pages after the last that
// has something on it, but all before.
export interface Ends {
  bottomOf(columns: PageStretch): number;
  rightOf(rows: PageStretch): number;
}

export const rangeOfPage = ({ rows, columns }: PageCells): CellRange => ({ top: rows.from, left: columns.from, bottom: rows.to, right: columns.to });

export function* pagesOfArea(area: Area, room: Room, scale: number, fitted: boolean, order: PageSetup['order'], shown?: ShownPages, ends?: Ends): Generator<PageCells> {
  const rows = kept(down(area, room, scale, !fitted, shown));
  const columns = kept(filtered(across(area, room, scale, !fitted), ({ from, to }) => shown?.hasColumns(from, to) ?? true));
  const isShown = (page: PageCells): boolean => shown?.hasPage(rangeOfPage(page)) ?? true;
  if (order === 'overThenDown') {
    for (const down of rows) {
      const end = down.to === area.range.bottom ? ends?.rightOf(down) ?? Infinity : Infinity;
      for (const across of columns) if (across.from <= end && isShown({ rows: down, columns: across })) yield { rows: down, columns: across };
    }
  } else {
    for (const across of columns) {
      const end = across.to === area.range.right ? ends?.bottomOf(across) ?? Infinity : Infinity;
      for (const down of rows) if (down.from <= end && isShown({ rows: down, columns: across })) yield { rows: down, columns: across };
    }
  }
}
