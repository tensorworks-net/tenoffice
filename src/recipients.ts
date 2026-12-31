// Who a mail merge is for: the rows of a sheet, by the names of the columns in its first row.
//
//   const [{ rows }] = await recipientsIn(await read(data, { name: 'Guests.xlsx' }));
//   const letters = mailMerge(template, rows);
//
// Amounts and dates are numbers and dates, which Word writes in its own way unless the field says how: `format` is what to say for
// a column to look as it does in the sheet. What no field could say again, such as a percentage or a postal code that begins with
// a zero, is the text that is seen there.
import { isRichText, plainText } from './core/text/text.ts';
import { fromSerial, timeOf } from './sheets/formula/dates.ts';
import type { Cell, Sheet, Workbook } from './sheets/model.ts';
import { formatAt } from './sheets/format.ts';
import { formatValue, parseNumberCode, type Section } from './sheets/number/index.ts';
import { columnName } from './sheets/refs.ts';
import type { Row } from './word/fields/context.ts';

export interface Recipients {
  readonly sheet: string;
  readonly columns: readonly { readonly name: string; readonly format?: string }[]; // as `mergeField` takes them
  readonly rows: readonly Row[];
}

// Of each sheet that has any, in their order.
export async function recipientsIn(workbook: Workbook): Promise<Recipients[]> {
  const isOpen = workbook.sheets.some(({ grid }) => [...grid.cells()].some(([, , { formula, value }]) => formula !== undefined && value === undefined));
  const { sheets, ...rest } = isOpen ? await (await import('./sheets/formula/results.ts')).calculate(workbook) : workbook;
  return sheets.flatMap((sheet) => (sheet.state === undefined || sheet.state === 'visible' ? recipientsOf({ ...rest, sheets }, sheet) : undefined) ?? []);
}

function recipientsOf(workbook: Workbook, sheet: Sheet): Recipients | undefined {
  const names = new Map<number, string>(), formats = new Map<number, string>(), rows = new Map<number, Record<string, Row[string]>>(), taken = new Set<string>();
  let first: number | undefined;
  for (const [row, column, cell] of sheet.grid.cells()) {
    const code = formatAt(workbook, sheet, row, column).number, value = valueOf(cell, code, workbook.calculation.date1904);
    if (value === undefined) continue;
    first ??= row;
    if (row === first) { names.set(column, nameOf(String(shownIn(cell, code)), taken)); continue; }
    if (!names.has(column)) names.set(column, nameOf(`Column ${columnName(column)}`, taken));
    const name = names.get(column)!, format = formats.has(column) || typeof value === 'string' ? undefined : pictureOf(code);
    if (format !== undefined) formats.set(column, format);
    rows.set(row, { ...rows.get(row), [name]: value });
  }
  if (!rows.size) return undefined;
  const columns = [...names].sort(([a], [b]) => a - b).map(([column, name]) => ({ name, ...(formats.has(column) && { format: formats.get(column)! }) }));
  return { sheet: sheet.name, columns, rows: [...rows.values()] };
}

// Word counts those that are called the same: Email, Email1.
function nameOf(given: string, taken: Set<string>): string {
  const wanted = given.replace(/\s+/g, ' ').trim();
  let name = wanted;
  for (let number = 1; taken.has(name.toLowerCase()); number++) name = `${wanted}${number}`;
  taken.add(name.toLowerCase());
  return name;
}

const shownIn = ({ value }: Cell, code: string | undefined, date1904 = false): string =>
  (isRichText(value) ? plainText(value) : formatValue(value, code, { date1904 }).text).trim();

function valueOf(cell: Cell, code: string | undefined, date1904 = false): Row[string] {
  const { value } = cell;
  if (value === undefined || value === null || (typeof value === 'object' && 'error' in value)) return undefined;
  const text = shownIn(cell, code, date1904);
  if (typeof value !== 'number') return text || undefined;
  if (pictureOf(code) === undefined) return Number.isInteger(value) && text === String(value) ? value : text;
  if (!isDay(parseNumberCode(code!).sections[0]!)) return value;
  const { year, month, day } = fromSerial(value, date1904), { hour, minute, second } = timeOf(value);
  return new Date(year, month - 1, day, hour, minute, second);
}

// ---- formats ----

const isDay = ({ kind, parts }: Section): boolean => kind === 'date' && parts.some(({ type, text }) => type === 'date' && /[yd]/.test(text));

// What Word calls the format of a cell. Undefined if it cannot say it: then the text that is seen is what is merged.
function pictureOf(code: string | undefined): string | undefined {
  const section = code === undefined ? undefined : parseNumberCode(code).sections[0];
  return section && (section.kind === 'number' ? amount(section) : isDay(section) ? date(section) : undefined);
}

// Letters that would say something themselves are in quotes.
const said = (text: string): string => (/^[$€£¥\s/:()-]*$/.test(text) ? text : `'${text.replaceAll("'", '')}'`);

// ',0.00': with # before the 0 Word keeps room for digits that are not there.
function amount({ parts }: Section): string | undefined {
  const kinds = parts.map(({ type }) => type), last = kinds.lastIndexOf('digit'), point = kinds.indexOf('point'), whole = parts.slice(0, point < 0 ? undefined : point), rest = point < 0 ? [] : parts.slice(point);
  const zeros = (some: Section['parts']): number => some.filter(({ type, text }) => type === 'digit' && text === '0').length;
  if (kinds.includes('percent') || zeros(whole) !== 1 || rest.some(({ type, text }) => type === 'digit' && text !== '0')) return undefined;
  if (kinds.lastIndexOf('comma') > (point < 0 ? last : point) || (kinds.includes('comma') && kinds.lastIndexOf('comma', point < 0 ? undefined : point) > whole.findLastIndex(({ type }) => type === 'digit'))) return undefined; // in thousands
  const before = whole.slice(0, kinds.indexOf('digit')), after = parts.slice(last + 1), text = (some: Section['parts']): string => some.map((part) => (part.type === 'literal' ? said(part.text) : '')).join('');
  return `${text(before)}${kinds.includes('comma') ? ',' : ''}0${point < 0 ? '' : `.${'0'.repeat(zeros(rest))}`}${text(after)}`;
}

function date({ parts }: Section): string | undefined {
  const isHalf = parts.some(({ type }) => type === 'half'), pieces = parts.map(({ type, text }) => {
    if (type === 'half') return 'am/pm';
    if (type === 'date') return /^[yd]/.test(text) ? text : text.startsWith('m') ? 'M'.repeat(Math.min(4, text.length)) : text.startsWith('n') ? 'm'.repeat(text.length) : text.startsWith('h') ? (isHalf ? text : text.toUpperCase()) : text.startsWith('s') ? text : undefined;
    return type === 'literal' || type === 'comma' || type === 'point' || type === 'slash' ? (/^[\s.,/:-]*$/.test(text) ? text : said(text)) : type === 'pad' ? '' : undefined;
  });
  return pieces.includes(undefined) ? undefined : pieces.join('').trim();
}
