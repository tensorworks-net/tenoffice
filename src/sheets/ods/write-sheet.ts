// A sheet → table:table: its columns and rows with their groups, and what else is said about it.
import type { OdfTarget } from '../../core/odf/context.ts';
import type { OdfOutput } from '../../core/odf/output.ts';
import { parseKept, restoreElements } from '../../core/odf/kept.ts';
import { toLength, writeComplexColor } from '../../core/odf/values.ts';
import { xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { MAX_COLUMNS, type CellRange, type Grid, WHOLE_SHEET } from '../grid.ts';
import { arraysOf, wholeArrays } from '../whole-arrays.ts';
import type { Cell, CellFormat, ColumnInfo, DefinedName, RowInfo, Sheet, Workbook } from '../model.ts';
import { cellName, parseRange, parseRanges, sameName } from '../refs.ts';
import { widthsIn } from '../widths.ts';
import { conditionMaps, writeConditions } from './conditions.ts';
import { DEFAULT } from './formats.ts';
import { ALLOWED } from './losses.ts';
import { gatherBorders } from './merged-borders.ts';
import { printRanges, TITLES, writeNames } from './names.ts';
import { Places } from './places.ts';
import { writeSparklines } from './sparklines.ts';
import { type CellTarget, CellWriter } from './write-cells.ts';
import { writeDrawings } from './write-drawings.ts';
import type { FormatWriter } from './write-formats.ts';
import { writeRows } from './write-rows.ts';

const MOST_LINKS = 10_000;                 // cells of one range that are given the link

export interface SheetTarget {
  readonly workbook: Workbook;
  readonly wildcards: boolean;
  readonly seeFormula?: CellTarget['seeFormula'];
  readonly drawing: OdfTarget;
  readonly formats: FormatWriter;
  readonly master: string | undefined;     // the name of its page style
  readonly validations: readonly { readonly name: string; readonly range: CellRange }[];
}

export function writeSheet(sheet: Sheet, target: SheetTarget): XmlElement {
  const { workbook, drawing, formats } = target, { book, out } = drawing, { name, defaults } = sheet, index = workbook.sheets.indexOf(sheet), rgb = out.rgb.bind(out), hex = (color: NonNullable<Sheet['tabColor']>): string => `#${rgb(color).toLowerCase()}`;
  const merges = (sheet.merges ?? []).flatMap((range) => parseRange(range) ?? []).filter(({ top, left, bottom, right }) => bottom > top || right > left), { links, grid } = linksOf(sheet, merges, out);
  const widths = widthsIn(workbook);
  const cells = new CellWriter({ workbook, sheet: index, book, formats, links, arrays: arraysOf(grid), wildcards: target.wildcards, seeFormula: target.seeFormula }), places = new Places(sheet, widths), { held, shapes } = writeDrawings(sheet, workbook, drawing, places, cells);
  const titles = titlesOf(workbook.names, sheet);
  const rowHeight = defaults?.rowHeight ?? 15, usualWidth = widths.usual(defaults), columnBreaks = new Set(sheet.page?.columnBreaks);

  const styleOfRow = remembered((info: RowInfo) => String(info.height), (info, breaks) => book.style('table-row', [xml('style:table-row-properties', {
    'style:row-height': toLength(info.height ?? rowHeight), 'fo:break-before': breaks ? 'page' : 'auto', 'style:use-optimal-row-height': info.custom && info.height !== undefined ? 'false' : 'true',
  })])!);
  const styleOfColumn = (info: ColumnInfo, breaks: boolean): string => book.style('table-column', [xml('style:table-column-properties', {
    'fo:break-before': breaks ? 'page' : 'auto', 'style:column-width': toLength(info.width === undefined ? usualWidth : widths.toPoints(info.width)), 'style:use-optimal-column-width': info.bestFit ? 'true' : undefined,
  })])!;

  const columns = columnsOf(sheet, titles.columns, columnBreaks).map(({ at, count, info, breaks }) => ({
    at, count, level: info.level ?? 0, hidden: info.hidden === true, element: xml('table:table-column', {
      'table:style-name': styleOfColumn(info, breaks), 'table:number-columns-repeated': count > 1 ? count : undefined, 'table:visibility': info.hidden ? 'collapse' : undefined, 'table:default-cell-style-name': info.format ? formats.cell(info.format) : DEFAULT,
    }),
  }));
  const conditional = { sheet: name, place: { workbook, sheet: index }, rgb, style: (format: CellFormat | undefined): string => formats.condition(format) };
  const filter = sheet.filter?.columns && Object.keys(sheet.filter.columns).length ? parseRange(sheet.filter.range) : undefined;
  const rows = [...writeRows({ sheet: { ...sheet, grid: gatherBorders(wholeArrays(grid, { ...WHOLE_SHEET, value: 0 }), merges, workbook) }, cells, merges, validations: target.validations, conditions: conditionMaps(sheet.conditions, conditional), held, rowStyle: styleOfRow, ...(filter && { filtered: filter }) }, titles.rows)].map(({ at, count, info, node }) => ({ at, count, level: info.level ?? 0, hidden: info.hidden === true, element: node }));

  const { tabColor, state, view, protection } = sheet, style = xml('style:table-properties', {
    'table:display': state === 'hidden' || state === 'veryHidden' ? 'false' : 'true', 'style:writing-mode': view?.rtl ? 'rl-tb' : 'lr-tb', 'table:tab-color': tabColor && hex(tabColor),
  }, writeComplexColor(tabColor, 'loext:tab-complex-color'));
  const kept = restoreElements(sheet.extra, book, (element) => KEPT.has(element)), restored = (element: string): XmlElement | undefined => kept.find((one) => one.name === element);
  const ranges = printRanges(workbook.names, sheet), key = protection?.extra ? parseKept(protection.extra).find(({ name: kind }) => kind === 'table:table')?.attributes : undefined;
  return xml('table:table', {
    'table:name': name, 'table:style-name': book.style('table', [style], { 'style:master-page-name': target.master }), 'table:protected': protection ? 'true' : undefined, ...key, 'table:print': sheet.page?.skip ? 'false' : undefined, 'table:print-ranges': ranges,
  },
  protection && writeProtection(protection), restored('table:table-source'), restored('table:scenario'), restored('office:forms'), shapes,
  grouped(columns, 'table:table-column-group', titles.columns, 'table:table-header-columns'), grouped(rows, 'table:table-row-group', titles.rows, 'table:table-header-rows'),
  writeNames(workbook.names, sheet.id, { workbook }), writeConditions(sheet.conditions, conditional),
  writeSparklines(sheet.sparklines, name, (i) => `{${String(index * 1000 + i + 1).padStart(8, '0')}-0000-4000-8000-000000000000}`, rgb));
}

const KEPT: ReadonlySet<string> = new Set(['table:table-source', 'table:scenario', 'office:forms']);

function remembered(keyOf: (info: RowInfo) => string, make: (info: RowInfo, breaks: boolean) => string): (info: RowInfo, breaks: boolean) => string {
  const known = new Map<string, string>();
  return (info, breaks) => {
    const key = `${keyOf(info)} ${info.custom === true} ${breaks}`;
    let name = known.get(key);
    if (name === undefined) known.set(key, (name = make(info, breaks)));
    return name;
  };
}

// The links of the cells, and the grid with those too that are there only for theirs. In cells that are joined it is that of
// the first one.
function linksOf({ links = [], grid }: Sheet, merges: readonly CellRange[], out: OdfOutput): { readonly links: ReadonlyMap<string, Hyperlink>; readonly grid: Grid } {
  const result = new Map<string, Hyperlink>(), added: (readonly [number, number, Cell])[] = [];
  for (const { range, link } of links) {
    const area = parseRange(range);
    if (!area) continue;
    const joined = merges.filter(({ top, left, bottom, right }) => top <= area.bottom && bottom >= area.top && left <= area.right && right >= area.left), { top, left, bottom, right } = area;
    if ((bottom - top + 1) * (right - left + 1) > MOST_LINKS) out.warn('A link that very many cells have is left out in most of them');
    let count = 0;
    for (let row = top; row <= bottom && count < MOST_LINKS; row++) for (let column = left; column <= right && count < MOST_LINKS; column++, count++) {
      if (joined.some((one) => row >= one.top && row <= one.bottom && column >= one.left && column <= one.right && (row > one.top || column > one.left))) continue;
      const name = cellName(row, column), format = grid.row(row)?.format ?? grid.column(column)?.format ?? {}; // a cell with nothing would be none
      if (!grid.cell(row, column) && !result.has(name)) added.push([row, column, { format }]);
      result.set(name, link);
    }
  }
  return { links: result, grid: added.length ? grid.edited({ cells: added }) : grid };
}

// ---- columns ----

interface Column { readonly at: number; readonly count: number; readonly info: ColumnInfo; readonly breaks: boolean }

function columnsOf({ grid }: Sheet, titles: Span | undefined, breaks: ReadonlySet<number>): Column[] {
  const infos = grid.columnInfos, steps = [...new Set([0, MAX_COLUMNS, ...infos.flatMap(({ at, count }) => [at, at + count]), ...[...breaks].flatMap((at) => [at, at + 1]), ...(titles ? [titles[0], titles[1] + 1] : [])])].filter((at) => at <= MAX_COLUMNS).sort((a, b) => a - b);
  let i = 0;
  return steps.slice(0, -1).map((at, step) => {
    while (i < infos.length && infos[i]!.at + infos[i]!.count <= at) i++;
    const found = infos[i];
    return { at, count: steps[step + 1]! - at, info: found && found.at <= at ? found.info : {}, breaks: breaks.has(at) };
  });
}

// ---- groups and titles ----

export type Span = readonly [first: number, last: number];

// Rows or columns that are printed on every page
function titlesOf(names: readonly DefinedName[], { id }: Sheet): { readonly rows?: Span; readonly columns?: Span } {
  const formula = names.find((name) => name.sheet === id && sameName(name.name, TITLES))?.formula, result: { rows?: Span; columns?: Span } = {};
  for (const part of formula?.match(/(?:'(?:[^']|'')*'|[^',])+/g) ?? []) {
    const cells = part.slice(part.lastIndexOf('!') + 1).replaceAll('$', ''), range = parseRanges(cells)[0];
    if (!range) continue;
    if (/^\d+:\d+$/.test(cells)) result.rows = [range.top, range.bottom];
    else if (/^[A-Z]+:[A-Z]+$/i.test(cells)) result.columns = [range.left, range.right];
  }
  return result;
}

interface Item { readonly at: number; readonly count: number; readonly level: number; readonly hidden: boolean; readonly element: XmlNode }

// Neighbors of a level go into a group, and into one more for each level above. A group is closed if all in it are hidden.
function grouped(items: readonly Item[], group: string, titles: Span | undefined, header: string): XmlNode[] {
  const build = (from: number, to: number, level: number): XmlNode[] => {
    const nodes: XmlNode[] = [];
    let titled: XmlNode[] = [];
    const flush = (): void => {
      if (titled.length) nodes.push(xml(header, null, titled));
      titled = [];
    };
    for (let i = from; i < to;) {
      const item = items[i]!;
      if (item.level > level) {
        let end = i, isClosed = true;
        while (end < to && items[end]!.level > level) isClosed = items[end++]!.hidden && isClosed;
        flush();
        nodes.push(xml(group, isClosed ? { 'table:display': 'false' } : null, build(i, end, level + 1)));
        i = end;
      } else {
        if (titles && item.at >= titles[0] && item.at + item.count - 1 <= titles[1]) titled.push(item.element);
        else {
          flush();
          nodes.push(item.element);
        }
        i++;
      }
    }
    flush();
    return nodes;
  };
  return build(0, items.length, 0);
}

// ---- protection ----

const writeProtection = ({ allowed }: NonNullable<Sheet['protection']>): XmlElement =>
  xml('loext:table-protection', Object.fromEntries(Object.entries(ALLOWED).filter(([, ours]) => allowed.includes(ours)).map(([theirs]) => [`loext:${theirs}`, 'true'])));
