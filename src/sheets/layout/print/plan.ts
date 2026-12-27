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
import type { Axis } from '../axis.ts';
import { DOT, EDGES, OUTER_LINE, paperOf, PIXEL, printedRow, SCREEN } from '../sizes.ts';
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
  readonly environment: PrintEnvironment;  // which knows the scale, if it is a printer of Excel's
}

// `paper` as `pages` has it, unless the environment says something else.
export const forPaper = (workbook: Workbook, given: SheetEnvironment): PrintEnvironment => ({ ...given, paper: given.paper ?? paperOf(workbook, given.fonts) });

const MOST_EMPTY = 10_000;                 // pages, to print empty ones among them: one cell at the end of a sheet makes millions

export function layoutOf(workbook: Workbook, index: number, given: PrintEnvironment): PageLayout {
  const { page = {} } = workbook.sheets[index]!, isFitted = page.fitWidth !== undefined || page.fitHeight !== undefined;
  const at = (scale: number, isCut = false) => { // rows and columns are whole dots of the printer in the size they are printed in
    const { paper } = given;
    return planOf(workbook, index, isFitted, paper.printer === undefined ? given : { ...given, paper: { ...paper, printer: scale } }, isCut);
  };
  if (!isFitted) {
    const scale = Math.min(4, Math.max(0.1, page.scale || 1)); // files say 0 for nothing
    return at(scale, true).laidOut(scale);
  }
  const plan = at(1), isExcels = given.paper.printer !== undefined, scale = fittingScale(plan, page, isExcels ? at : undefined);
  return (isExcels ? at(scale, true) : plan).laidOut(scale);
}

// `isCut`: columns that are wider than a page are as wide as that, which is what Excel prints of them. Text in them is aligned and
// broken there, and what has no room goes on beside it.
function planOf(workbook: Workbook, index: number, isFitted: boolean, environment: PrintEnvironment, isCut: boolean) {
  const sheet = workbook.sheets[index]!, { page = {}, grid: { used } } = sheet, paper = pageSize(page, environment.locale), { width, height } = paper;
  const chosen = printAreas(workbook, sheet), { printer } = environment.paper, isExcels = printer !== undefined;
  const headsOf = (last: number): HeadingSizes => {
    if (!page.headings) return { width: 0, height: 0 };
    const { width, height } = headingSizes(workbook, environment.fonts, last), across = isExcels ? geometryOf(workbook, sheet, environment.fonts).digit.points * environment.paper.columns : PIXEL;
    return { width: (width / PIXEL) * across, height: height * environment.paper.rows };
  };
  const widest = isExcels && isCut ? (width - paper.margins.left - paper.margins.right) / printer - headsOf(used?.bottom ?? 0).width : Infinity;
  // When the printer substitutes another paper, Excel breaks pages at the original scale. Even
  // one row can differ by a dot at the two scales, so keep both sets of positions as rows are measured.
  const source = isExcels && !isFitted ? environment.paginateFor?.get(sheet.id) : undefined;
  const titles = printTitles(workbook, sheet, isExcels ? OUTER_LINE / (source?.scale ?? printer) : undefined);
  const original = source ? { ...environment, paper: { ...environment.paper, printer: source.scale } } : environment;
  const limit = source ? (source.width + EDGES) / source.scale - headsOf(used?.bottom ?? 0).width : widest;
  const rows = new PrintedRows(workbook, index, original, limit), { geometry } = rows, emptyPages = printsEmptyPages(workbook, environment);
  const output = source ? rows.alsoOn(environment.paper, widest) : geometry;
  const contents = emptyPages && chosen.length && !chosen.some(isEndless) ? undefined : new SheetContents(workbook, index, geometry, original, rows);
  const ranges = chosen.length ? chosen.flatMap((area) => withEnd(area, contents?.range)) : contents?.range ? [contents.range] : [];
  rows.last = chosen.length ? maxOf(ranges.map(({ bottom }) => bottom), 0) : used?.bottom ?? 0;
  if (titles.rows) rows.measure(...titles.rows);
  // Where a drawing lies that is not held by cells, or how high one is that begins above, depends on rows that are not printed.
  const top = maxOf(ranges.map((range) => range.top), 0);
  if (top > 0 && (sheet.drawings?.some(({ anchor }) => 'x' in anchor) || rows.isHeldAcross(top))) rows.measure(0, top - 1);

  // Headings take a little of the room, in proportion.
  const heads = headsOf(maxOf(ranges.map(({ bottom }) => bottom), 0));
  const shrinks = isFitted && workbook.dialect === 'opendocument';
  const marginsAt = (scale: number): PageSize['margins'] => (shrinks ? withSmallerHeader(paper.margins, page, scale) : paper.margins);
  const innerAt = (scale: number): Room => {
    const { left, right, top, bottom } = marginsAt(scale);
    return { width: Math.max(1, width - left - right), height: Math.max(1, height - top - bottom) };
  };
  const custom = isExcels ? environment.printEdges?.(page) : undefined, edges = isExcels ? EDGES : 0;
  const roomAt = (scale: number): Room => {
    const { width, height } = innerAt(scale);
    return { width: width - heads.width * scale - (custom?.width ?? edges), height: height - heads.height * scale - (custom?.height ?? edges) };
  };
  const breaks = { rows: page.rowBreaks ?? [], columns: page.columnBreaks ?? [] };
  const areas = ranges.map((range): Area => ({ rows: geometry.rows, columns: geometry.columns, range, titles, breaks, reach: (place) => { rows.reach(range.top, place); } }));

  function laidOut(scale: number): PageLayout {
    const { rows: down, columns: across } = geometry, zoom = source?.scale ?? scale;
    const room = source ? { width: source.width - heads.width * zoom, height: source.height - heads.height * zoom } : roomAt(scale);
    const isLong = ({ bottom, right }: CellRange): boolean => (down.end(bottom) / room.height) * (across.end(right) / room.width) * zoom ** 2 > MOST_EMPTY;
    const shown = !emptyPages || ranges.some(isLong) ? contents : undefined;
    function* cells(): Generator<PageCells> {
      for (const area of areas) yield* pagesOfArea(area, room, zoom, isFitted, page.order, shown, emptyPages && !chosen.length ? contents : undefined);
    }
    return { cells: { [Symbol.iterator]: cells }, size: { ...paper, margins: marginsAt(scale) }, scale, geometry: output, heads, room: innerAt(scale), environment };
  }
  if (!isExcels) return { areas, roomAt, laidOut };
  // To fit a sheet, Excel keeps room for repeated rows and columns on every page, also on the one they are from (44 sheets have
  // the scale that follows from this, 4 the other).
  const again = { width: titles.columns ? lengthOf(geometry.columns, titles.columns) : 0, height: titles.rows ? lengthOf(geometry.rows, titles.rows) : 0 };
  const fittedInto = (scale: number): Room => {
    const { width, height } = roomAt(scale);
    // A repeated title already includes the space for the line. On the default printer
    // keep the extra dot below the rows that the scales saved by Excel imply.
    const beside = custom && !titles.columns ? custom.extra : 0, below = custom ? (titles.rows ? 0 : custom.extra) : DOT;
    return { width: width - again.width * scale - beside, height: height - again.height * scale - below };
  };
  return { areas: areas.map((area) => ({ ...area, titles: {} })), roomAt: fittedInto, laidOut };
}

const lengthOf = (axis: Axis, [first, last]: readonly [number, number]): number => axis.end(last) - axis.start(first);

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
  readonly #paper: PrintEnvironment['paper'];
  #output?: { rows: Axis; paper: PrintEnvironment['paper'] };
  readonly #measure: (top: number, bottom: number) => void;
  readonly #held: readonly (readonly [from: number, to: number])[]; // the rows that drawings go across, which make their height
  readonly #next = new Map<number, number>(); // the first row that has not been measured, by where the area begins

  constructor(workbook: Workbook, index: number, environment: PrintEnvironment, widest = Infinity) { // of its columns
    const { paper } = environment, onScreen = { ...environment, paper: SCREEN };
    this.#screen = geometryOf(workbook, workbook.sheets[index]!, environment.fonts);
    this.geometry = onPaper(this.#screen, paper, widest);
    this.#paper = paper;
    this.#measure = (top, bottom) => { measureRows(workbook, index, this.#screen, top, bottom, onScreen); };
    const { grid, drawings = [] } = workbook.sheets[index]!, rowOf = ({ cell }: CellPoint): number => parseCell(cell)?.row ?? 0;
    this.last = grid.used?.bottom ?? 0;
    this.#held = drawings.flatMap(({ anchor }) => ('to' in anchor ? [[rowOf(anchor.from), rowOf(anchor.to)] as const] : []));
  }

  isHeldAcross(row: number): boolean {
    return this.#held.some(([from, to]) => from < row && to >= row);
  }

  alsoOn(paper: PrintEnvironment['paper'], widest: number): SheetGeometry {
    const geometry = onPaper(this.#screen, paper, widest);
    this.#output = { paper, rows: geometry.rows };
    return geometry;
  }

  measure(top: number, bottom: number): void {
    const { rows } = this.geometry;
    this.#measure(top, bottom);
    const screen = this.#screen.rows;
    if (rows === screen) return;
    for (let row = screen.visible(top); row !== undefined && row <= bottom; row = screen.visible(row + 1)) {
      const height = screen.size(row);
      rows.resize(row, printedRow(height, this.#paper.rows, this.#paper.printer));
      if (this.#output) this.#output.rows.resize(row, printedRow(height, this.#output.paper.rows, this.#output.paper.printer));
    }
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
