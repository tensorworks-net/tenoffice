// A workbook. Cells are in a grid of their own (grid.ts); everything else is plain data. Rows and columns count from 0.
// Places in sheets are written as text wherever they are stored ('B2:C9', 'Data!$A$1', formulas), because they are what
// moves when rows and columns come and go: shift.ts says where they all are (`REFERENCES`), and shifts them.
// In a workbook that is being edited with others, such a place reads '#REF!' as long as all its cells are deleted.
import type { Color } from '../core/color.ts';
import type { OfficeDocument } from '../core/document/document.ts';
import type { Drawing, ImageFill } from '../core/drawing/model.ts';
import type { Theme } from '../core/drawing/theme.ts';
import type { CharacterProps, Hyperlink } from '../core/text/properties.ts';
import type { RichText } from '../core/text/text.ts';
import type { Grid } from './grid.ts';

export interface Workbook extends OfficeDocument {
  readonly kind: 'sheets';
  readonly sheets: readonly Sheet[];
  readonly names: readonly DefinedName[];
  readonly styles: Readonly<Record<string, NamedStyle>>;      // 'Normal', 'Heading 1'…
  readonly differentials?: readonly CellFormat[];             // only for writing back what refers to them by number
  readonly tableStyles?: Readonly<Record<string, TableStyle>>;
  readonly defaultTableStyle?: string;
  readonly theme: Theme;
  readonly palette?: readonly string[];    // 'RRGGBB' for indexed colors, when it is not the usual one
  readonly calculation: CalculationSettings;
  readonly externals?: readonly ExternalBook[];               // what [1], [2]… in formulas mean
  readonly pivotCaches?: Readonly<Record<string, PivotCache>>;
  readonly people?: Readonly<Record<string, string>>;         // authors of threaded comments
  readonly activeSheet?: number;
  readonly columnUnit?: number;            // points that a character of a column's width is, where files state lengths (ODF). Absent: a digit of the default font
  readonly dialect?: 'opendocument';       // whose rules it follows where the file does not say. There, line breaks in cells are seen
                                           // without wrapping too, and in conditions a truth value is 0 or 1. Absent: Excel's
  readonly protection?: { readonly structure?: boolean; readonly windows?: boolean; readonly extra?: string };
  readonly extra?: string;
}

export interface CalculationSettings {
  readonly date1904?: boolean;
  readonly compatibilityVersion?: number; // Excel version 2 counts Unicode code points in text functions
  readonly warnBelowVersion?: number;      // minimum compatibility version Excel should open without a warning
  readonly mode?: 'automatic' | 'automaticExceptTables' | 'manual';
  readonly iterate?: boolean;
  readonly maxIterations?: number;
  readonly maxChange?: number;
  readonly precisionAsDisplayed?: boolean;
  readonly decimals?: number;              // that numbers show at most in the format General, as OpenDocument files say. Absent: as many as there is room for
  readonly fullOnLoad?: boolean;
}

// ---- cells ----

// The errors a cell can hold, as they are written.
export type ErrorCode = '#NULL!' | '#DIV/0!' | '#VALUE!' | '#REF!' | '#NAME?' | '#NUM!' | '#N/A' | '#GETTING_DATA' | '#SPILL!' | '#CALC!' | '#FIELD!' | '#BLOCKED!' | '#CONNECT!' | '#BUSY!' | '#UNKNOWN!' | '#TIMEOUT!' | '#PYTHON!';
export interface CellError { readonly error: ErrorCode }

export type Scalar = number | string | boolean | CellError;   // dates are numbers with a date format
export type CellValue = Scalar | RichText;

export interface Cell {
  readonly value?: CellValue;              // with a formula: its result as the file had it
  readonly formula?: string;               // without the '=', in English and A1 notation: 'SUM(A1:B2)'
  readonly array?: string;                 // the range an array formula fills; this is its first cell
  readonly dynamic?: boolean;              // it spills as far as it needs, instead of being fixed to `array`
  readonly table?: DataTable;              // a what-if table's cell
  readonly format?: CellFormat;
  readonly picture?: CellPicture;          // is the value; programs that know no such cells find #VALUE! in `value`
  readonly phonetic?: boolean;
  readonly extra?: string;
}

// A picture placed in a cell, or what IMAGE() got when it was last calculated.
export interface CellPicture {
  readonly media: string;
  readonly text?: string;                  // that says what is to be seen
  // Fitted into the cell as a whole if absent; its shape is kept except for 'fill', and a size, in points, may go beyond the cell.
  readonly size?: 'fill' | 'original' | { readonly width: number; readonly height: number };
}

export interface DataTable {
  readonly range: string;
  readonly rowInput?: string;
  readonly columnInput?: string;
}

// Formats are shared: cells that look alike hold the same object, made by `internFormat` (format.ts).
export interface CellFormat {
  readonly style?: string;                 // the named style it started from; what is set here overrides that
  readonly number?: string;                // the format code: '0.00', 'yyyy-mm-dd'. Absent: General
  readonly font?: CellFont;
  readonly fill?: CellFill;
  readonly borders?: CellBorders;
  readonly align?: CellAlign;
  readonly locked?: boolean;               // when the sheet is protected. Default true
  readonly formulaHidden?: boolean;
  readonly quotePrefix?: boolean;          // typed with a leading ', so it is text
  readonly pivotButton?: boolean;
  readonly checkbox?: boolean;             // TRUE and FALSE are shown as a box to tick
}
export type CellFont = Pick<CharacterProps, 'font' | 'size' | 'bold' | 'italic' | 'underline' | 'strike' | 'color' | 'script' | 'shadow'>
  & { readonly outline?: boolean; readonly scheme?: 'major' | 'minor'; readonly family?: number; readonly charset?: number; readonly accounting?: boolean }; // accounting: underlines as wide as the cell
export type CellFill =
  | { readonly type: 'pattern'; readonly pattern: string; readonly color?: Color; readonly background?: Color } // 'solid' shows `color`
  | { readonly type: 'gradient'; readonly angle?: number; readonly box?: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number }; readonly stops: readonly { readonly at: number; readonly color: Color }[] };
export interface CellBorder {
  readonly style: 'none' | 'thin' | 'medium' | 'dashed' | 'dotted' | 'thick' | 'double' | 'hair' | 'mediumDashed' | 'dashDot' | 'mediumDashDot' | 'dashDotDot' | 'mediumDashDotDot' | 'slantDashDot';
  readonly color?: Color;
  readonly solid?: boolean;                // a hair line without gaps, as ODF has it
}
export interface CellBorders {
  readonly left?: CellBorder;
  readonly right?: CellBorder;
  readonly top?: CellBorder;
  readonly bottom?: CellBorder;
  readonly diagonal?: CellBorder;
  readonly diagonalUp?: boolean;
  readonly diagonalDown?: boolean;
  readonly insideHorizontal?: CellBorder;  // in table styles
  readonly insideVertical?: CellBorder;
}
export interface CellAlign {
  readonly horizontal?: 'general' | 'left' | 'center' | 'right' | 'fill' | 'justify' | 'centerContinuous' | 'distributed';
  readonly vertical?: 'top' | 'center' | 'bottom' | 'justify' | 'distributed';
  readonly wrap?: boolean;
  readonly shrink?: boolean;
  readonly rotation?: number | 'stacked';  // degrees, -90 to 90, counterclockwise is positive
  readonly indent?: number;
  readonly padding?: number;               // points between the edges and the text, as OpenDocument has it. Absent: what is usual
  readonly readingOrder?: 'context' | 'ltr' | 'rtl';
  readonly justifyLastLine?: boolean;
}
export interface NamedStyle {
  readonly format: CellFormat;
  readonly builtin?: number;
  readonly level?: number;
  readonly hidden?: boolean;
  readonly custom?: boolean;
  readonly applies?: readonly ('number' | 'font' | 'fill' | 'borders' | 'align' | 'protection')[]; // absent: all
}

export interface RowInfo {
  readonly height?: number;                // absent: the sheet's default, or as the content needs
  readonly custom?: boolean;               // set by hand: does not follow the content
  readonly hidden?: boolean;
  readonly level?: number;                 // of the outline
  readonly collapsed?: boolean;
  readonly thickTop?: boolean;             // has a border there that takes room: more than the text needs, a pixel for each
  readonly thickBottom?: boolean;
  readonly format?: CellFormat;            // for cells that are not there
}
export interface ColumnInfo {
  readonly width?: number;                 // in characters of the default font, as files have it
  readonly custom?: boolean;
  readonly bestFit?: boolean;
  readonly hidden?: boolean;
  readonly level?: number;
  readonly collapsed?: boolean;
  readonly format?: CellFormat;
}

// ---- sheets ----

// Of rows and columns that say nothing.
export interface SheetDefaults {
  readonly rowHeight?: number;             // points
  readonly heightFromColumns?: boolean;    // in xls the fonts of columns count even for rows missing from the file
  // Somebody chose `rowHeight`: rows have it whatever is in them, but if one row has a height of its own, only those of which the
  // grid says nothing. Otherwise it is what the default font took where the file was written, and Excel measures that again.
  readonly custom?: boolean;
  readonly columnWidth?: number;
  readonly baseColumnWidth?: number;
  readonly zeroHeight?: boolean;           // rows are hidden unless present in the grid, even with just `hidden: false`
}

export interface Sheet {
  readonly id: string;                     // stays when the sheet is renamed or moved
  readonly name: string;
  readonly type?: 'worksheet' | 'chartsheet' | 'dialog' | 'macro';
  readonly state?: 'visible' | 'hidden' | 'veryHidden';
  readonly tabColor?: Color;
  readonly grid: Grid;
  readonly defaults?: SheetDefaults;
  readonly view?: SheetView;
  readonly otherViews?: string;
  readonly merges?: readonly string[];     // ranges
  readonly conditions?: readonly ConditionalFormat[];
  readonly validations?: readonly Validation[];
  readonly filter?: AutoFilter;
  readonly sort?: SortState;
  readonly tables?: readonly SheetTable[];
  readonly links?: readonly { readonly range: string; readonly link: Hyperlink; readonly text?: string }[];
  readonly comments?: readonly CellComment[];
  readonly drawings?: readonly SheetDrawing[];
  readonly sparklines?: readonly SparklineGroup[];
  readonly pivots?: readonly PivotTable[];
  readonly slicers?: string;
  readonly outline?: { readonly summaryBelow?: boolean; readonly summaryRight?: boolean };
  readonly protection?: { readonly allowed: readonly string[]; readonly extra?: string }; // 'sort', 'formatCells'…: what can still be done
  readonly protectedRanges?: readonly { readonly name: string; readonly ranges: string; readonly extra?: string }[];
  readonly ignoredErrors?: readonly { readonly ranges: string; readonly kinds: readonly string[] }[];
  readonly page?: PageSetup;
  readonly background?: string;            // id of the media
  readonly code?: string;                  // the name of its macro module
  readonly extra?: string;
}

export interface SheetView {
  readonly mode?: 'normal' | 'pageLayout' | 'pageBreaks';
  readonly gridLines?: boolean;            // default true, as the headings
  readonly headings?: boolean;
  readonly zeros?: boolean;
  readonly formulas?: boolean;             // shows formulas instead of results
  readonly rtl?: boolean;
  readonly zoom?: number;                  // 1 is normal
  readonly gridColor?: number;
  readonly frozenRows?: number;            // from the first of the sheet on, also if `topLeft` is a later one: those before it are out of reach
  readonly frozenColumns?: number;
  readonly split?: { readonly x?: number; readonly y?: number };   // in points; instead of frozen
  readonly topLeft?: string;               // cell
  readonly paneTopLeft?: string;           // cell, of the part that scrolls
  readonly active?: string;                // cell
  readonly selection?: string;             // ranges, separated by spaces
  readonly selected?: boolean;             // part of a group of selected sheets
}

export interface DefinedName {
  readonly name: string;
  readonly formula: string;                // 'Sheet1!$A$1:$B$2'
  readonly sheet?: string;                 // id of the sheet, if it is known only there
  readonly hidden?: boolean;
  readonly comment?: string;
  readonly macro?: boolean;
  readonly extra?: string;
}

export interface ConditionalFormat {
  readonly ranges: string;                 // separated by spaces. Relative places in formulas are from the first cell
  readonly priority: number;
  readonly stop?: boolean;
  readonly format?: CellFormat;
  readonly pivot?: boolean;
  readonly rule: ConditionalRule;
}
export type ConditionalRule =
  | { readonly type: 'cell'; readonly operator: Comparison; readonly formulas: readonly string[] }
  | { readonly type: 'formula'; readonly formulas: readonly string[] }
  | { readonly type: 'text'; readonly operator: 'contains' | 'notContains' | 'beginsWith' | 'endsWith'; readonly text: string; readonly formulas?: readonly string[] }
  | { readonly type: 'date'; readonly period: string; readonly formulas?: readonly string[] }
  | { readonly type: 'blanks' | 'noBlanks' | 'errors' | 'noErrors'; readonly formulas?: readonly string[] }
  | { readonly type: 'duplicates' | 'unique' }
  | { readonly type: 'top'; readonly rank: number; readonly percent?: boolean; readonly bottom?: boolean }
  | { readonly type: 'average'; readonly below?: boolean; readonly orEqual?: boolean; readonly deviations?: number }
  | { readonly type: 'scale'; readonly stops: readonly { readonly at: Threshold; readonly color: Color }[] }
  | DataBar
  | { readonly type: 'icons'; readonly set: string; readonly thresholds: readonly Threshold[]; readonly reverse?: boolean; readonly showValue?: boolean; readonly custom?: readonly { readonly set: string; readonly icon: number }[] };
export type Comparison = 'lessThan' | 'lessThanOrEqual' | 'equal' | 'notEqual' | 'greaterThanOrEqual' | 'greaterThan' | 'between' | 'notBetween';
export interface Threshold {
  readonly type: 'min' | 'max' | 'number' | 'percent' | 'percentile' | 'formula' | 'autoMin' | 'autoMax';
  readonly value?: string;                 // a number or a formula
  readonly exclusive?: boolean;            // above it, not from it
}
export interface DataBar {
  readonly type: 'bar';
  readonly min: Threshold;
  readonly max: Threshold;
  readonly color: Color;
  readonly showValue?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly gradient?: boolean;
  readonly border?: Color;
  readonly negative?: { readonly fill?: Color; readonly border?: Color };
  readonly axis?: { readonly position: 'automatic' | 'middle' | 'none'; readonly color?: Color };
  readonly direction?: 'context' | 'leftToRight' | 'rightToLeft';
}

export interface Validation {
  readonly ranges: string;
  readonly type: 'any' | 'whole' | 'decimal' | 'list' | 'date' | 'time' | 'textLength' | 'custom';
  readonly operator?: Comparison;
  readonly formulas: readonly string[];
  readonly allowBlank?: boolean;
  readonly dropdown?: boolean;             // default true
  // Neither is shown unless `show` says so: without it any value is taken.
  readonly error?: { readonly style?: 'stop' | 'warning' | 'information'; readonly title?: string; readonly message?: string; readonly show?: boolean };
  readonly prompt?: { readonly title?: string; readonly message?: string; readonly show?: boolean };
  readonly ime?: string;                   // how the keyboard is to behave: 'hiragana', 'off'…
}

export interface AutoFilter {
  readonly range: string;
  readonly columns?: Readonly<Record<number, FilterColumn>>; // by offset in the range
  readonly sort?: SortState;
}
export type FilterColumn = { readonly hiddenButton?: boolean } & (
  | { readonly type: 'none' }
  | { readonly type: 'values'; readonly values: readonly string[]; readonly blanks?: boolean; readonly dates?: readonly { readonly group: string; readonly year: number; readonly month?: number; readonly day?: number; readonly hour?: number; readonly minute?: number; readonly second?: number }[] }
  | { readonly type: 'custom'; readonly and?: boolean; readonly conditions: readonly { readonly operator: Comparison; readonly value: string }[] }
  | { readonly type: 'top'; readonly count: number; readonly percent?: boolean; readonly bottom?: boolean; readonly limit?: number }
  | { readonly type: 'dynamic'; readonly kind: string; readonly value?: number; readonly max?: number }
  | { readonly type: 'color'; readonly format?: CellFormat; readonly cellColor?: boolean }
  | { readonly type: 'icon'; readonly set: string; readonly icon?: number });
export interface SortState {
  readonly range: string;
  readonly caseSensitive?: boolean;
  readonly byColumn?: boolean;             // sorts columns, not rows
  readonly keys: readonly { readonly range: string; readonly descending?: boolean; readonly by?: 'value' | 'cellColor' | 'fontColor' | 'icon'; readonly custom?: string; readonly format?: CellFormat; readonly icon?: { readonly set: string; readonly id?: number } }[];
}

export interface SheetTable {
  readonly id: string;
  readonly name: string;                   // as formulas call it
  readonly range: string;                  // with the header and totals
  readonly header?: boolean;               // default true
  readonly totals?: boolean;
  readonly columns: readonly {
    readonly name: string;
    readonly formula?: string;             // of calculated columns
    readonly totalsFunction?: string;
    readonly totalsLabel?: string;
    readonly totalsFormula?: string;
    readonly formats?: { readonly header?: CellFormat; readonly data?: CellFormat; readonly totals?: CellFormat };
  }[];
  readonly filter?: AutoFilter;
  readonly sort?: SortState;
  readonly style?: { readonly name?: string; readonly firstColumn?: boolean; readonly lastColumn?: boolean; readonly rowStripes?: boolean; readonly columnStripes?: boolean };
  readonly comment?: string;
  readonly extra?: string;
}
export interface TableStyle {
  readonly table?: boolean;
  readonly pivot?: boolean;
  readonly parts: Readonly<Record<string, { readonly format?: CellFormat; readonly size?: number }>>; // 'wholeTable', 'headerRow', 'firstRowStripe'…
}

export interface CellComment {
  readonly id: string;
  readonly cell: string;
  readonly author?: string;
  readonly text: RichText;
  readonly date?: string;
  readonly threaded?: boolean;
  readonly parent?: string;
  readonly resolved?: boolean;
  readonly visible?: boolean;
  readonly box?: SheetAnchor;              // of a note's window
  readonly extra?: string;
}

export interface SheetDrawing {
  readonly anchor: SheetAnchor;
  readonly drawing: Drawing;
  readonly move?: 'twoCell' | 'oneCell' | 'absolute'; // with cells and sized with them, only moved, or neither
  readonly printed?: boolean;
  readonly macro?: string;                 // 'Refresh', 'Module1.Refresh', or of another workbook '[1]!Refresh'
  readonly control?: string;               // XML of a form control
  readonly image?: ImageFill;              // how a control or an embedded object looked last, for programs that cannot run it
  readonly slicer?: Slicer;                // the drawing is one
}

// Buttons, or a timeline, that filter a table or pivot tables: what it takes to show them. Files are written from what is
// kept in the drawing and the workbook.
export interface Slicer {
  readonly caption?: string;               // absent: no header
  readonly style?: string;                 // 'SlicerStyleLight1', 'TimeSlicerStyleLight1'…, or one of the workbook's `tableStyles`
  readonly columns?: number;
  readonly rowHeight?: number;             // points
  readonly first?: number;                 // of the rows of buttons that are in sight, from 0
  readonly locked?: boolean;               // cannot be moved or sized
  readonly cache?: string;                 // 'Slicer_City', a name as formulas have them: those with the same one filter as one
  readonly items: SlicerItems;
}
export type SlicerItems =
  // `table` is an id. Its filter says what is chosen
  | { readonly from: 'table'; readonly table: string; readonly column: number } & SlicerOrder
  | {
    readonly from: 'pivot';
    // `empty`: nothing is left of it by other filters. `value`: the item of the field, if that is not the text
    readonly list: readonly { readonly text: string; readonly value?: PivotValue; readonly chosen?: boolean; readonly empty?: boolean }[];
    readonly gone?: false;                 // without those that the data has no longer
    readonly cube?: string;                // XML of one of a cube, which is written as it was
  } & SlicedField & SlicerOrder
  | {
    readonly from: 'dates';
    readonly level: 'years' | 'quarters' | 'months' | 'days';
    readonly start: string;                // the first day there is and the one after the last, as 'yyyy-mm-dd'
    readonly end: string;
    readonly chosen?: { readonly start: string; readonly end: string }; // the first and the last one
    readonly scroll?: string;              // the day at the left edge
    readonly hides?: readonly ('selection' | 'level' | 'scrollbar')[];
  } & SlicedField;
interface SlicerOrder {
  readonly descending?: boolean;
  readonly listOrder?: false;              // days and months are texts like others
  readonly noData?: 'inPlace' | 'plain' | 'hidden'; // buttons of which other filters leave nothing. Absent: they are pale, and the last
}
// What pivot tables say of it is what counts: a slicer's `hidden` items, a timeline's filter 'dateBetween'.
interface SlicedField {
  readonly field?: string;                 // of the pivot tables' data
  readonly pivots?: readonly SlicedPivot[];
  readonly data?: string;                  // key in `pivotCaches`, for when there are no `pivots`
}
export interface SlicedPivot {
  readonly sheet: string;                  // its id
  readonly name: string;
}
export type SheetAnchor =
  | { readonly from: CellPoint; readonly to: CellPoint }
  | { readonly from: CellPoint; readonly width: number; readonly height: number }
  | { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
export interface CellPoint {
  readonly cell: string;
  readonly dx: number;                     // points into it
  readonly dy: number;
}

export interface SparklineGroup {
  readonly type: 'line' | 'column' | 'winLoss';
  readonly lines: readonly { readonly source: string; readonly cell: string }[];
  readonly dates?: string;
  readonly weight?: number;
  readonly colors?: Readonly<Partial<Record<'series' | 'negative' | 'axis' | 'markers' | 'first' | 'last' | 'high' | 'low', Color>>>;
  readonly show?: readonly ('markers' | 'high' | 'low' | 'first' | 'last' | 'negative' | 'axis' | 'hidden')[];
  readonly empty?: 'gap' | 'zero' | 'span';
  readonly rtl?: boolean;
  readonly min?: number | 'individual' | 'group';
  readonly max?: number | 'individual' | 'group';
}

export interface PageSetup {
  readonly paper?: number;                 // as files number them: 1 Letter, 9 A4
  readonly chartSize?: 'actual' | 'proportional' | 'full'; // how an XLS chart sheet fits the page (PrintSize)
  readonly width?: number;
  readonly height?: number;
  readonly landscape?: boolean;
  readonly scale?: number;                 // 1 is actual size
  readonly fitWidth?: number;              // pages; 0: as many as it takes
  readonly fitHeight?: number;
  readonly margins?: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number; readonly header: number; readonly footer: number };
  readonly headerFooter?: { readonly oddHeader?: string; readonly oddFooter?: string; readonly evenHeader?: string; readonly evenFooter?: string; readonly firstHeader?: string; readonly firstFooter?: string; readonly differentFirst?: boolean; readonly differentOddEven?: boolean; readonly alignWithMargins?: boolean; readonly scaleWithDocument?: boolean;
    readonly pictures?: Readonly<Record<string, HeaderPicture>> }; // what &G shows, by place: 'LH', 'CF', 'RHFIRST', 'LFEVEN'…
  readonly gridLines?: boolean;
  readonly headings?: boolean;
  readonly centerHorizontally?: boolean;
  readonly centerVertically?: boolean;
  readonly order?: 'downThenOver' | 'overThenDown';
  readonly rowBreaks?: readonly number[];  // a page starts at these rows
  readonly columnBreaks?: readonly number[];
  readonly blackAndWhite?: boolean;
  readonly draft?: boolean;
  readonly comments?: 'none' | 'atEnd' | 'asDisplayed';
  readonly errors?: 'displayed' | 'blank' | 'dash' | 'NA';
  readonly firstPage?: number;
  readonly skip?: boolean;                 // the sheet is not printed, which only ODF can say
  readonly dpi?: number;
  readonly copies?: number;
  readonly extra?: string;
}

export interface HeaderPicture {
  readonly media: string;
  readonly width: number;
  readonly height: number;
  readonly extra?: string;                 // XML of what else its file said: a title, how it is cropped, how pale it is
}

// Pivot tables are shown as their cells were last written, until somebody refreshes them: see pivots/. What the model does
// not know of them stays in `xml`.
export interface PivotTable {
  readonly name: string;
  readonly range: string;                  // without the filters above it
  readonly cache?: string;                 // key in `pivotCaches`
  // Places in the list of the cache's fields. -2 stands for the names of the `dataFields`, if there are several; if it is
  // in neither list, they are the last of the columns.
  readonly rowFields?: readonly number[];
  readonly columnFields?: readonly number[];
  readonly pageFields?: readonly number[];
  readonly dataFields?: readonly PivotDataField[];
  readonly fields?: Readonly<Record<string, PivotField>>; // by their names in the cache. Those that are not here are as Excel makes them
  readonly options?: PivotOptions;
  readonly body?: PivotBody;               // absent: it has never been worked out
  readonly style?: { readonly name?: string; readonly rowHeaders?: boolean; readonly columnHeaders?: boolean; readonly rowStripes?: boolean; readonly columnStripes?: boolean };
  readonly xml?: string;
}
export type PivotValue = Scalar | null;    // null: blank
export type PivotFunction = 'sum' | 'count' | 'average' | 'max' | 'min' | 'product' | 'countNums' | 'stdDev' | 'stdDevp' | 'var' | 'varp';
export interface PivotDataField {
  readonly name?: string;
  readonly field: number;
  readonly function?: string;              // a PivotFunction; default sum
  readonly number?: string;                // format code
  readonly showAs?: PivotShare;            // instead of the numbers themselves
}
export interface PivotShare {
  readonly as: 'difference' | 'percent' | 'percentDiff' | 'runTotal' | 'percentOfRow' | 'percentOfCol' | 'percentOfTotal' | 'index'
    | 'percentOfParentRow' | 'percentOfParentCol' | 'percentOfParent' | 'percentOfRunningTotal' | 'rankAscending' | 'rankDescending';
  readonly field?: number;                 // that it goes along, for those that need one
  readonly item?: PivotValue | { readonly step: 1 | -1 }; // that is compared with: a certain one, the next or the previous one
}
export interface PivotField {
  readonly caption?: string;
  readonly order?: readonly PivotValue[];  // of its items. Absent: ascending
  readonly sort?: 'ascending' | 'descending'; // they are kept in this order. Absent: new ones come last
  readonly sortBy?: number;                // the place in `dataFields` of the totals they are sorted by
  readonly hidden?: readonly PivotValue[];
  readonly hidesNew?: boolean;
  readonly sliced?: boolean;               // a slicer filters it: the hidden items count even if the field is in none of the lists
  readonly selected?: PivotValue;          // as a page field: the only item that is counted
  readonly collapsed?: readonly PivotValue[];
  readonly captions?: readonly (readonly [item: PivotValue, caption: string])[];
  readonly layout?: 'outline' | 'tabular'; // absent: compact
  readonly subtotals?: readonly PivotFunction[]; // absent: one, in the way of the data; empty: none
  readonly subtotalCaption?: string;
  readonly totalsBelow?: boolean;          // subtotals come after what they are of, also in the outline
  readonly blankLine?: boolean;            // after each item
  readonly showEmpty?: boolean;            // also items without data
  readonly repeat?: boolean;               // items are written in each of their rows
  readonly number?: string;                // format code of its items
  readonly filters?: readonly PivotFilter[];
}
// `type` is as in SpreadsheetML: 'captionContains', 'valueGreaterThan', 'dateBetween', 'lastMonth'; and 'count', 'percent' and
// 'sum' for the first so many.
export interface PivotFilter {
  readonly type: string;
  readonly values?: readonly (string | number)[];
  readonly data?: number;                  // the place in `dataFields` of the totals that are judged
  readonly bottom?: boolean;               // the last ones instead of the first
}
export interface PivotOptions {
  readonly totalRow?: false;
  readonly totalColumn?: false;
  readonly dataCaption?: string;           // 'Values'
  readonly rowCaption?: string;            // 'Row Labels'
  readonly columnCaption?: string;         // 'Column Labels'
  readonly totalCaption?: string;          // 'Grand Total'
  readonly empty?: string;                 // stands where there is no data
  readonly error?: string;                 // instead of errors
  readonly indent?: number;                // of each level in the compact layout. Default 1
  readonly classic?: boolean;              // the grid of older versions, into which fields are dragged
  readonly merged?: boolean;               // items are cells merged over all that they are for
  readonly headers?: false;                // the captions of the fields
  readonly dataLayout?: 'outline' | 'tabular'; // of the names of the data, where they stand like items of a field of rows
  readonly valuesRow?: boolean;            // there is a row for their caption even if they are all there is in the columns
  readonly pageWrap?: number;              // so many page fields under each other, then a new column begins
  readonly pagesAcross?: boolean;          // or beside each other, then a new row
  readonly hiddenCount?: boolean;          // totals are of the hidden items too
  readonly listOrder?: false;              // months and weekdays are sorted as any text
  readonly fitsColumns?: boolean;          // columns get as wide as what is in them whenever it is refreshed
}
// Where its numbers are, and what each of their rows and columns is of.
export interface PivotBody {
  readonly top: number;                    // rows above them
  readonly left: number;                   // columns before them
  readonly rows: readonly PivotLine[];
  readonly columns: readonly PivotLine[];
  readonly pages?: { readonly rows: number; readonly columns: number }; // of page fields
}
export interface PivotLine {
  readonly items?: readonly PivotValue[];  // of the fields, from the outermost on; less for a heading or a total
  readonly kind?: 'subtotal' | 'grand' | 'blank';
  readonly data?: number;                  // the place in `dataFields`, if the line is of one of several
  readonly function?: PivotFunction;       // of a subtotal that is not made as the data
}

export interface PivotCache {
  readonly source?: string;                // a range or a table's name
  readonly fields: readonly PivotCacheField[];
  readonly calculated?: readonly PivotCalculatedItem[]; // in the order they are worked out
  readonly xml?: string;
  readonly records?: string;               // XML
}
export interface PivotCacheField {
  readonly name: string;
  readonly items?: readonly PivotValue[];  // the different ones, if they are told apart; or the captions of groups
  readonly dates?: boolean;                // numbers among them are dates
  readonly number?: string;                // format code
  readonly formula?: string;               // it is worked out from the sums of other fields
  readonly group?: PivotGroup;
}
// An item that is not in the data: a formula with others of its field, 'Fruit[Apple] + Fruit[Pear]'.
export interface PivotCalculatedItem {
  readonly field: number;
  readonly item: PivotValue;
  readonly formula: string;
}
export type PivotGroup = { readonly of: number } & ( // a field, or itself
  | { readonly by: 'seconds' | 'minutes' | 'hours' | 'days' | 'months' | 'quarters' | 'years' | 'numbers'; readonly start?: number; readonly end?: number; readonly step?: number;
      readonly span?: readonly [start: number, end: number] } // where the groups began and ended when they were made: without a start or an end, where the data does
  | { readonly by: 'items'; readonly items: readonly number[] }); // for each item of the other field its place in `items`

export interface ExternalBook {
  readonly target?: string;
  readonly base?: 'xlStartup' | 'xlAlternateStartup' | 'xlLibrary'; // relative to this Excel folder instead of the document
  // Values as last seen. `lost`: it was not found the last time, and what is not among the cells is #REF!, not empty.
  readonly sheets: readonly { readonly name: string; readonly cells: Readonly<Record<string, Scalar>>; readonly lost?: boolean }[];
  readonly names?: readonly { readonly name: string; readonly formula?: string; readonly sheet?: string }[]; // `sheet`: the name of the only one it is for
  readonly kind?: 'book' | 'dde' | 'ole' | 'addin';
  readonly extra?: string;
}
