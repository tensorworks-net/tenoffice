// A workbook on paper: `pages` gives one after the other, for PDF, the preview and the printer.
import { entryOf } from '../../../core/entries.ts';
import { type Item, type Page, type Rect, rectPath, type Scene } from '../../../core/paint/scene.ts';
import { printedChart } from '../../chart-print.ts';
import type { CellRange } from '../../grid.ts';
import type { PageSetup, Sheet, Workbook } from '../../model.ts';
import { blackened, paintCells } from '../cells.ts';
import { chartPage, isChartSheet } from '../chart-sheet.ts';
import { drawingsIn, drawingsRect, paintDrawings } from '../drawings.ts';
import type { SheetEnvironment } from '../environment.ts';
import { linksIn } from '../extras.ts';
import { rangeRect, type SheetGeometry } from '../geometry.ts';
import { type HeadingSizes, INK, paintHeadings } from '../headings.ts';
import { looksOf } from '../look.ts';
import { DOT, OUTER_LINE, PRINTED_AT, PRINTED_IN_MIDDLE } from '../sizes.ts';
import { paintNotes } from '../notes.ts';
import { ASIDE, tableTag, tagsOf } from './tags.ts';
import type { PageCells, PageStretch } from './breaks.ts';
import { commentPages } from './comments.ts';
import type { Live, PagePart } from './live.ts';
import { type HeaderFacts, type HeaderParts, layoutHeader, parseHeader } from './header-footer.ts';
import { isEmpty, kept, lengthOf } from './later.ts';
import { forPaper, layoutOf, type PrintEnvironment } from './plan.ts';
import { type PageSize, pageSize, printTitles } from './setup.ts';

// A page before it is painted. Its number is known only when those of the sheets before it are counted.
interface Plan {
  readonly sheet: Sheet;
  readonly size: PageSize;
  readonly paint: (parts?: PagePart[]) => Scene; // inside of the margins and the header. Says which cells are where
  readonly scale: number;
  readonly first: boolean;                 // of the sheet
}

const isPrinted = ({ state = 'visible' }: Sheet): boolean => state === 'visible';

// If all sheets say that they are not to be printed, that is no choice among them, and all are.
function printedByItself({ sheets }: Workbook): readonly number[] {
  const all = sheets.map((_, i) => i), chosen = all.filter((i) => !sheets[i]!.page?.skip);
  return chosen.length ? chosen : all;
}

// All sheets, or those with these numbers. What is asked for by number is printed even if its page says not to.
export function* pages(workbook: Workbook, given: SheetEnvironment & { readonly live?: Live }, sheets: readonly number[] = printedByItself(workbook)): Generator<Page> {
  const environment = forPaper(workbook, given), { live } = given;
  const printed = sheets.filter((i) => workbook.sheets[i] && isPrinted(workbook.sheets[i])), plans = new Map<number, Iterable<Plan>>();
  const plansOf = (index: number): Iterable<Plan> => {
    let known = plans.get(index);
    if (!known) plans.set(index, (known = planSheet(workbook, index, environment)));
    return known;
  };
  const count = (): number | string => environment.pageCount ?? printed.reduce((sum, index) => sum + lengthOf(plansOf(index)), 0);
  let number = 0;
  // There is always a page: nothing can be made of none.
  if (!printed.some((index) => !isEmpty(plansOf(index)))) return yield onlyPage(workbook, printed[0], environment);
  for (const index of printed) {
    const { page: { firstPage } = {} } = workbook.sheets[index]!;
    if (firstPage !== undefined) number = firstPage - 1;
    for (const plan of plansOf(index)) {
      const parts: PagePart[] = [], page = finish(plan, ++number, count, workbook, environment, parts);
      yield live?.(workbook, index, parts, page, environment) ?? page;
    }
  }
}

// If no page of any sheet has something on it: the first one of the first sheet, with the fills that alone make no page worth printing.
function onlyPage(workbook: Workbook, index: number | undefined, environment: PrintEnvironment): Page {
  const sheet = workbook.sheets[index ?? 0], { width, height } = pageSize(sheet?.page, environment.locale);
  if (!sheet) return { width, height, scene: [] };
  const [filled] = index === undefined ? [] : planSheet(workbook, index, { ...environment, emptyPages: true });
  const { size, scale } = filled ?? layoutOf(workbook, index ?? 0, environment);
  return finish(filled ?? { sheet, size, scale, first: true, paint: () => [] }, 1, () => 1, workbook, environment);
}

const UNALIGNED = 54;                      // what headers keep free of a page if they do not go by its margins
function finish(plan: Plan, number: number, count: () => number | string, workbook: Workbook, environment: SheetEnvironment, parts?: PagePart[]): Page {
  const { sheet, size: { width, height, margins }, scale } = plan, { headerFooter = {} } = sheet.page ?? {}, scene: Item[] = [];
  const { differentFirst, differentOddEven, alignWithMargins = true, scaleWithDocument = true, pictures } = headerFooter;
  const kind = differentFirst && plan.first ? 'first' : differentOddEven && number % 2 === 0 ? 'even' : 'odd';
  const looks = looksOf(workbook, environment.fonts), size = scaleWithDocument ? scale : 1;
  const left = alignWithMargins ? margins.left : UNALIGNED, right = alignWithMargins ? margins.right : UNALIGNED;
  for (const [where, text] of [['Header', headerFooter[`${kind}Header`]], ['Footer', headerFooter[`${kind}Footer`]]] as const) {
    if (!text) continue;
    const places = `${where[0]}${kind === 'odd' ? '' : kind.toUpperCase()}`, own = (part: string) => entryOf(pictures, `${part}${places}`);
    const [l, c, r] = [own('L'), own('C'), own('R')];
    const facts: HeaderFacts = {
      page: number, pages: count, sheet: sheet.name, file: environment.fileName ?? '', now: environment.now ?? new Date(),
      ...(environment.locale && { locale: environment.locale }), pictures: { ...(l && { left: l }), ...(c && { center: c }), ...(r && { right: r }) },
    };
    const block = layoutHeader(partsOf(text), Math.max(1, width - left - right) / size, facts, looks, environment.fonts,
      environment.paper?.printer === undefined ? {} : { dot: DOT / size, atBottom: where === 'Footer' });
    const y = where === 'Header' ? margins.header : height - margins.footer - block.height * size;
    if (block.scene.length) scene.push({ type: 'group', items: block.scene, transform: [size, 0, 0, size, left, y], tag: ASIDE });
  }
  scene.push(...plan.paint(parts));
  return { width, height, scene };
}

const known = new Map<string, HeaderParts>();
const partsOf = (text: string): HeaderParts => {
  let parts = known.get(text);
  if (!parts) {
    if (known.size > 1000) known.clear();
    known.set(text, (parts = parseHeader(text)));
  }
  return parts;
};

// ---- one sheet ----

function planSheet(workbook: Workbook, index: number, given: PrintEnvironment): Iterable<Plan> {
  const sheet = workbook.sheets[index]!;
  if (isChartSheet(sheet)) return [planChart(workbook, index, given)];
  const { cells, size, scale, geometry, heads, room, environment } = layoutOf(workbook, index, given);
  return kept(function* () {
    let first = true;
    for (const page of cells) {
      yield { sheet, size, scale, first, paint: (parts) => paintPage(workbook, index, page, size, scale, geometry, environment, heads, parts) };
      first = false;
    }
    if (sheet.page?.comments !== 'atEnd' || !sheet.comments?.length) return;
    const transform = [scale, 0, 0, scale, size.margins.left, size.margins.top] as const;
    for (const items of commentPages(workbook, sheet, room, scale, environment)) {
      yield { sheet, size, scale, first, paint: () => [{ type: 'group', items, transform }] };
      first = false;
    }
  }());
}

const paintedPrint = (page: PageSetup) => ({
  pixel: 0, marks: false, gridLines: page.gridLines === true, ...(page.errors && { errors: page.errors }),
  ...((page.blackAndWhite || page.draft) && { plain: page.blackAndWhite === true }),
});

// The cells of a page with the titles above and beside them. Each of the up to four parts is cut to its own rows and columns.
function paintPage(
  workbook: Workbook, index: number, cells: PageCells, size: PageSize, scale: number, geometry: SheetGeometry, environment: SheetEnvironment,
  heads: HeadingSizes, places?: PagePart[],
): Scene {
  const sheet = workbook.sheets[index]!, { page = {} } = sheet, { margins } = size, { rtl } = geometry;
  const isExcels = environment.paper?.printer !== undefined, line = isExcels ? OUTER_LINE / scale : undefined;
  const titles = printTitles(workbook, sheet, line);
  const parts = ({ from, to, titles }: PageStretch): (readonly [number, number])[] => [...(titles ? [titles] : []), [from, to] as const];
  const rows = parts(cells.rows), columns = parts(cells.columns), options = paintedPrint(page);
  const rects = rows.map(([top, bottom]) => columns.map(([left, right]) => rangeRect(geometry, { top, left, bottom, right })));
  const widths = rects[0]!.map(({ width }) => width), heights = rects.map(([first]) => first!.height);
  if (cells.rows.titles && titles.afterRows) heights[0]! += titles.afterRows;
  const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
  const begins = !isExcels ? { x: 0, y: 0 }
    : { x: page.centerHorizontally ? PRINTED_IN_MIDDLE : PRINTED_AT.x, y: page.centerVertically ? PRINTED_IN_MIDDLE : PRINTED_AT.y };
  const width = sum(widths) + heads.width, height = sum(heights) + heads.height;
  const spare = Math.max(0, size.width - margins.left - margins.right - width * scale), x = margins.left + begins.x + (page.centerHorizontally ? spare / 2 : rtl ? spare : 0);
  const y = margins.top + begins.y + (page.centerVertically ? Math.max(0, size.height - margins.top - margins.bottom - height * scale) / 2 : 0);
  const items: Item[] = [];
  let down = heads.height;
  rows.forEach(([top, bottom], r) => {
    let across = rtl ? width - heads.width : heads.width;
    columns.forEach(([left, right], c) => {
      const range = { top, left, bottom, right }, rect = rects[r]![c]!, at = rtl ? across - rect.width : across;
      const box = line ? { ...rect, width: rect.width + line, height: rect.height + line } : rect;
      const drawings = drawingsIn(sheet, geometry, box, isExcels ? workbook.theme : undefined).filter(({ item }) => item.printed !== false);
      const isRepeated = (cells.rows.titles && r === 0) || (cells.columns.titles && c === 0);
      if (!isRepeated) places?.push({ range, geometry, transform: [scale, 0, 0, scale, x + (at - rect.x) * scale, y + (down - rect.y) * scale] });
      const tags = isRepeated ? undefined : tagsOf(sheet, range, titles); // titles were read on the page where they belong
      const painted = paintCells(workbook, index, range, environment, { ...options, within: rect, ...(tags && { tags }) }, geometry);
      const scene: Item[] = [
        ...(painted.length ? [{ type: 'group', items: painted, tag: tags ? tableTag(sheet) : ASIDE } as const] : []),
        ...(drawings.length && !page.draft ? onGrid(printed(paintDrawings(workbook, index, drawings, geometry, environment), page), box, isExcels ? scale : undefined) : []),
        ...(page.comments === 'asDisplayed' ? printed(paintNotes(workbook, sheet, rect, geometry, environment), page) : []),
        ...linkItems(sheet, range, geometry),
      ];
      if (scene.length) items.push({ type: 'group', items: scene, clip: rectPath(grown(rect)), transform: [1, 0, 0, 1, at - rect.x, down - rect.y] });
      if (heads.width) {
        const headings = paintHeadings(workbook, range, geometry, environment, { rows: c === 0, columns: r === 0, x: at, y: down, sizes: heads, line });
        items.push({ type: 'group', items: headings, tag: ASIDE });
      }
      across += rtl ? -rect.width : rect.width;
    });
    down += heights[r]!;
  });
  if (line && page.gridLines && items.length) {
    const around = rectPath({ x: rtl ? 0 : heads.width, y: heads.height, width: sum(widths), height: sum(heights) });
    items.push({ type: 'group', items: [{ type: 'path', path: around, stroke: { paint: INK, width: line } }], tag: ASIDE });
  }
  return items.length ? [{ type: 'group', items, transform: [scale, 0, 0, scale, x, y] }] : [];
}

const printed = (scene: Scene, page: PageSetup): Scene => (page.blackAndWhite ? blackened(scene) : scene);

// A drawing starts 3.5 printer dots before the grid in both directions. Excel clips it at
// that origin and one outer line beyond the last cell, even across a page break.
function onGrid(scene: Scene, rect: Rect, scale: number | undefined): Scene {
  if (!scale || !scene.length) return scene;
  const shift = -3.5 * DOT / scale;
  return [{ type: 'group', items: scene, clip: rectPath(rect), transform: [1, 0, 0, 1, shift, shift] }];
}

// Lines on the edge of the page's cells are seen as a whole.
const EDGE = 1.5;
const grown = ({ x, y, width, height }: Rect): Rect => ({ x: x - EDGE, y: y - EDGE, width: width + 2 * EDGE, height: height + 2 * EDGE });

const linkItems = (sheet: Sheet, range: CellRange, geometry: SheetGeometry): Item[] =>
  linksIn(sheet).in(range).flatMap(({ range: place, value: { link: { url, anchor } } }): Item[] =>
    (url ? [{ type: 'group', items: [], link: { url: url + (anchor ? `#${anchor}` : ''), bounds: rangeRect(geometry, place) } }] : []));

// ---- a sheet that is a chart ----

function planChart(workbook: Workbook, index: number, environment: SheetEnvironment): Plan {
  const sheet = workbook.sheets[index]!, { size, box } = chartPage(sheet, environment.locale);
  const paint = (): Scene => {
    // On paper Excel takes the absolute chart frame from the margins. When the paper
    // is smaller than the frame the part beyond the opposite margins is cut off.
    const printer = environment.paper?.printer !== undefined;
    const drawings = drawingsRect(sheet, box).map((placed) => {
      const { item, item: { anchor } } = placed;
      if (!printer || item.drawing.type !== 'chart' || !('x' in anchor) || anchor.width <= 0 || anchor.height <= 0) return placed;
      const frame = printedChart(anchor, sheet.page, environment.locale);
      return { item, frame: { ...frame, x: box.x + frame.x, y: box.y + frame.y } };
    });
    const items = paintDrawings(workbook, index, drawings, undefined, environment);
    return printer && items.length ? [{ type: 'group', items, clip: rectPath(box) }] : items;
  };
  return { sheet, size, scale: 1, first: true, paint };
}

