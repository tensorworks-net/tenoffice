// From SpreadsheetML 2003, the XML that Excel 2002 and 2003 could save, and that many programs make because it is simple.
import type { DocumentProperties, ReadOptions } from '../../core/document/document.ts';
import { setEntry } from '../../core/entries.ts';
import { DocumentError } from '../../core/error.ts';
import { Allowance } from '../../core/limits.ts';
import { child, elements, parseXml, textContent, type XmlElement } from '../../core/package/xml.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { isRichText, richText } from '../../core/text/text.ts';
import { createSheet, createWorkbook } from '../create.ts';
import { toSerial } from '../formula/dates.ts';
import { malformed } from '../formula/readable.ts';
import { fromR1C1 } from '../formula/rewrite.ts';
import { type CellRange, GridBuilder, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type {
  CalculationSettings, Cell, CellComment, CellFormat, CellValue, ColumnInfo, DefinedName, ErrorCode, RowInfo, Sheet, SheetView,
  Workbook,
} from '../model.ts';
import { soundMerges } from '../edit/ranges.ts';
import { cellName, rangeName } from '../refs.ts';
import { widthsIn, type Widths } from '../widths.ts';
import { readFormula } from '../xlsx/formula.ts';
import { readConditions, readFilter, readPage, readProtection, readValidations, readView, rangesOfR1C1 } from './options.ts';
import { isTrue, readStyles, said } from './styles.ts';
import { cellFontsOf, noteCellFonts, withFonts } from '../fonts.ts';
import { PROPERTIES } from './tables.ts';
import { dataOf, readRich } from './text.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
const START = { row: 0, column: 0 };

export function readSpreadsheetml(data: Uint8Array | string, options: ReadOptions = {}): Workbook {
  const root = parseXml(data, { allowance: new Allowance('elements', options) });
  if (root.name !== 'ss:Workbook') throw new DocumentError('unsupported', 'There is no workbook in the file');
  const { styles, formats } = readStyles(root), widths = widthsIn({ styles }),
    settings = child(root, 'xvml:ExcelWorkbook'),
    option = (name: string): string | undefined => {
      const found = child(settings, `xvml:${name}`);
      return found && (textContent(found).trim() || 'True');
    };
  const date1904 = isTrue(option('Date1904')) ?? false,
    names: DefinedName[] = readNames(child(root, 'ss:Names')),
    sheets: Sheet[] = [];
  for (const element of elements(root, 'ss:Worksheet')) {
    const id = String(sheets.length + 1), reader = new SheetReader(formats, date1904, options, widths);
    sheets.push(reader.read(element, id));
    names.push(...readNames(child(element, 'ss:Names'), id));
  }
  if (!sheets.length) throw new DocumentError('damaged', 'The workbook has no sheets');
  const properties = readProperties(root),
    active = Math.min(sheets.length - 1, Math.max(0, Number(option('ActiveSheet') ?? 0) || 0)),
    structure = isTrue(option('ProtectStructure')),
    windows = isTrue(option('ProtectWindows'));
  const calculation: Mutable<CalculationSettings> = { ...(date1904 && { date1904 }) },
    most = Number(option('MaxIterations')),
    least = Number(option('MaxChange'));
  if (option('ManualCalculation') || option('Calculation') === 'ManualCalculation') calculation.mode = 'manual';
  else if (option('SemiAutomaticCalculation') || option('Calculation') === 'SemiAutomaticCalculation')
    calculation.mode = 'automaticExceptTables';
  if (option('Iteration')) calculation.iterate = true;
  if (most > 0) calculation.maxIterations = most;
  if (least > 0) calculation.maxChange = least;
  if (option('PrecisionAsDisplayed')) calculation.precisionAsDisplayed = true;
  const { view, ...activeSheet } = sheets[active]!, { selected: _, ...rest } = view ?? {}; // the active sheet is always selected
  sheets[active] = { ...activeSheet, ...(Object.keys(rest).length && { view: rest }) };
  return {
    ...createWorkbook(),
    sheets, styles,
    ...withFonts(noteCellFonts({}, cellFontsOf(formats.values(), styles))),
    properties, calculation,
    ...(active && { activeSheet: active }),
    ...((structure || windows) && { protection: { ...(structure && { structure }), ...(windows && { windows }) } }),
    names: names.filter(({ name, sheet }) => name !== '_xlnm._FilterDatabase' || !sheets.find(({ id }) => id === sheet)?.filter),
  };
}

const BUILTIN = /^(?:Print_Area|Print_Titles|_FilterDatabase|Criteria|Extract|Database|Consolidate_Area|Sheet_Title)$/;

function readNames(element: XmlElement | undefined, sheet?: string): DefinedName[] {
  return [...elements(element, 'ss:NamedRange')].map((range) => {
    const name = said(range, 'Name') ?? '', hidden = isTrue(said(range, 'Hidden'));
    return {
      name: BUILTIN.test(name) ? `_xlnm.${name}` : name,
      formula: fromR1C1((said(range, 'RefersTo') ?? '').replace(/^=/, ''), START),
      ...(sheet !== undefined && { sheet }),
      ...(hidden && { hidden }),
    };
  });
}

function readProperties(root: XmlElement): DocumentProperties {
  const properties: Record<string, unknown> = {}, custom: Record<string, string | number | boolean> = {};
  for (const element of elements(child(root, 'o:DocumentProperties'))) {
    const name = PROPERTIES[element.name.slice(2) as keyof typeof PROPERTIES], text = textContent(element).trim();
    if (name && text) properties[name] = text;
  }
  for (const element of elements(child(root, 'o:CustomDocumentProperties'))) {
    const type = Object.entries(element.attributes).find(([key]) => key.endsWith(':dt') && !key.startsWith('xmlns:'))?.[1],
      text = textContent(element),
      name = element.name
        .slice(element.name.indexOf(':') + 1)
        .replace(/_x([0-9A-Fa-f]{4})_/g, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)));
    setEntry(
      custom, name,
      type === 'boolean'
        ? /^(?:1|true)$/i.test(text)
        : (type === 'float' || type === 'integer') && Number.isFinite(Number(text))
          ? Number(text)
          : text,
    );
  }
  return { ...properties, ...(Object.keys(custom).length && { custom }) };
}

const MOST_COVERED = 20_000; // cells under a merged one that get its look

class SheetReader {
  readonly #formats: ReadonlyMap<string, CellFormat>;
  readonly #date1904: boolean;
  readonly #options: ReadOptions;
  readonly #grid = new GridBuilder();
  readonly #merges: string[] = [];
  readonly #covered: (readonly [CellRange, CellFormat])[] = [];
  readonly #links: { readonly range: string; readonly link: Hyperlink }[] = [];
  readonly #comments: CellComment[] = [];
  readonly #widths: Widths;

  constructor(formats: ReadonlyMap<string, CellFormat>, date1904: boolean, options: ReadOptions, widths: Widths) {
    this.#widths = widths;
    this.#formats = formats;
    this.#date1904 = date1904;
    this.#options = options;
  }

  read(element: XmlElement, id: string): Sheet {
    const name = said(element, 'Name') ?? `Sheet${id}`,
      table = child(element, 'ss:Table'),
      options = child(element, 'xvml:WorksheetOptions');
    this.#table(table);
    this.#cover();
    const { view, state, tabColor } = readView(options),
      rtl = isTrue(said(element, 'RightToLeft')) || view.rtl,
      page = readPage(element, options),
      protection = readProtection(options, isTrue(said(element, 'Protected')));
    const full: SheetView = { ...view, ...(rtl && { rtl }) },
      conditions = readConditions(element),
      validations = readValidations(element),
      filter = readFilter(element);
    const height = Number(said(table, 'DefaultRowHeight')),
      width = Number(said(table, 'DefaultColumnWidth')),
      defaults = { ...(height > 0 && { rowHeight: height }), ...(width > 0 && { columnWidth: this.#widths.toWidth(width) }) };
    return createSheet(name, id, this.#grid.build(), {
      ...(state && { state }),
      ...(tabColor && { tabColor }),
      ...(Object.keys(defaults).length && { defaults }),
      ...(Object.keys(full).length && { view: full }),
      ...(this.#merges.length && { merges: soundMerges(this.#merges) }),
      ...(conditions.length && { conditions }),
      ...(validations.length && { validations }),
      ...(filter && { filter }),
      ...(this.#links.length && { links: this.#links }),
      ...(this.#comments.length && { comments: this.#comments }),
      ...(protection && { protection }),
      ...(page && { page }),
    });
  }

  #table(table: XmlElement | undefined): void {
    const top = Math.max(0, Number(said(table, 'TopCell') ?? 1) - 1 || 0),
      left = Math.max(0, Number(said(table, 'LeftCell') ?? 1) - 1 || 0),
      usual = this.#format(table);
    let row = top, column = left, lost = 0;
    if (usual) this.#grid.columns(0, MAX_COLUMNS, { format: usual });
    for (const element of elements(table)) {
      if (element.name === 'ss:Column') {
        column = placeOf(element, column, left);
        const count = 1 + countOf(element, 'Span'),
          width = Number(said(element, 'Width')),
          format = this.#format(element) ?? usual,
          hidden = isTrue(said(element, 'Hidden'));
        const info: ColumnInfo = {
          ...(width > 0 && {
            width: this.#widths.toWidth(width),
            ...(isTrue(said(element, 'AutoFitWidth')) !== true && { custom: true }),
          }),
          ...((hidden || width === 0) && { hidden: true }),
          ...(format && { format }),
        };
        if (Object.keys(info).length && column < MAX_COLUMNS) this.#grid.columns(column, count, info);
        column += count;
      } else if (element.name === 'ss:Row') {
        row = placeOf(element, row, top);
        const count = 1 + countOf(element, 'Span'),
          height = Number(said(element, 'Height')),
          format = this.#format(element),
          hidden = isTrue(said(element, 'Hidden'));
        const info: RowInfo = {
          ...(height > 0 && { height, ...(isTrue(said(element, 'AutoFitHeight')) === false && { custom: true }) }),
          ...((hidden || height === 0) && { hidden: true }),
          ...(format && { format }),
        };
        if (row >= MAX_ROWS) lost++;
        else {
          if (Object.keys(info).length) this.#grid.rows(row, count, info);
          this.#row(element, row, left);
        }
        row += count;
      }
    }
    if (lost) this.#options.onWarning?.({ message: `${lost} rows are beyond the last a sheet can have` });
  }

  #row(element: XmlElement, row: number, left: number): void {
    let column = left;
    for (const cell of elements(element, 'ss:Cell')) {
      column = placeOf(cell, column, left);
      const across = countOf(cell, 'MergeAcross'), down = countOf(cell, 'MergeDown');
      if (column < MAX_COLUMNS) {
        const format = this.#format(cell),
          range = {
            top: row, left: column,
            bottom: Math.min(MAX_ROWS - 1, row + down),
            right: Math.min(MAX_COLUMNS - 1, column + across),
          },
          content = this.#content(cell, row, column);
        this.#grid.cell(row, column, {
          ...content,
          ...(format ? { format } : Object.keys(content).length ? {} : { format: this.#formats.get('Default') ?? {} }),
        });
        if (across || down) {
          this.#merges.push(rangeName(range));
          if (format && (across + 1) * (down + 1) <= MOST_COVERED) this.#covered.push([range, format]);
        }
        this.#attached(cell, row, column);
      }
      column += 1 + across;
    }
  }

  // A merged cell has one look here. In a workbook the lines around it are those of the cells at its edges.
  #cover(): void {
    for (const [{ top, left, bottom, right }, format] of this.#covered)
      for (let row = top; row <= bottom; row++)
        for (let column = left; column <= right; column++)
          if (!this.#grid.has(row, column)) this.#grid.cell(row, column, { format });
  }

  #content(cell: XmlElement, row: number, column: number): Cell {
    const data = dataOf(cell),
      source = said(cell, 'Formula'),
      value = data && (this.#value(data) ?? (source !== undefined && said(data, 'Type') === 'String' ? '' : undefined)),
      area = said(cell, 'ArrayRange');
    const formula =
        source === undefined ? undefined : readFormula(fromR1C1(source.replace(/^(?:of:|msoxl:)?=/, ''), { row, column })),
      array = area === undefined ? undefined : rangesOfR1C1(area, { row, column });
    // rhbz#1390776. Excel 2021 keeps cached numeric, date, Boolean and error
    // values for a broken formula. A formula's text cache is discarded.
    if (formula && malformed(formula)) {
      this.#options.onWarning?.({ message: 'Excel ignores this malformed SpreadsheetML formula', where: cellName(row, column) });
      return value !== undefined && typeof value !== 'string' && !isRichText(value) ? { value } : {};
    }
    return {
      ...(value !== undefined && { value }),
      ...(formula !== undefined && formula !== '' && { formula }),
      ...(array && { array }),
    };
  }

  #value(data: XmlElement): CellValue | undefined {
    const type = said(data, 'Type') ?? 'String', text = readRich(data);
    if (type === 'String' || typeof text !== 'string') return text === '' ? undefined : text;
    const plain = text.trim();
    if (type === 'Boolean') return /^(?:1|true)$/i.test(plain);
    if (type === 'Error') return { error: plain as ErrorCode };
    const value = type === 'DateTime' ? serialOf(plain, this.#date1904) : plain === '' ? undefined : Number(plain);
    return value === undefined || Number.isNaN(value) ? (plain ? text : undefined) : value;
  }

  #attached(cell: XmlElement, row: number, column: number): void {
    const target = said(cell, 'HRef'),
      tooltip = cell.attributes['xvml:HRefScreenTip'],
      comment = child(cell, 'ss:Comment'),
      place = cellName(row, column);
    if (target)
      this.#links.push({
        range: place,
        link: { ...(target.startsWith('#') ? { anchor: target.slice(1) } : { url: target }), ...(tooltip && { tooltip }) },
      });
    if (!comment) return;
    const author = said(comment, 'Author'),
      data = dataOf(comment),
      text = data ? readRich(data) : '',
      visible = isTrue(said(comment, 'ShowAlways'));
    this.#comments.push({
      id: String(this.#comments.length + 1),
      cell: place,
      ...(author && { author }),
      text: isRichText(text) ? text : richText(text),
      ...(visible && { visible }),
    });
  }

  #format(element: XmlElement | undefined): CellFormat | undefined {
    const format = this.#formats.get(said(element, 'StyleID') ?? '');
    return format && Object.keys(format).length ? format : undefined;
  }
}

// How many more there are of it, behind the first.
const countOf = (element: XmlElement, name: string): number => Math.max(0, Math.floor(Number(said(element, name) ?? 0)) || 0);

function placeOf(element: XmlElement, usual: number, start: number): number {
  const index = Number(said(element, 'Index'));
  return index >= 1 ? Math.max(usual, start + Math.floor(index) - 1) : usual; // never backwards
}

// '2008-01-04T11:51:36.500'
function serialOf(text: string, date1904: boolean): number | undefined {
  const [, year, month, day, hour = 0, minute = 0, second = 0] =
    /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d(?:\.\d+)?))?)?/.exec(text) ?? [];
  if (!year) return undefined;
  const time = (Number(hour) * 3600 + Number(minute) * 60 + Number(second)) / 86_400;
  if (year === '1899' && month === '12' && day === '31') return time; // a time without a date
  return toSerial(Number(year), Number(month), Number(day), date1904) + time;
}
