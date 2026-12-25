// What anyone may put into a workbook that is shared: what the model says, so that who works it out, paints it or writes it
// finds what they look for. Whether ranges and formulas can be read, or a style of that name is there, is for them to see.
import { chartsOf } from '../../core/edit/shapes/chart.ts';
import { DOCUMENT, MORE } from '../../core/edit/shapes/document.ts';
import { drawingsOf, EFFECTS, FILL, IMAGE, LINE, THEMED } from '../../core/edit/shapes/drawing.ts';
import {
  between, both, byType, either, fitsIn, listOf, NEVER, objectOf, oneOf, only, recordOf, TEXT, tupleOf, XML, type OfType, type Shape,
} from '../../core/edit/shapes/shape.ts';
import { charactersOf, COLOR, COUNT, FONT, LINK, NUMBER, paragraphsOf, textOf } from '../../core/edit/shapes/text.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type {
  AutoFilter, CalculationSettings, Cell, CellAlign, CellBorder, CellBorders, CellComment, CellError, CellFill, CellFont,
  CellFormat, CellPicture, CellPoint, ColumnInfo, ConditionalFormat, ConditionalRule, DataBar, DataTable, DefinedName,
  ExternalBook, FilterColumn, HeaderPicture, NamedStyle, PageSetup, PivotBody, PivotCache, PivotCacheField, PivotCalculatedItem,
  PivotDataField, PivotField, PivotFilter, PivotFunction, PivotGroup, PivotLine, PivotOptions, PivotShare, PivotTable,
  PivotValue, RowInfo, Scalar, Sheet, SheetAnchor, SheetDrawing, SheetTable, SheetView, Slicer, SlicerItems, SortState,
  SparklineGroup, TableStyle, Threshold, Validation, Workbook,
} from '../model.ts';

type At<T, K extends keyof T> = Exclude<T[K], undefined>;

const ANY = between(-Infinity, Infinity), INDEX = between(0, MAX_ROWS), TEXTS = listOf(TEXT), NUMBERS = listOf(INDEX);
const isIndex = (value: unknown, end: number): boolean => Number.isInteger(value) && between(0, end - 1).is(value);

const characters = charactersOf(FILL, LINE, EFFECTS), paragraphs = paragraphsOf(NEVER, NEVER);
const text = textOf(characters, paragraphs, NEVER), IN_TEXT = { characters, paragraphs, text };

// ---- cells ----

const BORDER = objectOf<CellBorder>({ style: TEXT }, { color: COLOR });
const BORDERS = objectOf<CellBorders>({}, {
  left: BORDER, right: BORDER, top: BORDER, bottom: BORDER, diagonal: BORDER, insideHorizontal: BORDER, insideVertical: BORDER,
});
const BOX = { left: NUMBER, right: NUMBER, top: NUMBER, bottom: NUMBER };
const CELL_FILL = byType<CellFill>({
  pattern: objectOf<OfType<CellFill, 'pattern'>>({ pattern: TEXT }, { color: COLOR, background: COLOR }),
  gradient: objectOf<OfType<CellFill, 'gradient'>>(
    { stops: listOf(objectOf<OfType<CellFill, 'gradient'>['stops'][number]>({ at: NUMBER, color: COLOR }, {})) },
    { angle: NUMBER, box: objectOf<At<OfType<CellFill, 'gradient'>, 'box'>>(BOX, {}) },
  ),
});
const FORMAT = objectOf<CellFormat>({}, {
  style: TEXT, number: TEXT, fill: CELL_FILL, borders: BORDERS,
  font: objectOf<CellFont>({}, {
    font: FONT, size: NUMBER, underline: TEXT, strike: TEXT, color: COLOR, script: TEXT, scheme: TEXT, family: NUMBER, charset: NUMBER,
  }),
  align: objectOf<CellAlign>({}, {
    horizontal: TEXT, vertical: TEXT, rotation: either(NUMBER, only('stacked')), indent: NUMBER, padding: NUMBER, readingOrder: TEXT,
  }),
});
const SCALAR: Shape<Scalar> = either(ANY, TEXT, only(true, false), objectOf<CellError>({ error: TEXT }, {}));
const SIZE = objectOf<{ width: number; height: number }>({ width: NUMBER, height: NUMBER }, {});
const CONTENT = objectOf<Omit<Cell, 'format'>>({}, {
  value: either(SCALAR, text), formula: TEXT, array: TEXT,
  table: objectOf<DataTable>({ range: TEXT }, { rowInput: TEXT, columnInput: TEXT }),
  picture: objectOf<CellPicture>({ media: TEXT }, { text: TEXT, size: either(only('fill', 'original'), SIZE) }), extra: XML,
});
const ROW = objectOf<RowInfo>({}, { height: NUMBER, level: COUNT, format: FORMAT });
const COLUMN = objectOf<ColumnInfo>({}, { width: NUMBER, level: COUNT, format: FORMAT });

// What cells are given in a grid that is there: their content as one value, and each property of their format.
export const fitsCell = (part: string, value: unknown): boolean =>
  (part === 'content' ? CONTENT.is(value) : FORMAT.at!(part)?.is(value) ?? true);

// The grid of a sheet that comes, as plain data.
const isStretch = (info: Shape<never>, end: number) => (value: unknown): boolean => {
  if (!Array.isArray(value) || value.length !== 3) return false;
  const [at, count, given] = value as unknown[];
  return isIndex(at, end) && isIndex(count, end + 1 - Number(at)) && count !== 0 && info.is(given);
};
const isCell = (value: unknown): boolean => Array.isArray(value) && value.length === 3 && isIndex(value[0], MAX_ROWS) &&
  isIndex(value[1], MAX_COLUMNS) && CONTENT.is(value[2]) && FORMAT.is((value[2] as Cell).format ?? {});
const GRID = objectOf<{ cells?: unknown; rows?: unknown; columns?: unknown }>({}, {
  cells: { is: (value) => Array.isArray(value) && value.every(isCell) },
  rows: { is: (value) => Array.isArray(value) && value.every(isStretch(ROW, MAX_ROWS)) },
  columns: { is: (value) => Array.isArray(value) && value.every(isStretch(COLUMN, MAX_COLUMNS)) },
});

// ---- what belongs to cells ----

const COMPARISON = TEXT, SORT_KEY = objectOf<SortState['keys'][number]>({ range: TEXT }, {
  by: TEXT, custom: TEXT, format: FORMAT, icon: objectOf<At<SortState['keys'][number], 'icon'>>({ set: TEXT }, { id: COUNT }),
});
const SORT = objectOf<SortState>({ range: TEXT, keys: listOf(SORT_KEY) }, {});

type Of<K> = OfType<FilterColumn, K>;
type DateGroup = At<Of<'values'>, 'dates'>[number];
const DATE_GROUP = objectOf<DateGroup>({ group: TEXT, year: NUMBER }, {
  month: NUMBER, day: NUMBER, hour: NUMBER, minute: NUMBER, second: NUMBER,
});
const FILTER = objectOf<AutoFilter>({ range: TEXT }, {
  sort: SORT,
  columns: recordOf(byType<FilterColumn>({
    none: objectOf<Of<'none'>>({}, {}), values: objectOf<Of<'values'>>({ values: TEXTS }, { dates: listOf(DATE_GROUP) }),
    custom: objectOf<Of<'custom'>>({
      conditions: listOf(objectOf<Of<'custom'>['conditions'][number]>({ operator: COMPARISON, value: TEXT }, {})),
    }, {}),
    top: objectOf<Of<'top'>>({ count: NUMBER }, { limit: ANY }), dynamic: objectOf<Of<'dynamic'>>({ kind: TEXT }, { value: ANY, max: ANY }),
    color: objectOf<Of<'color'>>({}, { format: FORMAT }), icon: objectOf<Of<'icon'>>({ set: TEXT }, { icon: COUNT }),
  })),
});

type TableColumn = SheetTable['columns'][number];
const TABLE = objectOf<SheetTable>({
  id: TEXT, name: TEXT, range: TEXT,
  columns: listOf(objectOf<TableColumn>({ name: TEXT }, {
    formula: TEXT, totalsFunction: TEXT, totalsLabel: TEXT, totalsFormula: TEXT,
    formats: objectOf<At<TableColumn, 'formats'>>({}, { header: FORMAT, data: FORMAT, totals: FORMAT }),
  })),
}, { filter: FILTER, sort: SORT, style: objectOf<At<SheetTable, 'style'>>({}, { name: TEXT }), comment: TEXT, extra: XML });

type Rule<K> = OfType<ConditionalRule, K>;
const THRESHOLD = objectOf<Threshold>({ type: TEXT }, { value: TEXT }), THRESHOLDS = listOf(THRESHOLD);
const FORMULAS = objectOf<{ formulas?: readonly string[] }>({}, { formulas: TEXTS }), NONE = objectOf<object>({}, {});
const RULE = byType<ConditionalRule>({
  cell: objectOf<Rule<'cell'>>({ operator: COMPARISON, formulas: TEXTS }, {}), formula: objectOf<Rule<'formula'>>({ formulas: TEXTS }, {}),
  text: objectOf<Rule<'text'>>({ operator: TEXT, text: TEXT }, { formulas: TEXTS }),
  date: objectOf<Rule<'date'>>({ period: TEXT }, { formulas: TEXTS }),
  blanks: FORMULAS, noBlanks: FORMULAS, errors: FORMULAS, noErrors: FORMULAS, duplicates: NONE, unique: NONE,
  top: objectOf<Rule<'top'>>({ rank: NUMBER }, {}), average: objectOf<Rule<'average'>>({}, { deviations: NUMBER }),
  scale: objectOf<Rule<'scale'>>({ stops: listOf(objectOf<Rule<'scale'>['stops'][number]>({ at: THRESHOLD, color: COLOR }, {})) }, {}),
  bar: objectOf<Omit<DataBar, 'type'>>({ min: THRESHOLD, max: THRESHOLD, color: COLOR }, {
    minLength: NUMBER, maxLength: NUMBER, border: COLOR, negative: objectOf<At<DataBar, 'negative'>>({}, { fill: COLOR, border: COLOR }),
    axis: objectOf<At<DataBar, 'axis'>>({ position: TEXT }, { color: COLOR }), direction: TEXT,
  }),
  icons: objectOf<Rule<'icons'>>({ set: TEXT, thresholds: THRESHOLDS }, {
    custom: listOf(objectOf<At<Rule<'icons'>, 'custom'>[number]>({ set: TEXT, icon: COUNT }, {})),
  }),
});
const CONDITION = objectOf<ConditionalFormat>({ ranges: TEXT, priority: NUMBER, rule: RULE }, { format: FORMAT });
const VALIDATION = objectOf<Validation>({ ranges: TEXT, type: TEXT, formulas: TEXTS }, {
  operator: COMPARISON, ime: TEXT, error: objectOf<At<Validation, 'error'>>({}, { style: TEXT, title: TEXT, message: TEXT }),
  prompt: objectOf<At<Validation, 'prompt'>>({}, { title: TEXT, message: TEXT }),
});

const POINT = objectOf<CellPoint>({ cell: TEXT, dx: NUMBER, dy: NUMBER }, {});
const ANCHOR: Shape<SheetAnchor> = either(
  objectOf<Extract<SheetAnchor, { to: unknown }>>({ from: POINT, to: POINT }, {}),
  objectOf<Extract<SheetAnchor, { from: unknown; width: unknown }>>({ from: POINT, width: NUMBER, height: NUMBER }, {}),
  objectOf<Extract<SheetAnchor, { x: unknown }>>({ x: NUMBER, y: NUMBER, width: NUMBER, height: NUMBER }, {}),
);
const COMMENT = objectOf<CellComment>({ id: TEXT, cell: TEXT, text }, { author: TEXT, date: TEXT, parent: TEXT, box: ANCHOR, extra: XML });
type Items<K> = Extract<SlicerItems, { from: K }>;
const PERIOD = { start: TEXT, end: TEXT };
const SLICER = objectOf<Slicer>({
  items: either(
    objectOf<Items<'table'>>({ from: only('table'), table: TEXT, column: COUNT }, {}),
    objectOf<Items<'pivot'>>({ from: only('pivot'), list: listOf(objectOf<Items<'pivot'>['list'][number]>({ text: TEXT }, {})) }, {}),
    objectOf<Items<'dates'>>({ from: only('dates'), level: TEXT, ...PERIOD }, {
      chosen: objectOf<At<Items<'dates'>, 'chosen'>>(PERIOD, {}), scroll: TEXT, hides: TEXTS,
    }),
  ),
}, { caption: TEXT, style: TEXT, columns: COUNT, rowHeight: NUMBER });
const DRAWING = objectOf<SheetDrawing>({ anchor: ANCHOR, drawing: drawingsOf(IN_TEXT, chartsOf(IN_TEXT)) }, {
  move: TEXT, macro: TEXT, control: XML, image: IMAGE, slicer: SLICER,
});
const LIMIT = either(ANY, only('individual', 'group'));
const SPARKLINES = objectOf<SparklineGroup>({
  type: TEXT, lines: listOf(objectOf<SparklineGroup['lines'][number]>({ source: TEXT, cell: TEXT }, {})),
}, { dates: TEXT, weight: NUMBER, colors: recordOf(COLOR), show: TEXTS, empty: TEXT, min: LIMIT, max: LIMIT });

// ---- pivot tables ----

const PIVOT_VALUE: Shape<PivotValue> = either(SCALAR, only(null)), PIVOT_VALUES = listOf(PIVOT_VALUE);
const FIELDS = listOf(either(COUNT, only(-2))); // -2 is the place of the values
const FUNCTION = only<PivotFunction>('sum', 'count', 'average', 'max', 'min', 'product', 'countNums', 'stdDev', 'stdDevp', 'var', 'varp');
const LINES = listOf(objectOf<PivotLine>({}, { items: PIVOT_VALUES, kind: TEXT, data: COUNT, function: FUNCTION }));
const PIVOT = objectOf<PivotTable>({ name: TEXT, range: TEXT }, {
  cache: TEXT, rowFields: FIELDS, columnFields: FIELDS, pageFields: FIELDS, xml: XML,
  dataFields: listOf(objectOf<PivotDataField>({ field: COUNT }, {
    name: TEXT, function: TEXT, number: TEXT,
    showAs: objectOf<PivotShare>({ as: TEXT }, {
      field: COUNT, item: either(PIVOT_VALUE, objectOf<{ step: 1 | -1 }>({ step: only(1, -1) }, {})),
    }),
  })),
  fields: recordOf(objectOf<PivotField>({}, {
    caption: TEXT, order: PIVOT_VALUES, sort: TEXT, sortBy: COUNT, hidden: PIVOT_VALUES, selected: PIVOT_VALUE, collapsed: PIVOT_VALUES,
    captions: listOf(tupleOf(PIVOT_VALUE, TEXT)), layout: TEXT, subtotals: listOf(FUNCTION), subtotalCaption: TEXT, number: TEXT,
    filters: listOf(objectOf<PivotFilter>({ type: TEXT }, { values: listOf(either(TEXT, ANY)), data: COUNT })),
  })),
  options: objectOf<PivotOptions>({}, {
    dataCaption: TEXT, rowCaption: TEXT, columnCaption: TEXT, totalCaption: TEXT, empty: TEXT, error: TEXT, indent: COUNT, dataLayout: TEXT,
    pageWrap: COUNT,
  }),
  body: objectOf<PivotBody>({ top: INDEX, left: INDEX, rows: LINES, columns: LINES }, {
    pages: objectOf<At<PivotBody, 'pages'>>({ rows: INDEX, columns: INDEX }, {}),
  }),
  style: objectOf<At<PivotTable, 'style'>>({}, { name: TEXT }),
});
const GROUP: Shape<PivotGroup> = both(objectOf<{ of: number }>({ of: COUNT }, {}), either(
  objectOf<Omit<Extract<PivotGroup, { items: unknown }>, 'of'>>({ by: only('items'), items: listOf(COUNT) }, {}),
  objectOf<Omit<Exclude<PivotGroup, { items: unknown }>, 'of'>>(
    { by: only('seconds', 'minutes', 'hours', 'days', 'months', 'quarters', 'years', 'numbers') },
    { start: ANY, end: ANY, step: ANY, span: tupleOf(ANY, ANY) },
  ),
));
const CACHE = objectOf<PivotCache>({
  fields: listOf(objectOf<PivotCacheField>({ name: TEXT }, { items: PIVOT_VALUES, number: TEXT, formula: TEXT, group: GROUP })),
}, {
  source: TEXT, xml: XML, records: TEXT,   // a whole file, with what files begin with
  calculated: listOf(objectOf<PivotCalculatedItem>({ field: COUNT, item: PIVOT_VALUE, formula: TEXT }, {})),
});

// ---- sheets and the workbook ----

const VIEW = objectOf<SheetView>({}, {
  mode: TEXT, zoom: NUMBER, gridColor: NUMBER, frozenRows: INDEX, frozenColumns: INDEX, topLeft: TEXT, paneTopLeft: TEXT, active: TEXT,
  selection: TEXT, split: objectOf<At<SheetView, 'split'>>({}, { x: NUMBER, y: NUMBER }),
});
const PAGE = objectOf<PageSetup>({}, {
  paper: NUMBER, width: NUMBER, height: NUMBER, scale: NUMBER, fitWidth: NUMBER, fitHeight: NUMBER, order: TEXT, rowBreaks: NUMBERS,
  columnBreaks: NUMBERS, comments: TEXT, errors: TEXT, firstPage: NUMBER, dpi: NUMBER, copies: NUMBER, extra: XML,
  margins: objectOf<At<PageSetup, 'margins'>>({ ...BOX, header: NUMBER, footer: NUMBER }, {}),
  headerFooter: objectOf<At<PageSetup, 'headerFooter'>>({}, {
    oddHeader: TEXT, oddFooter: TEXT, evenHeader: TEXT, evenFooter: TEXT, firstHeader: TEXT, firstFooter: TEXT,
    pictures: recordOf(objectOf<HeaderPicture>({ media: TEXT, width: NUMBER, height: NUMBER }, { extra: XML })),
  }),
});
const SHEET = objectOf<Sheet>({ id: TEXT, name: TEXT, grid: GRID as never }, {
  type: TEXT, state: TEXT, tabColor: COLOR, view: VIEW, otherViews: XML, merges: TEXTS, conditions: listOf(CONDITION), background: TEXT,
  defaults: objectOf<At<Sheet, 'defaults'>>({}, { rowHeight: NUMBER, columnWidth: NUMBER, baseColumnWidth: NUMBER }),
  code: TEXT, extra: XML,
  validations: listOf(VALIDATION), filter: FILTER, sort: SORT, tables: listOf(TABLE), comments: listOf(COMMENT), drawings: listOf(DRAWING),
  links: listOf(objectOf<At<Sheet, 'links'>[number]>({ range: TEXT, link: LINK }, { text: TEXT })), sparklines: listOf(SPARKLINES),
  pivots: listOf(PIVOT), slicers: XML, outline: objectOf<At<Sheet, 'outline'>>({}, {}), page: PAGE,
  protection: objectOf<At<Sheet, 'protection'>>({ allowed: TEXTS }, { extra: XML }),
  protectedRanges: listOf(objectOf<At<Sheet, 'protectedRanges'>[number]>({ name: TEXT, ranges: TEXT }, { extra: XML })),
  ignoredErrors: listOf(objectOf<At<Sheet, 'ignoredErrors'>[number]>({ ranges: TEXT, kinds: TEXTS }, {})),
});
// The list of sheets and the grid of one are never exchanged as a whole, once they are there: they have edits of their own.
// What is said of rows and columns is at `props` of either.
const LINES_IN = (info: Shape): Shape => ({ is: NEVER.is, at: (key) => (key === 'props' ? info : undefined) });
const EDITED: Shape = { is: NEVER.is, at: (key) => (key === 'rows' ? LINES_IN(ROW) : key === 'columns' ? LINES_IN(COLUMN) : NEVER) };
const ONE_SHEET: Shape = { is: (value) => value === undefined || SHEET.is(value), at: (key) => (key === 'grid' ? EDITED : SHEET.at!(key)) };
const SHEETS: Shape = { is: NEVER.is, at: (key) => (key === '*' ? ONE_SHEET : undefined) };

const CALCULATION = objectOf<CalculationSettings>({}, { mode: TEXT, maxIterations: NUMBER, maxChange: NUMBER });
const BOOK = objectOf<Omit<Workbook, 'kind'>>({
  ...DOCUMENT, sheets: SHEETS as never, theme: THEMED, calculation: CALCULATION,
  names: listOf(objectOf<DefinedName>({ name: TEXT, formula: TEXT }, { sheet: TEXT, comment: TEXT, extra: XML })),
  styles: recordOf(objectOf<NamedStyle>({ format: FORMAT }, { builtin: NUMBER, level: NUMBER, applies: TEXTS })),
}, {
  ...MORE, differentials: listOf(FORMAT), defaultTableStyle: TEXT, palette: TEXTS, people: recordOf(TEXT), activeSheet: COUNT,
  columnUnit: NUMBER,
  tableStyles: recordOf(objectOf<TableStyle>({
    parts: recordOf(objectOf<TableStyle['parts'][string]>({}, { format: FORMAT, size: NUMBER })),
  }, {})),
  externals: listOf(objectOf<ExternalBook>({
    sheets: listOf(objectOf<ExternalBook['sheets'][number]>({ name: TEXT, cells: recordOf(SCALAR) }, {})),
  }, {
    target: TEXT, kind: TEXT, extra: XML,
    names: listOf(objectOf<At<ExternalBook, 'names'>[number]>({ name: TEXT }, { formula: TEXT, sheet: TEXT })),
  })),
  pivotCaches: recordOf(CACHE), dialect: TEXT, protection: objectOf<At<Workbook, 'protection'>>({}, { extra: XML }), extra: XML,
});

export const fits = fitsIn(BOOK);
