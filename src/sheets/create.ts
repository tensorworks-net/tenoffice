// New workbooks. What goes into the cells is in content.ts; here it gets what is around them, and becomes a workbook that
// otherwise is like a new one in Excel.
//
//   createWorkbook({
//     sheets: [{
//       name: 'Orders',
//       columns: [24, { width: 12, format: { number: '#,##0.00' } }],
//       rows: [{ table: 'Orders', columns: ['Item', { name: 'Price', total: 'sum' }], rows: [['Chair', 340], ['Table', 2150]] }],
//       charts: [{ kind: 'column', data: 'Orders', at: 'D1:J15' }],
//     }],
//   });
//
// Wherever a range is asked for it can be written as 'B2:B9', as 'Orders' for the rows of a table, or as 'Orders[Price]' for
// a column of it; `$` makes no difference. Formulas have no results until `calculate` of `sheets/formula` puts them in.
import { createChart, type ChartKind } from '../core/chart/create.ts';
import type { Chart } from '../core/chart/model.ts';
import { OFFICE_THEME } from '../core/drawing/office-theme.ts';
import { entryOf } from '../core/entries.ts';
import { isRichText, plainText } from '../core/text/text.ts';
import { BUILT_IN_STYLES, NORMAL_STYLE } from './built-in.ts';
import { chartSource } from './chart-source.ts';
import { SheetComposer, type CellContent, type NewColumn, type NewTable, type RowContent, type TableToBe } from './content.ts';
import { listOf } from './validation-list.ts';
import { internFormat, NORMAL } from './format.ts';
import { EMPTY_GRID, type CellRange, type Grid } from './grid.ts';
import { RangeIndex } from './layout/ranges.ts';
import type {
  ConditionalFormat, ConditionalRule, DefinedName, NamedStyle, PageSetup, PivotTable, Scalar, Sheet, SheetDrawing, SheetTable,
  Validation, Workbook,
} from './model.ts';
import { checkName } from './names.ts';
import { makePivot, type NewPivot } from './pivots/create.ts';
import { type PivotData, readSource, sourcePlace } from './pivots/source.ts';
import { areaName, areaOf, cellName, parseArea, parseCell, parseRange, rangeOf, rangesName, sameName } from './refs.ts';
import { tablesOf } from './tables.ts';

export { NORMAL_STYLE };

export interface NewWorkbook extends Partial<Omit<Workbook, 'kind' | 'sheets' | 'names'>> {
  readonly sheets?: readonly NewSheet[]; // default: one, 'Sheet1'
  // { Rate: 'Plan!B3', Tax: '0.2' }. For a cell, its `name` does as well.
  readonly names?: Readonly<Record<string, string>> | readonly DefinedName[];
}

export interface NewSheet extends Partial<Omit<Sheet, 'conditions' | 'validations' | 'page' | 'pivots'>> {
  readonly name: string;
  readonly columns?: readonly (number | NewColumn | null)[]; // widths in digits of the usual font, or more
  readonly rows?: Iterable<RowContent>;
  // What is not in rows from the first cell on, by where it is: { F2: 'Notes', F3: { table: … }, F20: [['a', 1], ['b', 2]] }.
  readonly cells?: Readonly<Record<string, CellContent | NewTable | readonly RowContent[]>>;
  readonly conditions?: readonly NewCondition[];
  readonly validations?: readonly NewValidation[];
  readonly charts?: readonly NewChart[];
  // `at` is the first cell. New ones are worked out with the formulas.
  readonly pivots?: readonly (PivotTable | (NewPivot & { readonly at: string }))[];
  readonly page?: NewPage;
  readonly printArea?: string;
  readonly printTitles?: string; // rows, columns or both that are on every page: '1:2', 'A:A,1:2'
}

export interface NewCondition extends Omit<ConditionalFormat, 'priority' | 'rule'> {
  readonly priority?: number; // default: in the order they are given
  // A function gets the number of the first row, for formulas that name its cells.
  readonly rule: ConditionalRule | ((row: number) => ConditionalRule);
}

// The value has to be right unless `error` says something else, and may be missing unless `allowBlank` is false.
export interface NewValidation extends Omit<Validation, 'type' | 'formulas'> {
  readonly type?: Validation['type'];
  readonly formulas?: readonly string[];
  readonly list?: string | readonly string[]; // what can be chosen: written out, or where it is
}

export interface NewChart {
  readonly kind: ChartKind; // 'column', 'lineMarkers', 'pie'…
  // With names in the first row and column, which are series and categories. Of a table, all but the totals.
  readonly data: string;
  readonly at: string; // the cells it lies over, or the first of them
  readonly title?: string;
  readonly byRow?: boolean; // each row is a series. Default: as Excel guesses
  readonly change?: (chart: Chart) => Chart; // for what else is to be different: (chart) => ({ ...chart, blanks: 'zero' })
}

const PAPERS = { Letter: 1, Tabloid: 3, Legal: 5, A3: 8, A4: 9, A5: 11 } as const;

export interface NewPage extends Omit<PageSetup, 'paper' | 'margins'> {
  readonly paper?: keyof typeof PAPERS | number; // default Letter, as in a file that does not say
  readonly margins?: Partial<NonNullable<PageSetup['margins']>>; // points
  readonly header?: string;                // on all pages, with Excel's codes: '&LOrders&RPage &P of &N'
  readonly footer?: string;
}

export function createWorkbook({
  sheets: given = [{ name: 'Sheet1' }],
  names = {},
  styles,
  ...rest
}: NewWorkbook = {}): Workbook {
  if (!given.length) throw new RangeError('A workbook needs a sheet');
  given.forEach(({ name }, i) => {
    const others = given.slice(0, i).map((other) => other.name);
    if (sheetName(name, others) !== name) throw new RangeError(`A sheet cannot be called '${name}': see sheetName`);
  });
  const composed = given.map((sheet) => compose(sheet, rest.calculation?.date1904));
  const idOf = freeIds(composed.map(({ sheet }) => sheet.id));
  const tableIdOf = freeIds(composed.flatMap(({ sheet }) => sheet.tables?.map(({ id }) => id) ?? []));
  const workbook: Workbook = {
    kind: 'sheets', theme: OFFICE_THEME,
    calculation: {},
    media: {},
    properties: {},
    ...rest,
    names: [],
    styles: stylesFor(new Set(composed.flatMap(({ cells }) => [...(cells?.styles ?? [])])), styles),
    sheets: composed.map(({ sheet, cells }) => {
      const made: readonly (TableToBe & { readonly id?: string })[] = [...(sheet.tables ?? []), ...(cells?.tables ?? [])];
      const tables = made.map((table) => ({ ...table, id: tableIdOf(table.id) }));
      return { ...sheet, id: idOf(sheet.id), ...(tables.length && { tables }) };
    }),
  };
  checkTableNames(workbook);
  // From here on places can be found.
  const whole = withPivots(
    { ...workbook, sheets: workbook.sheets.map((sheet, i) => withBelongings(workbook, sheet, i, given[i]!)) },
    given,
  );
  return withNames(
    whole, given,
    composed.map(({ cells }) => cells?.names ?? []),
    names,
  );
}

// Excel repairs a file with two of the same name.
function checkTableNames({ sheets }: Workbook): void {
  const seen = new Set<string>();
  for (const { name } of sheets.flatMap(({ tables = [] }) => tables)) {
    if (seen.has(name.toLowerCase())) throw new RangeError(`There are two tables '${name}'`);
    seen.add(name.toLowerCase());
  }
}

function withBelongings(workbook: Workbook, sheet: Sheet, index: number, { conditions, validations, charts }: NewSheet): Sheet {
  const { drawings = [] } = sheet, idOf = freeIds(['1', ...drawings.map(({ drawing }) => drawing.id)]); // 1 is all of them together
  return {
    ...sheet,
    ...(charts?.length && {
      drawings: [...drawings, ...charts.map((chart, i) => drawingOf(workbook, index, chart, `Chart ${drawings.length + i + 1}`, idOf(undefined)))],
    }),
    ...(conditions?.length && { conditions: conditions.map((condition, i) => conditionOf(workbook, index, condition, i + 1)) }),
    ...(validations?.length && { validations: validations.map((validation) => validationOf(workbook, index, validation)) }),
  };
}

// The styles that are used, of those that Excel offers, and those of the workbook.
function stylesFor(used: ReadonlySet<string>, own: Workbook['styles'] = {}): Workbook['styles'] {
  const usual = [...used].flatMap((name): [string, NamedStyle][] => {
    const style = entryOf(BUILT_IN_STYLES, name);
    return style ? [[name, style]] : [];
  });
  const all = { [NORMAL]: NORMAL_STYLE, ...Object.fromEntries(usual), ...own };
  for (const name of used) if (!Object.hasOwn(all, name)) throw new RangeError(`There is no style '${name}'`);
  return all;
}

// Sheets of other workbooks may be among the given ones, with ids that others have too: the first one keeps it.
function freeIds(given: readonly (string | undefined)[]): (id: string | undefined) => string {
  const taken = new Set(given), used = new Set<string>();
  let last = 0;
  return (id) => {
    let own = id && !used.has(id) ? id : '';
    while (!own) if (!taken.has(String(++last))) own = String(last);
    used.add(own);
    return own;
  };
}

export const createSheet = (name: string, id: string, grid: Grid = EMPTY_GRID, rest: Partial<Sheet> = {}): Sheet => ({
  ...rest,
  id, name, grid,
});

const FORBIDDEN = /[\\/?*[\]:]/g, LONGEST = 31;

// A name that a sheet can have beside `others`: without what Excel does not allow, not too long, and not there yet.
export function sheetName(wanted: string, others: readonly string[] = [], longest = LONGEST): string {
  const taken = new Set(others.map((name) => name.toLowerCase()));
  // Not half of a character that is two
  const cut = (text: string, length: number): string => text.slice(0, length).replace(/[\ud800-\udbff]$/, '');
  // Excel distinguishes 'Sales', ' Sales' and 'Sales '. Keep a valid name exactly, including a name of only spaces.
  const clean = inParentheses(wanted).replace(FORBIDDEN, ' ').replace(/^'+|(?<!')'+$/g, '');
  const base = (clean === wanted && wanted.length <= longest ? wanted : cut(clean.trim(), longest).replace(/(?<!')'+$/, '').trimEnd()) || 'Sheet';
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${cut(base, longest - String(i).length - 3)} (${i})`;
  return name;
}

// As Excel does with what other programs have written.
export const inParentheses = (name: string): string => name.replaceAll('[', '(').replaceAll(']', ')');

// What a file has only one sheet for, and no name: 'sales.csv' has the sheet 'sales'.
export function namedByFile<T extends { readonly name?: string }>(options: T | undefined): T {
  const { name = '', ...rest } = options ?? {} as T, sheet = name.replace(/^.*[\\/]/, '').replace(/(?<=.)\.[^.]*$/, '');
  return { ...rest, ...(sheet && { name: sheet }) } as T;
}

// ---- cells ----

function compose(
  {
    columns, rows, cells: placed, conditions: _, validations: _validations, charts: _charts, pivots: _pivots, printArea: _area,
    printTitles: _titles, page,
    id = '',
    grid = EMPTY_GRID,
    ...sheet
  }: NewSheet,
  date1904: boolean | undefined,
): { readonly sheet: Sheet; readonly cells?: SheetComposer } {
  const plain = { ...sheet, id, grid, ...(page && { page: pageOf(page) }) };
  if (!columns && !rows && !placed) return { sheet: plain };
  const cells = new SheetComposer(date1904);
  if (columns) cells.columns(columns);
  if (rows) cells.rows(rows);
  for (const [at, content] of Object.entries(placed ?? {})) {
    const { row, column } = parseCell(at) ?? noPlace(at);
    if (isRows(content)) cells.rows(content, row, column);
    else if (isTable(content)) cells.table(content, row, column);
    else cells.cell(content, row, column);
  }
  const { links, comments: notes, tables } = cells, { comments = [] } = sheet;
  const merges = [...(sheet.merges ?? []), ...cells.merges],
    noteId = freeIds(comments.map(({ id: own }) => own));
  checkApart(sheet.name, [...merges, ...[...(sheet.tables ?? []), ...tables].map(({ range }) => range)]);
  return {
    cells,
    sheet: {
      ...plain,
      grid: cells.grid.build(),
      ...(merges.length && { merges }),
      ...(links.length && { links: [...(sheet.links ?? []), ...links] }),
      ...(notes.length && { comments: [...comments, ...notes.map((note) => ({ ...note, id: noteId(undefined) }))] }),
    },
  };
}

// Merged cells and tables have to lie beside each other: Excel repairs a file where they do not.
function checkApart(sheet: string, names: readonly string[]): void {
  const ranges = names.map((name) => parseRange(name) ?? noPlace(name)),
    index = new RangeIndex(ranges.map((range, value) => ({ range, value })));
  ranges.forEach((range, i) => {
    const other = index.in(range).find(({ value }) => value !== i);
    if (other) throw new RangeError(`On sheet '${sheet}' ${names[i]} and ${names[other.value]} lie over each other`);
  });
}

const isRows = (content: CellContent | NewTable | readonly RowContent[]): content is readonly RowContent[] =>
  Array.isArray(content);
const isTable = (content: CellContent | NewTable): content is NewTable =>
  typeof content === 'object' && content !== null && 'columns' in content;

function noPlace(text: string): never {
  throw new RangeError(`There is no '${text}'`);
}

// ---- places ----

const PART = /(?:(?:(?<!')'(?:[^']|'')*'|[^\s,'[\]!]+)!)?(?:[^\s,'[\]]*\[(?:[^[\]]|\[[^[\]]*\])*\]|[^\s,'[\]]+)/g;
const TABLE = /^([^[\]]+)(?:\[(?:([^[\]]+)|\[([^\]]+)\]:\[([^\]]+)\])\])?$/;

interface Places { readonly sheet: number; readonly ranges: readonly CellRange[] }

// The ranges of a text like 'B2:B9 D2:D9', 'Data!B2:B9' or 'Orders[Price]'. `header`: tables with theirs.
function placesOf({ sheets }: Workbook, text: string, own: number, header = false): Places {
  let sheet = own;
  const ranges = (text.match(PART) ?? noPlace(text)).map((part): CellRange => {
    const area = parseArea(part);
    if (area) {
      if (area.sheet?.sheet !== undefined) sheet = sheets.findIndex(({ name }) => sameName(name, area.sheet!.sheet!));
      return sheet < 0 ? noPlace(part) : rangeOf(area);
    }
    const [, name = '', column, first, last] = TABLE.exec(part) ?? [];
    for (const [i, { data, range, table }] of sheets.flatMap((one, i) => tablesOf(one).map((here) => [i, here] as const))) {
      if (!sameName(table.name, name)) continue;
      const at = (wanted: string): number => range.left + table.columns.findIndex((one) => sameName(one.name, wanted));
      const from = first ?? column,
        left = from === undefined ? range.left : at(from),
        right = from === undefined ? range.right : at(last ?? from);
      if (left < range.left || right < range.left) return noPlace(part);
      sheet = i;
      return { ...data, left, right, ...(header && { top: range.top }) };
    }
    return noPlace(part);
  });
  return { sheet, ranges };
}

const ownRanges = (workbook: Workbook, sheet: number, text: string): readonly CellRange[] => {
  const places = placesOf(workbook, text, sheet);
  return places.sheet === sheet ? places.ranges : noPlace(text);
};
const fixed = ({ sheets }: Workbook, { sheet, ranges }: Places): string =>
  ranges.map((range) => areaName(areaOf(range, true, { sheet: sheets[sheet]!.name }))).join(',');

// ---- what belongs to cells ----

function conditionOf(
  workbook: Workbook, sheet: number,
  { ranges: text, rule, format, ...rest }: NewCondition,
  priority: number,
): ConditionalFormat {
  const ranges = ownRanges(workbook, sheet, text);
  return {
    priority,
    ...rest,
    ranges: rangesName(ranges),
    rule: typeof rule === 'function' ? rule(ranges[0]!.top + 1) : rule,
    ...(format && { format: internFormat(format) }),
  };
}

// The choices of a list that are written out: a formula for a validation of the type 'list'.
export { listOf };

const LONGEST_LIST = 255;

function validationOf(
  workbook: Workbook, sheet: number,
  { ranges, type, operator = 'between', formulas, list, error, prompt, allowBlank = true, ...rest }: NewValidation,
): Validation {
  const written = typeof list === 'string' ? fixed(workbook, placesOf(workbook, list, sheet)) : list && listOf(list);
  if (typeof list === 'object' && written!.length > LONGEST_LIST + 2) {
    throw new RangeError('This list is too long to be written out: put it into cells, and say where');
  }
  return {
    ...rest,
    ranges: rangesName(ownRanges(workbook, sheet, ranges)),
    type: type ?? (written === undefined ? 'any' : 'list'),
    ...(operator !== 'between' && { operator }),
    formulas: formulas ?? (written === undefined ? [] : [written]),
    ...(allowBlank && { allowBlank }),
    error: { show: true, ...error },
    ...(prompt && { prompt: { show: true, ...prompt } }),
  };
}

const CHART_SIZE = { width: 360, height: 216 };

function drawingOf(
  workbook: Workbook, sheet: number,
  { kind, data, at, title, byRow, change = (chart) => chart }: NewChart,
  name: string, id: string,
): SheetDrawing {
  const { sheet: source, ranges } = placesOf(workbook, data, sheet, true),
    { grid } = workbook.sheets[source]!,
    [place] = ownRanges(workbook, sheet, at);
  // A formula without a result yet still counts as a number, or as the date that its format makes of it.
  const value = (row: number, column: number): Scalar | undefined => {
    const cell = grid.cell(row, column);
    return isRichText(cell?.value) ? plainText(cell.value) : (cell?.value ?? (cell?.formula === undefined ? undefined : 0));
  };
  const found = chartSource(workbook, { sheet: source, ranges, kind, value, ...(byRow !== undefined && { byRow }) });
  if (!found.series.length) throw new RangeError(`There is nothing in '${data}' for a chart`);
  const { top, left, bottom, right } = place!,
    point = (row: number, column: number) => ({ cell: cellName(row, column), dx: 0, dy: 0 });
  return {
    anchor: { from: point(top, left), ...(top === bottom && left === right ? CHART_SIZE : { to: point(bottom + 1, right + 1) }) },
    drawing: {
      type: 'chart', id, name,
      chart: change(createChart(kind, found, title === undefined ? {} : { title })),
    },
  };
}

// ---- pivot tables ----

function withPivots(workbook: Workbook, given: readonly NewSheet[]): Workbook {
  given.forEach(({ pivots = [] }, index) => {
    for (const wanted of pivots) {
      const whole = workbook, { pivotCaches = {} } = whole;
      let pivot: PivotTable, caches = pivotCaches;
      if ('range' in wanted) pivot = wanted;
      else {
        const place = sourcePlace(whole, wanted.source, index) ?? noPlace(wanted.source);
        const next = freeIds(Object.keys(pivotCaches))(undefined), source = (): PivotData => readSource(whole, place);
        const { key, cache, fields, pivot: made } = makePivot(whole, wanted, place, source, next);
        pivot = { ...made, range: wanted.at };
        caches = { ...pivotCaches, [key]: { ...cache, fields } };
      }
      const sheets = whole.sheets.map((sheet, i) =>
        i === index ? { ...sheet, pivots: [...(sheet.pivots ?? []), pivot] } : sheet,
      );
      workbook = { ...whole, sheets, ...(caches !== pivotCaches && { pivotCaches: caches }) };
    }
  });
  return workbook;
}

// ---- pages ----

const MARGINS = { left: 50.4, right: 50.4, top: 54, bottom: 54, header: 21.6, footer: 21.6 }; // of Excel's new sheets since 2007

const pageOf = ({ paper = 'Letter', margins, header, footer, headerFooter, ...page }: NewPage): PageSetup => ({
  ...page,
  paper: typeof paper === 'number' ? paper : PAPERS[paper],
  margins: { ...MARGINS, ...margins },
  ...((header !== undefined || footer !== undefined || headerFooter) && {
    headerFooter: {
      ...(header !== undefined && { oddHeader: header }),
      ...(footer !== undefined && { oddFooter: footer }),
      ...headerFooter,
    },
  }),
});

// ---- names ----

function withNames(
  workbook: Workbook, given: readonly NewSheet[],
  ofCells: readonly SheetComposer['names'][],
  wanted: NonNullable<NewWorkbook['names']>,
): Workbook {
  const names: DefinedName[] = isListOfNames(wanted) ? [...wanted] : [];
  const add = (name: string, formula: string): void => {
    checkName({ ...workbook, names }, name);
    names.push({ name, formula });
  };
  ofCells.forEach((list, sheet) => {
    for (const { name, row, column } of list)
      add(name, fixed(workbook, { sheet, ranges: [{ top: row, left: column, bottom: row, right: column }] }));
  });
  if (!isListOfNames(wanted)) for (const [name, formula] of Object.entries(wanted)) add(name, nameFormula(workbook, formula));
  given.forEach(({ printArea, printTitles }, sheet) => {
    const { id } = workbook.sheets[sheet]!,
      own = (text: string): string => fixed(workbook, { sheet, ranges: ownRanges(workbook, sheet, text) });
    if (printArea !== undefined) names.push({ name: '_xlnm.Print_Area', sheet: id, formula: own(printArea) });
    if (printTitles !== undefined) names.push({ name: '_xlnm.Print_Titles', sheet: id, formula: own(printTitles) });
  });
  return names.length ? { ...workbook, names } : workbook;
}

const isListOfNames = (names: NonNullable<NewWorkbook['names']>): names is readonly DefinedName[] => Array.isArray(names);

// A place in a name is one that stays, whether it has a $ or not, and on the first sheet unless it says another.
function nameFormula(workbook: Workbook, formula: string): string {
  const area = parseArea(formula.replace(/^\s*=/, ''));
  return area && !area.sheet?.book ? fixed(workbook, placesOf(workbook, areaName(area), 0)) : formula.replace(/^\s*=/, '');
}
