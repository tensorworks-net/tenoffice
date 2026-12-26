// Which rows and columns of a sheet are on which page, before anything is painted: the paper, the scale, the repeated lines, the
// breaks. The pages come as they are asked for, and rows are only measured as far down as that needs.
import { maxOf } from '../../../core/lists.ts';
import type { CellRange } from '../../grid.ts';
import type { CellPoint, PageSetup, Workbook } from '../../model.ts';
import { parseCell } from '../../refs.ts';
import type { SheetEnvironment } from '../environment.ts';
import { geometryOf, onPaper, type SheetGeometry } from '../geometry.ts';
import { type HeadingSizes, headingSizes } from '../headings.ts';
import { measureRows } from '../heights.ts';
import { paperOf, SCREEN } from '../sizes.ts';
import { type Area, fittingScale, type PageCells, pagesOfArea, type Room } from './breaks.ts';
import { printsEmptyPages, SheetContents } from './contents.ts';
import { isEndless, type PageSize, pageSize, printAreas, printTitles, withEnd } from './setup.ts';

export type PrintEnvironment = SheetEnvironment & Required<Pick<SheetEnvironment, 'paper'>>;

export interface PageLayout {
  readonly cells: Iterable<PageCells>;
  readonly size: PageSize;
  readonly scale: number;
  readonly geometry: SheetGeometry;        // on paper
  readonly heads: HeadingSizes;            // if they are printed
  readonly room: Room;                     // inside of the margins
}

// `paper` as `pages` has it, unless the environment says something else.
export const forPaper = (workbook: Workbook, given: SheetEnvironment): PrintEnvironment => ({ ...given, paper: given.paper ?? paperOf(workbook, given.fonts) });

const MOST_EMPTY = 10_000;                 // pages, to print empty ones among them: one cell at the end of a sheet makes millions

export function layoutOf(workbook: Workbook, index: number, environment: PrintEnvironment): PageLayout {
  const sheet = workbook.sheets[index]!, { page = {}, grid: { used } } = sheet, paper = pageSize(page, environment.locale), { width, height } = paper;
  const chosen = printAreas(workbook, sheet), titles = printTitles(workbook, sheet), rows = new PrintedRows(workbook, index, environment), { geometry } = rows;
  const emptyPages = printsEmptyPages(workbook, environment);
  const contents = emptyPages && chosen.length && !chosen.some(isEndless) ? undefined : new SheetContents(workbook, index, geometry, environment, rows);
  const ranges = chosen.length ? chosen.flatMap((area) => withEnd(area, contents?.range)) : contents?.range ? [contents.range] : [];
  rows.last = chosen.length ? maxOf(ranges.map(({ bottom }) => bottom), 0) : used?.bottom ?? 0;
  if (titles.rows) rows.measure(...titles.rows);
  // Where a drawing lies that is not held by cells, or how high one is that begins above, depends on rows that are not printed.
  const top = maxOf(ranges.map((range) => range.top), 0);
  if (top > 0 && (sheet.drawings?.some(({ anchor }) => 'x' in anchor) || rows.isHeldAcross(top))) rows.measure(0, top - 1);

  // Headings take a little of the room, in proportion.
  const { width: beside, height: above } = headingSizes(workbook, environment.fonts, maxOf(ranges.map(({ bottom }) => bottom), 0));
  const heads = page.headings ? { width: beside, height: above * environment.paper.rows } : { width: 0, height: 0 };
  const isFitted = page.fitWidth !== undefined || page.fitHeight !== undefined, shrinks = isFitted && workbook.dialect === 'opendocument';
  const marginsAt = (scale: number): PageSize['margins'] => (shrinks ? withSmallerHeader(paper.margins, page, scale) : paper.margins);
  const innerAt = (scale: number): Room => {
    const { left, right, top, bottom } = marginsAt(scale);
    return { width: Math.max(1, width - left - right), height: Math.max(1, height - top - bottom) };
  };
  const roomAt = (scale: number): Room => ({ width: innerAt(scale).width - heads.width * scale, height: innerAt(scale).height - heads.height * scale });
  const breaks = { rows: page.rowBreaks ?? [], columns: page.columnBreaks ?? [] };
  const areas = ranges.map((range): Area => ({ rows: geometry.rows, columns: geometry.columns, range, titles, breaks, reach: (place) => { rows.reach(range.top, place); } }));
  const scale = isFitted ? fittingScale(areas, roomAt, page) : Math.min(4, Math.max(0.1, page.scale || 1)); // files say 0 for nothing

  const { rows: down, columns: across } = geometry, room = roomAt(scale);
  const isLong = ({ bottom, right }: CellRange): boolean => (down.end(bottom) / room.height) * (across.end(right) / room.width) * scale ** 2 > MOST_EMPTY;
  const shown = !emptyPages || ranges.some(isLong) ? contents : undefined;

  function* cells(): Generator<PageCells> {
    for (const area of areas) yield* pagesOfArea(area, room, scale, isFitted, page.order, shown);
  }
  return { cells: { [Symbol.iterator]: cells }, size: { ...paper, margins: marginsAt(scale) }, scale, geometry, heads, room: innerAt(scale) };
}

// In an OpenDocument the header and the footer have areas of their own, which are fitted together with the cells.
function withSmallerHeader(margins: PageSize['margins'], { headerFooter = {} }: PageSetup, scale: number): PageSize['margins'] {
  const { top, bottom, header, footer } = margins;
  const has = (kind: 'Header' | 'Footer'): boolean => (['odd', 'even', 'first'] as const).some((pages) => headerFooter[`${pages}${kind}`]);
  return {
    ...margins, ...(has('Header') && top > header && { top: header + (top - header) * scale }),
    ...(has('Footer') && bottom > footer && { bottom: footer + (bottom - footer) * scale }),
  };
}

const AT_ONCE = 64;

// The rows as they are on paper. They are measured as on the screen, where what was measured before is known.
export class PrintedRows {
  readonly geometry: SheetGeometry;
  last = 0;                                // that is printed
  readonly #screen: SheetGeometry;
  readonly #measure: (top: number, bottom: number) => void;
  readonly #held: readonly (readonly [from: number, to: number])[]; // the rows that drawings go across, which make their height
  readonly #next = new Map<number, number>(); // the first row that has not been measured, by where the area begins

  constructor(workbook: Workbook, index: number, environment: PrintEnvironment) {
    const { paper } = environment, onScreen = { ...environment, paper: SCREEN };
    this.#screen = geometryOf(workbook, workbook.sheets[index]!, environment.fonts);
    this.geometry = onPaper(this.#screen, paper);
    this.#measure = (top, bottom) => { measureRows(workbook, index, this.#screen, top, bottom, onScreen); };
    const { grid, drawings = [] } = workbook.sheets[index]!, rowOf = ({ cell }: CellPoint): number => parseCell(cell)?.row ?? 0;
    this.last = grid.used?.bottom ?? 0;
    this.#held = drawings.flatMap(({ anchor }) => ('to' in anchor ? [[rowOf(anchor.from), rowOf(anchor.to)] as const] : []));
  }

  isHeldAcross(row: number): boolean {
    return this.#held.some(([from, to]) => from < row && to >= row);
  }

  measure(top: number, bottom: number): void {
    const { paper, rows } = this.geometry;
    this.#measure(top, bottom);
    if (rows !== this.#screen.rows) for (let row = top; row <= bottom; row++) rows.resize(row, this.#screen.rows.size(row) * paper!.rows);
  }

  // Measures from one row on until a place on the paper is reached, and the drawings that begin above it end.
  reach(from: number, place: number): void {
    const { rows } = this.geometry;
    let next = this.#next.get(from) ?? from;
    while (next <= this.last && (rows.start(next) <= place || this.isHeldAcross(next))) {
      const to = Math.min(this.last, Math.max(next + AT_ONCE - 1, rows.at(place)));
      this.measure(next, to);
      next = to + 1;
    }
    this.#next.set(from, next);
  }
}
