// A workbook on paper: `pages` gives one after the other, for PDF, the preview and the printer.
import { entryOf } from '../../../core/entries.ts';
import { maxOf, minOf } from '../../../core/lists.ts';
import { type Item, type Page, type Rect, rectPath, type Scene } from '../../../core/paint/scene.ts';
import type { CellRange } from '../../grid.ts';
import type { PageSetup, Sheet, Workbook } from '../../model.ts';
import { blackened, paintCells } from '../cells.ts';
import { chartPage, isChartSheet } from '../chart-sheet.ts';
import { drawingsIn, drawingsRect, paintDrawings } from '../drawings.ts';
import type { SheetEnvironment } from '../environment.ts';
import { linksIn } from '../extras.ts';
import { geometryOf, onPaper, rangeRect, type SheetGeometry } from '../geometry.ts';
import { type HeadingSizes, headingSizes, paintHeadings } from '../headings.ts';
import { measureRows } from '../heights.ts';
import { looksOf } from '../look.ts';
import { paintNotes } from '../notes.ts';
import { paperOf, SCREEN } from '../sizes.ts';
import { ASIDE, tableTag, tagsOf } from './tags.ts';
import { type Area, fittingScale, type PageCells, pagesOfArea, type PageStretch, rangeOfPage, type Room } from './breaks.ts';
import { commentPages } from './comments.ts';
import { SheetContents } from './contents.ts';
import { type HeaderFacts, type HeaderParts, layoutHeader, parseHeader } from './header-footer.ts';
import { isEndless, type PageSize, pageSize, printAreas, printTitles, withEnd } from './setup.ts';

type Margins = PageSize['margins'];

// A page before it is painted. Its number is known only when those of the sheets before it are counted.
interface Plan {
  readonly sheet: Sheet;
  readonly size: PageSize;
  readonly paint: () => Scene;             // inside of the margins and the header
  readonly scale: number;
  readonly first: boolean;                 // of the sheet
}

type PrintEnvironment = SheetEnvironment & Required<Pick<SheetEnvironment, 'paper'>>;

const isPrinted = ({ state = 'visible', type = 'worksheet' }: Sheet): boolean => state === 'visible' && (type === 'worksheet' || type === 'chartsheet');

// If all sheets say that they are not to be printed, that is no choice among them, and all are.
function printedByItself({ sheets }: Workbook): readonly number[] {
  const all = sheets.map((_, i) => i), chosen = all.filter((i) => !sheets[i]!.page?.skip);
  return chosen.length ? chosen : all;
}

// All sheets, or those with these numbers. What is asked for by number is printed even if its page says not to.
export function* pages(workbook: Workbook, given: SheetEnvironment, sheets: readonly number[] = printedByItself(workbook)): Generator<Page> {
  const environment = { ...given, paper: given.paper ?? paperOf(workbook, given.fonts) };
  const printed = sheets.filter((i) => workbook.sheets[i] && isPrinted(workbook.sheets[i])), plans = new Map<number, readonly Plan[]>();
  const plansOf = (index: number): readonly Plan[] => {
    let known = plans.get(index);
    if (!known) plans.set(index, (known = planSheet(workbook, index, environment)));
    return known;
  };
  const count = (): number => printed.reduce((sum, index) => sum + plansOf(index).length, 0);
  let number = 0;
  // There is always a page: nothing can be made of none.
  if (!printed.some((index) => plansOf(index).length)) return yield emptyPage(workbook.sheets[printed[0] ?? 0], workbook, environment);
  for (const index of printed) {
    const { page: { firstPage } = {} } = workbook.sheets[index]!;
    if (firstPage !== undefined) number = firstPage - 1;
    for (const plan of plansOf(index)) yield finish(plan, ++number, count, workbook, environment);
    plans.set(index, plansOf(index).map((plan) => ({ ...plan, paint: () => [] }))); // no longer needed but for their number
  }
}

function emptyPage(sheet: Sheet | undefined, workbook: Workbook, environment: SheetEnvironment): Page {
  const size = pageSize(sheet?.page, environment.locale), { width, height } = size;
  return sheet ? finish({ sheet, size, scale: 1, first: true, paint: () => [] }, 1, () => 1, workbook, environment) : { width, height, scene: [] };
}

function finish(plan: Plan, number: number, count: () => number, workbook: Workbook, environment: SheetEnvironment): Page {
  const { sheet, size: { width, height, margins }, scale } = plan, { headerFooter = {} } = sheet.page ?? {}, scene: Item[] = [];
  const { differentFirst, differentOddEven, alignWithMargins = true, scaleWithDocument = true, pictures } = headerFooter;
  const kind = differentFirst && plan.first ? 'first' : differentOddEven && number % 2 === 0 ? 'even' : 'odd';
  const looks = looksOf(workbook, environment.fonts), size = scaleWithDocument ? scale : 1;
  const left = alignWithMargins ? margins.left : 50.4, right = alignWithMargins ? margins.right : 50.4;
  for (const [where, text] of [['Header', headerFooter[`${kind}Header`]], ['Footer', headerFooter[`${kind}Footer`]]] as const) {
    if (!text) continue;
    const places = `${where[0]}${kind === 'odd' ? '' : kind.toUpperCase()}`, own = (part: string) => entryOf(pictures, `${part}${places}`);
    const [l, c, r] = [own('L'), own('C'), own('R')];
    const facts: HeaderFacts = {
      page: number, pages: count, sheet: sheet.name, file: environment.fileName ?? '', now: environment.now ?? new Date(),
      ...(environment.locale && { locale: environment.locale }), pictures: { ...(l && { left: l }), ...(c && { center: c }), ...(r && { right: r }) },
    };
    const block = layoutHeader(partsOf(text), Math.max(1, width - left - right) / size, facts, looks, environment.fonts);
    const y = where === 'Header' ? margins.header : height - margins.footer - block.height * size;
    if (block.scene.length) scene.push({ type: 'group', items: block.scene, transform: [size, 0, 0, size, left, y], tag: ASIDE });
  }
  scene.push(...plan.paint());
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

function planSheet(workbook: Workbook, index: number, environment: PrintEnvironment): Plan[] {
  const sheet = workbook.sheets[index]!, { page = {} } = sheet;
  if (isChartSheet(sheet)) return [planChart(workbook, index, environment)];
  const paper = pageSize(page, environment.locale), { width, height } = paper;
  const measured = geometryOf(workbook, sheet, environment.fonts);
  const chosen = printAreas(workbook, sheet);
  const { used } = sheet.grid;
  const [from, to] = chosen.length ? [minOf(chosen.map(({ top }) => top)), maxOf(chosen.map(({ bottom }) => bottom))] : [0, used?.bottom ?? 0];
  if (used) measureRows(workbook, index, measured, from, to, { ...environment, paper: SCREEN });
  const geometry = onPaper(measured, environment.paper);
  const contents = chosen.length && !chosen.some(isEndless) ? undefined : new SheetContents(workbook, index, geometry, environment);
  const ranges = chosen.length ? chosen.flatMap((area) => withEnd(area, contents?.range)) : contents?.range ? [contents.range] : [];
  const titles = printTitles(workbook, sheet), breaks = { rows: page.rowBreaks ?? [], columns: page.columnBreaks ?? [] };
  const areas = ranges.map((range): Area => ({ rows: geometry.rows, columns: geometry.columns, range, titles, breaks }));

  // Headings take a little of the room, in proportion.
  const { width: beside, height: above } = headingSizes(workbook, environment.fonts, maxOf(ranges.map(({ bottom }) => bottom), 0));
  const heads = page.headings ? { width: beside, height: above * environment.paper.rows } : { width: 0, height: 0 };
  const isFitted = page.fitWidth !== undefined || page.fitHeight !== undefined, shrinks = isFitted && workbook.dialect === 'opendocument';
  const marginsAt = (scale: number): Margins => (shrinks ? withSmallerHeader(paper.margins, page, scale) : paper.margins);
  const innerAt = (scale: number): Room => {
    const { left, right, top, bottom } = marginsAt(scale);
    return { width: Math.max(1, width - left - right), height: Math.max(1, height - top - bottom) };
  };
  const roomAt = (scale: number): Room => ({ width: innerAt(scale).width - heads.width * scale, height: innerAt(scale).height - heads.height * scale });
  const scale = isFitted ? fittingScale(areas, roomAt, page) : Math.min(4, Math.max(0.1, page.scale || 1)); // files say 0 for nothing
  const margins = marginsAt(scale), size = { ...paper, margins };

  const all = areas.flatMap((area) => pagesOfArea(area, roomAt(scale), scale, isFitted, page.order, chosen.length ? undefined : contents));
  const plans = all.map((cells, i): Plan => ({
    sheet, size, scale, first: i === 0, paint: () => paintPage(workbook, index, cells, size, scale, geometry, environment, heads),
  }));
  if (page.comments !== 'atEnd' || !sheet.comments?.length) return plans;
  const transform = [scale, 0, 0, scale, margins.left, margins.top] as const;
  const notes = commentPages(workbook, sheet, innerAt(scale), scale, environment);
  return [...plans, ...notes.map((items): Plan => ({ sheet, size, scale, first: false, paint: () => [{ type: 'group', items, transform }] }))];
}

// In an OpenDocument the header and the footer have areas of their own, which are fitted together with the cells.
function withSmallerHeader(margins: Margins, { headerFooter = {} }: PageSetup, scale: number): Margins {
  const { top, bottom, header, footer } = margins;
  const has = (kind: 'Header' | 'Footer'): boolean => (['odd', 'even', 'first'] as const).some((pages) => headerFooter[`${pages}${kind}`]);
  return {
    ...margins, ...(has('Header') && top > header && { top: header + (top - header) * scale }),
    ...(has('Footer') && bottom > footer && { bottom: footer + (bottom - footer) * scale }),
  };
}

const paintedPrint = (page: PageSetup) => ({
  pixel: 0, marks: false, gridLines: page.gridLines === true, ...(page.errors && { errors: page.errors }),
  ...((page.blackAndWhite || page.draft) && { plain: page.blackAndWhite === true }),
});

// The cells of a page with the titles above and beside them. Each of the up to four parts is cut to its own rows and columns.
function paintPage(
  workbook: Workbook, index: number, cells: PageCells, size: PageSize, scale: number, geometry: SheetGeometry, environment: SheetEnvironment,
  heads: HeadingSizes,
): Scene {
  const sheet = workbook.sheets[index]!, { page = {} } = sheet, { margins } = size, { rtl } = geometry, titles = printTitles(workbook, sheet);
  const parts = ({ from, to, titles }: PageStretch): (readonly [number, number])[] => [...(titles ? [titles] : []), [from, to] as const];
  const rows = parts(cells.rows), columns = parts(cells.columns), options = paintedPrint(page);
  const rects = rows.map(([top, bottom]) => columns.map(([left, right]) => rangeRect(geometry, { top, left, bottom, right })));
  const widths = rects[0]!.map(({ width }) => width), heights = rects.map(([first]) => first!.height);
  const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
  const width = sum(widths) + heads.width, height = sum(heights) + heads.height;
  const x = margins.left + (page.centerHorizontally ? Math.max(0, size.width - margins.left - margins.right - width * scale) / 2 : 0);
  const y = margins.top + (page.centerVertically ? Math.max(0, size.height - margins.top - margins.bottom - height * scale) / 2 : 0);
  const items: Item[] = [];
  let down = heads.height;
  rows.forEach(([top, bottom], r) => {
    let across = rtl ? width - heads.width : heads.width;
    columns.forEach(([left, right], c) => {
      const range = { top, left, bottom, right }, rect = rects[r]![c]!, at = rtl ? across - rect.width : across;
      const drawings = drawingsIn(sheet, geometry, rect).filter(({ item }) => item.printed !== false);
      const isRepeated = (cells.rows.titles && r === 0) || (cells.columns.titles && c === 0);
      const tags = isRepeated ? undefined : tagsOf(sheet, range, titles); // titles were read on the page where they belong
      const painted = paintCells(workbook, index, range, environment, { ...options, ...(tags && { tags }) }, geometry);
      const scene: Item[] = [
        ...(painted.length ? [{ type: 'group', items: painted, tag: tags ? tableTag(sheet) : ASIDE } as const] : []),
        ...(drawings.length && !page.draft ? printed(paintDrawings(workbook, index, drawings, geometry, environment), page) : []),
        ...(page.comments === 'asDisplayed' ? printed(paintNotes(workbook, sheet, rect, geometry, environment), page) : []),
        ...linkItems(sheet, range, geometry),
      ];
      if (scene.length) items.push({ type: 'group', items: scene, clip: rectPath(grown(rect)), transform: [1, 0, 0, 1, at - rect.x, down - rect.y] });
      if (heads.width) {
        const headings = paintHeadings(workbook, range, geometry, environment, { rows: c === 0, columns: r === 0, x: at, y: down, sizes: heads });
        items.push({ type: 'group', items: headings, tag: ASIDE });
      }
      across += rtl ? -rect.width : rect.width;
    });
    down += heights[r]!;
  });
  return items.length ? [{ type: 'group', items, transform: [scale, 0, 0, scale, x, y] }] : [];
}

const printed = (scene: Scene, page: PageSetup): Scene => (page.blackAndWhite ? blackened(scene) : scene);

// Lines on the edge of the page's cells are seen as a whole.
const EDGE = 1.5;
const grown = ({ x, y, width, height }: Rect): Rect => ({ x: x - EDGE, y: y - EDGE, width: width + 2 * EDGE, height: height + 2 * EDGE });

const linkItems = (sheet: Sheet, range: CellRange, geometry: SheetGeometry): Item[] =>
  linksIn(sheet).in(range).flatMap(({ range: place, value: { link: { url, anchor } } }): Item[] =>
    (url ? [{ type: 'group', items: [], link: { url: url + (anchor ? `#${anchor}` : ''), bounds: rangeRect(geometry, place) } }] : []));

// ---- a sheet that is a chart ----

function planChart(workbook: Workbook, index: number, environment: SheetEnvironment): Plan {
  const sheet = workbook.sheets[index]!, { size, box } = chartPage(sheet, environment.locale);
  return { sheet, size, scale: 1, first: true, paint: () => paintDrawings(workbook, index, drawingsRect(sheet, box), undefined, environment) };
}

