// What a cell holds, as attributes and paragraphs. The paragraphs of numbers have them as they are shown, for programs that
// do not know the formats.
import type { CellRange } from '../grid.ts';
import { entryOf } from '../../core/entries.ts';
import { serialize, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { escapeAttribute, escapeText } from '../../core/package/xml.ts';
import type { StyleBook } from '../../core/odf/output.ts';
import { closed, writeText } from '../../core/odf/inline.ts';
import type { CharacterProps, Hyperlink } from '../../core/text/properties.ts';
import type { RichText } from '../../core/text/text.ts';
import { NORMAL } from '../format.ts';
import type { Cell, CellFont, CellFormat, DataTable, Scalar, Workbook } from '../model.ts';
import { formatValue, isDateCode, parseNumberCode } from '../number/index.ts';
import { cellName, parseCell, parseRange } from '../refs.ts';
import { styleFormat } from '../format.ts';
import { runsOf } from '../xlsx/strings.ts';
import { originalCharacters } from './characters.ts';
import { originalCurrency } from './currency.ts';
import { originalBeta } from '../formula/odf-beta.ts';
import { originalFactors } from '../formula/odf-ranges.ts';
import { forecastNames } from '../formula/forecast-names.ts';
import { originalDatabase } from './database-criteria.ts';
import { originalCriteria } from './numeric-criteria.ts';
import { originalRanks } from './percent-rank.ts';
import { originalSearch } from './search.ts';
import { tildes } from './tilde.ts';
import { originalMeasures } from './units.ts';
import { toOpenFormula, type FormulaPlace } from './formulas.ts';
import { hrefOf } from './links.ts';
import { DEFAULT } from './formats.ts';
import { dateNumber, dateText, timeNumber, timeText } from './values.ts';
import type { FormatWriter } from './write-formats.ts';

type Kind = 'float' | 'date' | 'time' | 'percentage' | 'currency';
interface Shown { readonly code: string | undefined; readonly kind: Kind; readonly currency?: string | undefined }

const CURRENCIES: Readonly<Record<string, string>> = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR', '₽': 'RUB', '₩': 'KRW', '₺': 'TRY', '₴': 'UAH', '₪': 'ILS' };

function calcFormula(formula: string, wildcards: boolean): string {
  const converted = originalMeasures(originalCurrency(originalCharacters(originalBeta(formula))));
  const typed = originalRanks(originalDatabase(originalCriteria(converted)));
  const native = forecastNames(originalFactors(typed), false);
  return wildcards ? tildes(native, false) : originalSearch(native);
}

function shownAs(code: string | undefined): Shown {
  if (!code || code === 'General') return { code, kind: 'float' };
  if (isDateCode(code)) {
    const plain = code.replace(/"[^"]*"|\\.|\[\$[^\]]{0,255}\]|\[(?:Black|White|Red|Green|Blue|Yellow|Cyan|Magenta|Color\s*\d+)\]/gi, '');
    return { code, kind: /[dyge]/i.test(plain.replace(/General/gi, '')) || !/[hs]/i.test(plain) ? 'date' : 'time' };
  }
  const [, symbol] = /\[\$([^\]-]{1,255})(?:-[^\]]{0,255})?\]/.exec(code) ?? [], currency = symbol && (entryOf(CURRENCIES, symbol) ?? (/^[A-Z]{3}$/.test(symbol) ? symbol : undefined));
  if (symbol) return { code, kind: 'currency', currency };
  return { code, kind: parseNumberCode(code).sections[0]?.parts.some((part) => part.type === 'percent') ? 'percentage' : 'float' };
}

const linked = (link: Hyperlink | undefined, nodes: readonly XmlNode[]): readonly XmlNode[] => {
  const href = link && hrefOf(link);
  return href && nodes.length ? [xml('text:a', { 'xlink:href': href, 'xlink:type': 'simple', 'office:title': link.tooltip }, nodes)] : nodes;
};

const isTyped = ({ value, formula }: Cell): boolean => formula === undefined && value !== '' && (typeof value === 'string' || (typeof value === 'object' && !('error' in value)));

export interface CellTarget {
  readonly workbook: Workbook;
  readonly sheet: number;
  readonly book: StyleBook;
  readonly formats: FormatWriter;
  readonly links: ReadonlyMap<string, Hyperlink>; // by the cell
  readonly arrays: readonly CellRange[];
  readonly wildcards?: boolean;
  readonly seeFormula?: ((formula: string, cached: boolean) => void) | undefined;
}

export class CellWriter {
  readonly #target: CellTarget;
  readonly #shown = new Map<string, Shown>();
  readonly #codes = new Map<CellFormat | undefined, string | undefined>();
  readonly #scripts = new Map<CellFormat | undefined, CellFont['script']>();
  readonly #date1904: boolean;
  readonly #place: Pick<FormulaPlace, 'workbook' | 'sheet'>;
  readonly #tables: { readonly table: DataTable; readonly row: number; readonly column: number }[] = [];

  constructor(target: CellTarget) {
    this.#target = target;
    this.#date1904 = target.workbook.calculation.date1904 === true;
    this.#place = { workbook: target.workbook, sheet: target.sheet };
  }

  // The name of a cell's style, or nothing if it need not be said: `isSaid`, if without one it would have that of its column.
  style(format: CellFormat | undefined, isSaid = true, link?: Hyperlink, maps?: readonly XmlElement[]): string | undefined {
    const name = this.#target.formats.cell(format, link, maps);
    return name === DEFAULT && !isSaid ? undefined : name;
  }
  // LibreOffice has links in texts that were typed in. All other cells have theirs in the style.
  styleOf(cell: Cell, row: number, column: number, isSaid: boolean, maps?: readonly XmlElement[]): string | undefined {
    return this.style(cell.format, isSaid, isTyped(cell) ? undefined : this.#linkAt(row, column), maps);
  }
  #linkAt = (row: number, column: number): Hyperlink | undefined => (this.#target.links.size ? this.#target.links.get(cellName(row, column)) : undefined);

  cell(cell: Cell, row: number, column: number): { readonly attributes: string; readonly content: string } {
    const { formula, array } = cell, value = cell.picture && formula === undefined ? undefined : cell.value, link = isTyped(cell) ? this.#linkAt(row, column) : undefined, script = isTyped(cell) ? this.#scriptOf(cell.format) : undefined, table = this.#dataTable(cell, row, column);
    let attributes = '', content = '';
    if (formula !== undefined || table) {
      const source = formula && calcFormula(formula, this.#target.wildcards === true);
      const text = table ?? toOpenFormula(source!, { ...this.#place, row, column });
      this.#target.seeFormula?.(text, value !== undefined);
      attributes += ` table:formula="${escapeAttribute(text)}"`;
    }
    const range = array === undefined ? undefined : parseRange(array);
    if (range) attributes += ` table:number-matrix-columns-spanned="${range.right - range.left + 1}" table:number-matrix-rows-spanned="${range.bottom - range.top + 1}"`;
    if (value === undefined) return { attributes, content };
    if (typeof value === 'string') {
      attributes += ` office:value-type="string"${value === '' && formula !== undefined ? ' office:string-value=""' : ''}`;
      if (value !== '') content = this.#paragraphs(value, undefined, link, script);
    } else if (typeof value === 'object') {
      if ('error' in value) {
        // An error that was typed in is a formula, but not in an array: Excel would drop all of it, or end.
        const isOfArray = formula === undefined && this.#target.arrays.some((area) => row >= area.top && row <= area.bottom && column >= area.left && column <= area.right);
        if (formula === undefined && !isOfArray) attributes += ` table:formula="of:=${escapeAttribute(value.error)}"`;
        attributes += ` office:value-type="string"${isOfArray ? '' : ' office:string-value=""'} calcext:value-type="error"`;
        content = `<text:p>${escapeText(value.error)}</text:p>`;
      } else {
        attributes += ' office:value-type="string"';
        content = this.#paragraphs('', value, link, script);
      }
    } else {
      const shown = this.#shownAs(cell.format);
      attributes += this.#number(value, shown);
      content = this.#paragraphs(this.#textOf(value, shown.code), undefined, undefined);
    }
    return { attributes, content };
  }

  #textOf(value: Scalar, code: string | undefined): string {
    const { text } = formatValue(value, code, { date1904: this.#date1904 });
    return typeof value === 'number' && !text ? '' : text;
  }

  // Dates and durations are said as such if they come back as the same number.
  #number(value: number | boolean, { kind, currency }: Shown): string {
    if (typeof value === 'boolean') return ` office:value-type="boolean" office:boolean-value="${value}"`;
    // Excel makes errors of dates and times below 0. Its days up to February 29, 1900, which was none, are those before in
    // all other programs. As numbers they are the same everywhere.
    if (value < 0 || (kind === 'date' && value < 61 && !this.#date1904)) return ` office:value-type="float" office:value="${value}"`;
    if (kind === 'date') {
      const date = dateText(value, this.#date1904);
      if (date !== undefined && dateNumber(date, this.#date1904) === value) return ` office:value-type="date" office:date-value="${date}"`;
    } else if (kind === 'time') {
      const time = timeText(value);
      if (timeNumber(time) === value) return ` office:value-type="time" office:time-value="${time}"`;
    }
    const type = kind === 'percentage' || kind === 'currency' ? kind : 'float';
    return ` office:value-type="${type}"${type === 'currency' && currency ? ` office:currency="${currency}"` : ''} office:value="${value}"`;
  }

  #shownAs(format: CellFormat | undefined): Shown {
    if (!this.#codes.has(format)) this.#codes.set(format, format?.number ?? styleFormat(this.#target.workbook.styles, format?.style ?? NORMAL).number);
    const code = this.#codes.get(format), key = code ?? '';
    let shown = this.#shown.get(key);
    if (!shown) this.#shown.set(key, (shown = shownAs(code)));
    return shown;
  }

  // In LibreOffice only text is raised or lowered, never a cell.
  #scriptOf(format: CellFormat | undefined): CellFont['script'] {
    if (!this.#scripts.has(format)) {
      const script = format?.font?.script ?? styleFormat(this.#target.workbook.styles, format?.style ?? NORMAL).font?.script;
      this.#scripts.set(format, script === 'normal' ? undefined : script);
    }
    return this.#scripts.get(format);
  }

  #paragraphs(text: string, rich: RichText | undefined, link: Hyperlink | undefined, script?: CellFont['script']): string {
    // Nearly all of them are one plain line
    if (!rich && !link && !script && !/[\n\r\t\v\f\x0e]| {2}|^ | $/.test(text)) return text ? `<text:p>${escapeText(text)}</text:p>` : '';
    return this.paragraphs(rich ?? text, link, script).map(serialize).join('');
  }

  // A text with its lines as paragraphs. `script`: how the cell has it, if it is raised or lowered.
  paragraphs(text: string | RichText, link?: Hyperlink, script?: CellFont['script']): XmlElement[] {
    const lines: XmlNode[][] = [[]];
    for (const { text: run, props: { link: own, ...said } } of typeof text === 'string' ? [{ text, props: {} as CharacterProps }] : runsOf(text)) {
      const props = script ? { script, ...said } : said;
      const style = Object.keys(props).length ? this.#target.book.style('text', [this.#target.formats.text(props)]) : undefined;
      run.split(/\r\n|\r|\n/).forEach((line, i) => {
        if (i) lines.push([]);
        const nodes = writeText(line);
        if (nodes.length) lines.at(-1)!.push(...linked(own, style ? [xml('text:span', { 'text:style-name': style }, nodes)] : nodes));
      });
    }
    // One in another is not allowed
    const whole = typeof text === 'object' && runsOf(text).some(({ props }) => props.link) ? undefined : link;
    return lines.map((nodes) => xml('text:p', null, closed(linked(whole, nodes))));
  }

  // The cells of a what-if table have no formula of their own. LibreOffice says in each which cell is computed with what in
  // the place of what.
  #dataTable({ table }: Cell, row: number, column: number): string | undefined {
    if (table) this.#tables.push({ table, row, column });
    const found = this.#tables.find(({ table: { range } }) => { const at = parseRange(range); return at && row >= at.top && row <= at.bottom && column >= at.left && column <= at.right; });
    if (!found) return undefined;
    const { rowInput, columnInput, range } = found.table, { top, left } = parseRange(range)!, place = (at: number, across: number): string => `[.$${cellName(at, across).replace(/\d+/, '$$$&')}]`;
    const input = (cell: string): string => { const at = parseCell(cell); return at ? place(at.row, at.column) : '[.#REF!]'; };
    if (rowInput && columnInput) return `of:=MULTIPLE.OPERATIONS(${place(top - 1, left - 1)};${input(columnInput)};${place(row, left - 1)};${input(rowInput)};${place(top - 1, column)})`;
    return columnInput ? `of:=MULTIPLE.OPERATIONS(${place(top - 1, column)};${input(columnInput)};${place(row, left - 1)})` : rowInput ? `of:=MULTIPLE.OPERATIONS(${place(row, left - 1)};${input(rowInput)};${place(top - 1, column)})` : undefined;
  }
}
