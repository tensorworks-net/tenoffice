// Reads an OpenDocument spreadsheet. Rows go into the grids while the content is parsed, so that a million of them need no
// tree; all else is read from what is left when the last row is over.
import type { DataValue } from '../../core/chart/model.ts';
import { DocumentError, type ReadOptions } from '../../core/document/document.ts';
import { readOdfProperties } from '../../core/document/odf-properties.ts';
import { Allowance, limit } from '../../core/limits.ts';
import { append } from '../../core/lists.ts';
import { drawingIds, type OdfInput } from '../../core/odf/context.ts';
import { controlsIn } from '../../core/odf/controls.ts';
import { readFonts } from '../../core/odf/fonts.ts';
import { keepElement } from '../../core/odf/kept.ts';
import { OdfMediaReader } from '../../core/odf/media.ts';
import { OdfFile, type OdfPieces, onlyOnce } from '../../core/odf/package.ts';
import { keepParts, readConfiguration } from '../../core/odf/settings.ts';
import { OdfStyles } from '../../core/odf/styles.ts';
import { readShapeText } from '../../core/odf/text.ts';
import { readTheme } from '../../core/odf/theme.ts';
import { boolean, color, complexColor, integer, number, type Mutable } from '../../core/odf/values.ts';
import { child, elements, isElement, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CalculationSettings, CellComment, DefinedName, Sheet, SheetDrawing, SheetView, Workbook } from '../model.ts';
import { NORMAL } from '../format.ts';
import { GridBuilder } from '../grid.ts';
import { soundMerges } from '../edit/ranges.ts';
import { parseArea, rangeName, rangeOf, sameName } from '../refs.ts';
import { plainValue } from '../xlsx/strings.ts';
import { COLUMN_UNIT, LENGTHS } from '../widths.ts';
import { Books, EXTERNAL } from './books.ts';
import { readConditions, readMaps } from './conditions.ts';
import { readDatabases } from './databases.ts';
import { hasOwnLook, readComments, readPeople } from './comments.ts';
import { isDrawing, readSheetDrawing } from './drawings.ts';
import { FormatReader, sheetColor } from './formats.ts';
import { withTypedInputs } from './arguments.ts';
import { withLabels } from './labels.ts';
import { ALLOWED } from './losses.ts';
import { readNames, printNames, safeNames } from './names.ts';
import { PageReader } from './pages.ts';
import { withPivots } from './pivots.ts';
import { Places } from './places.ts';
import { SheetReader, type SheetsInput } from './read-sheet.ts';
import { readSparklines } from './sparklines.ts';
import { TextReader } from './texts.ts';
import { readValidation } from './validations.ts';
import { readViews } from './views.ts';

const HOLDERS: ReadonlySet<string> = new Set(['table:table-row-group', 'table:table-header-rows', 'table:table-rows']);

// Takes the rows of the tables of the workbook, and not those of tables in charts, in drawings or in changes.
class Rows implements OdfPieces {
  readonly #warn: SheetsInput['warn'];
  readonly #readers = new Map<XmlElement, SheetReader>();
  readonly #room: Allowance;
  #input: SheetsInput | undefined;

  constructor(warn: SheetsInput['warn'], options: ReadOptions) {
    this.#warn = warn;
    this.#room = new Allowance('cells', options);
  }

  isPiece(name: string, parents: readonly XmlElement[]): boolean {
    if (name !== 'table:table-row' || parents.length < 4 || parents[2]!.name !== 'office:spreadsheet' || parents[3]!.name !== 'table:table') return false;
    for (let i = 4; i < parents.length; i++) if (!HOLDERS.has(parents[i]!.name)) return false;
    return true;
  }

  take(row: XmlElement, parents: readonly XmlElement[], file: OdfFile): void {
    this.reader(parents[3]!, parents[2]!, file).row(row, parents);
  }

  reader(table: XmlElement, body: XmlElement, file: OdfFile): SheetReader {
    let reader = this.#readers.get(table);
    if (!reader) this.#readers.set(table, (reader = new SheetReader(table, this.input(file, body))));
    return reader;
  }

  input(file: OdfFile, body: XmlElement): SheetsInput {
    if (!this.#input) {
      const styles = OdfStyles.read(file).content;
      this.#input = { styles, formats: new FormatReader(styles), texts: new TextReader(styles), books: new Books(), date1904: isFrom1904(body), warn: this.#warn, budget: { cells: limit('repeated') }, room: this.#room };
    }
    return this.#input;
  }
}

const isFrom1904 = (body: XmlElement): boolean => child(body, 'table:calculation-settings', 'table:null-date')?.attributes['table:date-value']?.startsWith('1904-01-01') ?? false;

export async function read(data: Uint8Array, options: ReadOptions = {}): Promise<Workbook> {
  const warn = onlyOnce(options), rows = new Rows(warn, options), file = await OdfFile.open(data, options, rows);
  const body = child(file.section('content.xml', 'office:body'), 'office:spreadsheet') ?? (file.kind.startsWith('spreadsheet') ? xml('office:spreadsheet') : undefined);
  if (!body) throw new DocumentError('unsupported', 'There are no sheets in the file');
  return readWorkbook(file, body, rows, warn);
}

function readWorkbook(file: OdfFile, body: XmlElement, rows: Rows, warn: SheetsInput['warn']): Workbook {
  const input = rows.input(file, body), { formats, styles, texts, books } = input, { master } = OdfStyles.read(file), media = new OdfMediaReader();
  const pages = new PageReader(file.section('styles.xml', 'office:master-styles'), master, formats.styles[NORMAL]!.format.font), views = readViews(file), names: DefinedName[] = [], sheets: Mutable<Sheet>[] = [];
  const validations = new Map([...elements(child(body, 'table:content-validations'), 'table:content-validation')].map((element) => [element.attributes['table:name'] ?? '', element]));
  const tables = [...elements(body, 'table:table')], hasOwnConditions = tables.some((table) => child(table, 'calcext:conditional-formats'));
  const drawn: (() => void)[] = [];       // charts read cells of all sheets
  const drawing: OdfInput = {
    bareShapes: true,
    file, styles, media, warn, id: drawingIds(), text: readShapeText, cells: (formula) => valuesOf(formula, sheets),
  };

  for (const table of tables) {
    const { attributes } = table, reader = rows.reader(table, body, file), { grid, defaults } = reader.finish(), tableName = attributes['table:name'] ?? '';
    if (EXTERNAL.test(tableName)) {
      books.remember(tableName, grid);
      continue;
    }
    const id = `sheet${sheets.length + 1}`, name = tableName || `Sheet${sheets.length + 1}`, sheet: Mutable<Sheet> = { id, name, grid, defaults };
    const style = styles.find('table', attributes['table:style-name']), look = styles.attributes(style, 'style:table-properties'), [ownLook] = styles.properties(style, 'style:table-properties').slice(-1);
    if (look['table:display'] === 'false') sheet.state = 'hidden';
    const tab = complexColor(ownLook, 'loext:tab-complex-color') ?? color(look['tableooo:tab-color'] ?? look['table:tab-color']);
    if (tab) sheet.tabColor = sheetColor(tab);
    const view: SheetView = { ...views.of(name), ...(look['style:writing-mode']?.startsWith('rl') && { rtl: true }) };
    if (Object.keys(view).length) sheet.view = view;
    if (reader.merges.length) sheet.merges = soundMerges(reader.merges);
    const links = [...reader.links, ...[...reader.linked].flatMap(([style, cells]) => cells.ranges().map((range) => ({ range: rangeName(range), link: formats.link(style)! })))];
    if (links.length) sheet.links = links;
    const conditions = readConditions(table, formats);
    if (!hasOwnConditions) for (const [name, cells] of reader.conditions) append(conditions, readMaps(formats.maps(name)!, cells.ranges(), formats, conditions.length + 1));
    if (conditions.length) sheet.conditions = conditions;
    const checked = [...reader.validations].flatMap(([name, cells]) => { const element = validations.get(name); return element ? [readValidation(element, cells.ranges())] : []; });
    if (checked.length) sheet.validations = checked;
    const sparklines = readSparklines(table, sheetColor);
    if (sparklines.length) sheet.sparklines = sparklines;
    if (attributes['table:protected'] === 'true') sheet.protection = readProtection(table);
    const page = pages.read(style?.element.attributes['style:master-page-name'] ?? styles.chain(style).findLast(({ element }) => element.attributes['style:master-page-name'])?.element.attributes['style:master-page-name']), { rowBreaks, columnBreaks } = reader;
    const skip = attributes['table:print'] === 'false';
    if (page || rowBreaks.length || columnBreaks.length || skip) sheet.page = { ...page, ...(skip && { skip }), ...(rowBreaks.length && { rowBreaks }), ...(columnBreaks.length && { columnBreaks }) };
    const extra = readExtra(table, styles);
    if (extra) sheet.extra = extra;
    const printed = printNames(sheet, attributes['table:print-ranges'], reader.headerRows, reader.headerColumns);
    names.push(...readNames(table, books, sheet).filter(({ name }) => !printed.some((one) => sameName(one.name, name))), ...printed);

    drawn.push(() => {
      const places = new Places(sheet, LENGTHS), input: OdfInput = { ...drawing, controls: controlsIn(table) }, comments: CellComment[] = [], shapes: { readonly z: number; readonly shape: SheetDrawing }[] = [];
      const add = (element: XmlElement, cell?: { readonly row: number; readonly column: number }): void => {
        const shape = readSheetDrawing(element, input, places, cell);
        if (shape) shapes.push({ z: integer(element.attributes['draw:z-index']) ?? 0, shape });
      };
      for (const { element, row, column } of reader.held) {
        if (element.name === 'office:annotation' && hasOwnLook(element, input)) warn({ message: 'The windows of all comments are yellow; colors of their own are left out', where: 'office:annotation' });
        if (element.name === 'office:annotation') comments.push(...readComments(element, { row, column }, texts, places, `note${comments.length + 1}`));
        else add(element, { row, column });
      }
      for (const element of elements(child(table, 'table:shapes'))) if (isDrawing(element)) add(element);
      if (comments.length) sheet.comments = comments;
      // Those that are open are printed where they are
      if (!sheet.page?.comments && comments.some(({ visible }) => visible)) sheet.page = { ...sheet.page, comments: 'asDisplayed' };
      if (shapes.length) sheet.drawings = shapes.sort((a, b) => a.z - b.z).map(({ shape }) => shape);
    });
    sheets.push(sheet);
  }
  if (!sheets.length) sheets.push({ id: 'sheet1', name: 'Sheet1', grid: new GridBuilder().build() });
  for (const draw of drawn) draw();

  const text = (sheet: string, row: number, column: number): string => { const value = sheets.find(({ name }) => name === sheet)?.grid.cell(row, column)?.value; return value === undefined ? '' : typeof value === 'object' && 'error' in value ? value.error : String(plainValue(value)); };
  const databases = readDatabases(child(body, 'table:database-ranges'), sheets, text);
  for (const sheet of sheets) Object.assign(sheet, databases.sheets.get(sheet.name));
  const allNames = [...readNames(body, books), ...names, ...databases.names];

  if (child(body, 'table:tracked-changes')) warn({ message: 'The list of tracked changes is left out; the sheets are as they were last', where: 'table:tracked-changes' });
  const people = readPeople(child(body, 'loext:persons'));
  const { active } = views, activeSheet = sheets.findIndex(({ name }) => name === active), externals = books.result();
  const fonts = readFonts(styles.fonts, file, media), kept = keepParts(file, new Set(Object.values(media.media).map(({ name }) => name ?? '')), { 'office:declarations': readKept(body) });
  const book = safeNames({
    kind: 'sheets', sheets, names: allNames, columnUnit: COLUMN_UNIT, dialect: 'opendocument', styles: formats.styles, theme: readTheme(styles.default('loext:theme')), calculation: { ...readCalculation(child(body, 'table:calculation-settings'), styles.default('table-cell')), ...(readConfiguration(file).get('AutoCalculate') === false && { mode: 'manual' }) }, ...(fonts && { fonts }), media: media.media,
    properties: readOdfProperties(file.section('meta.xml', 'office:meta')), ...(externals.length && { externals }), ...(people && { people }), ...(activeSheet > 0 && { activeSheet }),
    ...(body.attributes['table:structure-protected'] === 'true' && { protection: { structure: true, ...keyOf(body) } }), ...(kept && { kept }),
  }, books);
  const labeled = withLabels(book, body, books.labels);
  const settings = child(body, 'table:calculation-settings')?.attributes;
  const wildcards = settings?.['table:use-wildcards'] === 'true';
  const regex = !wildcards && settings?.['table:use-regular-expressions'] !== 'false';
  const partial = settings?.['table:search-criteria-must-apply-to-whole-cell'] === 'false';
  const sensitive = settings?.['table:case-sensitive'] !== 'false';
  const typed = books.usesTypedInputs || books.emptyArrays.size || partial
    ? withTypedInputs(labeled, { regex, wildcards, partial, sensitive, emptyArrays: books.emptyArrays }) : labeled;
  return withPivots(typed, child(body, 'table:data-pilot-tables'));
}

// ---- parts of a sheet ----

function readProtection(table: XmlElement): NonNullable<Sheet['protection']> {
  const element = child(table, 'loext:table-protection') ?? child(table, 'table:table-protection');
  const said = (what: string): boolean | undefined => boolean(element?.attributes[`loext:${what}`] ?? element?.attributes[`table:${what}`]);
  return { allowed: Object.entries(ALLOWED).flatMap(([what, ours]) => (said(what) ?? (!element && what.startsWith('select')) ? [ours] : [])), ...keyOf(table) };
}

// What a password is checked by
function keyOf({ name, attributes }: XmlElement): { readonly extra?: string } {
  const key = Object.fromEntries(Object.entries(attributes).filter(([attribute]) => /:protection-key/.test(attribute)));
  return Object.keys(key).length ? { extra: serialize({ name, attributes: key, children: [] }) } : {};
}

// What has no place in the model: forms, whose controls are among the drawings, and where a linked sheet is from.
function readExtra(table: XmlElement, styles: OdfStyles): string | undefined {
  const parts = [...elements(table)].filter(({ name, children }) => name === 'table:table-source' || name === 'table:scenario' || (name === 'office:forms' && children.some(isElement)));
  return parts.length ? parts.map((element) => keepElement(element, styles)).join('') : undefined;
}

// ---- parts of the workbook ----

function readCalculation(element: XmlElement | undefined, usual: XmlElement | undefined): CalculationSettings {
  const { attributes = {} } = element ?? {}, iteration = child(element, 'table:iteration')?.attributes, result: Mutable<CalculationSettings> = {};
  if (child(element, 'table:null-date')?.attributes['table:date-value']?.startsWith('1904-01-01')) result.date1904 = true;
  if (iteration?.['table:status'] === 'enable') result.iterate = true;
  const steps = integer(iteration?.['table:steps']), change = number(iteration?.['table:maximum-difference']);
  if (steps !== undefined && steps !== 100) result.maxIterations = steps;
  if (change !== undefined && change !== 0.001) result.maxChange = change;
  if (attributes['table:precision-as-shown'] === 'true') result.precisionAsDisplayed = true;
  const decimals = integer(child(usual, 'style:table-cell-properties')?.attributes['style:decimal-places']);
  if (decimals !== undefined && decimals >= 0) result.decimals = decimals;
  return result;
}

// Elements of the spreadsheet that are written back as they are. Of the settings, those of how to search.
function readKept(body: XmlElement): XmlElement | undefined {
  const own = [...elements(body)].flatMap((element): XmlElement[] => {
    if (/^(table:(label-ranges|consolidation|dde-links)|calcext:data-mappings|loext:persons)$/.test(element.name)) return element.children.length ? [element] : [];
    if (element.name !== 'table:calculation-settings') return [];
    const { 'table:precision-as-shown': _, ...attributes } = element.attributes;
    return Object.keys(attributes).length ? [{ ...element, attributes, children: [] }] : [];
  });
  return own.length ? xml('office:spreadsheet', null, own) : undefined;
}

const MOST_VALUES = 100_000;

// What the cells of a formula hold, for charts: 'Sheet1!$A$1:$B$5', or several of these in parentheses.
function valuesOf(formula: string, sheets: readonly Pick<Sheet, 'name' | 'grid'>[]): DataValue[] | undefined {
  const values: DataValue[] = [];
  for (const part of formula.replace(/^\((.*)\)$/s, '$1').match(/(?:'(?:[^']|'')*'|[^',])+/g) ?? []) {
    const area = parseArea(part.trim()), grid = sheets.find(({ name }) => name === area?.sheet?.sheet)?.grid;
    if (!area || !grid) return undefined;
    const { top, left, bottom, right } = rangeOf(area);
    if ((bottom - top + 1) * (right - left + 1) + values.length > MOST_VALUES) return undefined;
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        const value = grid.cell(row, column)?.value;
        values.push(value === undefined ? null : typeof value === 'object' ? ('error' in value ? value.error : String(plainValue(value))) : typeof value === 'boolean' ? Number(value) : value);
      }
    }
  }
  return values;
}
