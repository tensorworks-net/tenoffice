// Formulas of Numbers, which are kept as a list in reverse Polish notation: operands first, then what is done with them. They are written
// the way Excel does. White space and the marks around the parts of IF, which are worked out only if needed, say nothing.
import type { Message } from '../../core/iwa/message.ts';
import { cellName, columnName } from '../refs.ts';
import { callOf, isNamed } from './functions.ts';

// What there is to know about the table that a formula refers to.
export interface FormulaTable {
  readonly sheet: string;                  // the prefix of its places: "'Sheet 1'!", or nothing for its own
  readonly bodyTop: number;                // a whole column means the rows between the headers and the footers,
  readonly bodyBottom: number;
  readonly bodyLeft: number;               // and a whole row the columns behind the headers
  readonly bodyRight: number;
}
export interface FormulaContext {
  readonly row: number;
  readonly column: number;
  readonly tableOf: (id: string | undefined) => FormulaTable | undefined; // undefined: the formula's own
  readonly ownNames?: boolean;             // functions by the names that they have in Numbers
}

const BINARY: Readonly<Record<number, string>> = { 1: '+', 2: '-', 3: '*', 4: '/', 5: '^', 6: '&', 7: '>', 8: '>=', 9: '<', 10: '<=', 11: '=', 12: '<>' };
const NOTHING_SAID: ReadonlySet<number> = new Set([32, 33, 34, 35]);
const REF_ERROR = '#REF!', DAY = 86_400, EPOCH = Date.UTC(2001, 0, 1);

// A corner of a range: absent if it is all of the column or the row.
interface Corner { readonly row?: number; readonly column?: number; readonly fixedRow?: boolean; readonly fixedColumn?: boolean; readonly table: FormulaTable }
interface Operand { readonly text: string; readonly corner?: Corner }

// Undefined if it is not to be understood.
export function formulaText(formula: Message, context: FormulaContext): string | undefined {
  const stack: Operand[] = [];
  const pop = (): string => stack.pop()?.text ?? '';
  const take = (count: number): string[] => stack.splice(Math.max(0, stack.length - count)).map(({ text }) => text);
  const push = (text: string): void => { stack.push({ text }); };
  for (const node of formula.message(1)?.messages(1) ?? []) {
    const type = node.number(1) ?? 0, sign = BINARY[type];
    if (NOTHING_SAID.has(type)) continue;
    if (sign) { const right = pop(); push(`${pop()}${sign}${right}`); }
    else if (type === 13) push(`-${pop()}`);
    else if (type === 14) push(`+${pop()}`);
    else if (type === 15) push(`${pop()}%`);
    else if (type === 16) { if (!isNamed(node.number(2) ?? 0)) return undefined; push(callOf(node.number(2) ?? 0, take(node.number(3) ?? 0), context.ownNames)); }
    else if (type === 17) push(String(node.float(4) ?? 0));
    else if (type === 18) push(node.flag(5) ? 'TRUE' : 'FALSE');
    else if (type === 19) push(`"${(node.text(6) ?? '').replaceAll('"', '""')}"`);
    else if (type === 20) push(dateText(node.float(7) ?? 0));
    else if (type === 21) push(`${node.float(8) ?? 0}/${DAY}`);
    else if (type === 22 || type === 23) push(''); // an argument that is left out
    else if (type === 24) push(arrayText(take((node.number(11) ?? 0) * (node.number(12) ?? 0)), node.number(11) ?? 1));
    else if (type === 25) push(`(${take(node.number(13) ?? 1).join(',')})`);
    else if (type === 29 || type === 45) { const to = stack.pop(), from = stack.pop(); push(rangeText(from, to)); }
    else if (type === 36) stack.push(reference(node, context));
    else if (type === 63) push(cellName(context.row, context.column)); // in a rule: the cell itself
    else if (type === 67) push(area(node, context));
    else if (type === 46 || type === 66) push(REF_ERROR);
    else return undefined;
    if (stack.length > 10_000) return undefined;
  }
  return stack.length === 1 ? stack[0]!.text : undefined;
}

function dateText(seconds: number): string {
  const date = new Date(EPOCH + seconds * 1000), rest = ((seconds % DAY) + DAY) % DAY;
  if (Number.isNaN(date.getTime())) return '0';
  return `DATE(${date.getUTCFullYear()},${date.getUTCMonth() + 1},${date.getUTCDate()})${rest ? `+TIME(${date.getUTCHours()},${date.getUTCMinutes()},${date.getUTCSeconds()})` : ''}`;
}

function arrayText(items: readonly string[], columns: number): string {
  const rows: string[] = [];
  for (let at = 0; at < items.length; at += Math.max(1, columns)) rows.push(items.slice(at, at + Math.max(1, columns)).join(','));
  return `{${rows.join(';')}}`;
}

// The id of a table in the words of formulas, which are four numbers: the one the table has is the same as text.
export function tableId(message: Message | undefined): string | undefined {
  const id = message?.message(1);
  return id && [2, 3, 4, 5].map((field) => (id.number(field) ?? 0).toString(16).padStart(8, '0')).join('');
}
export function tableIdOf(text: string): string {
  const hex = text.replaceAll('-', '').toLowerCase();
  return hex.replace(/(..)(..)(..)(..)/g, '$4$3$2$1');
}

function reference(node: Message, context: FormulaContext): Operand {
  const table = context.tableOf(tableId(node.message(28))), column = node.message(26), row = node.message(27);
  if (!table || (!column && !row)) return { text: REF_ERROR };
  const place = (part: Message, own: number): number => (part.flag(2) ? part.signed(1) ?? 0 : own + (part.signed(1) ?? 0));
  const corner: Corner = {
    table,
    ...(row && { row: place(row, context.row), fixedRow: row.flag(2) ?? false }), ...(column && { column: place(column, context.column), fixedColumn: column.flag(2) ?? false }),
  };
  return { text: cornersText(corner, corner), corner };
}
const rangeText = (from: Operand | undefined, to: Operand | undefined): string =>
  (from?.corner && to?.corner ? cornersText(from.corner, to.corner) : `${from?.text ?? REF_ERROR}:${to?.text ?? REF_ERROR}`);

function cornersText(from: Corner, to: Corner): string {
  const { table } = from, isAt = (row: number, column: number): boolean => row >= 0 && column >= 0;
  const name = (corner: Corner, row: number, column: number): string => {
    if (!isAt(row, column)) return REF_ERROR;
    return corner.fixedRow || corner.fixedColumn ? `${corner.fixedColumn ? '$' : ''}${columnName(column)}${corner.fixedRow ? '$' : ''}${row + 1}` : cellName(row, column);
  };
  const first = name(from, from.row ?? table.bodyTop, from.column ?? table.bodyLeft), last = name(to, to.row ?? table.bodyBottom, to.column ?? table.bodyRight);
  return first === REF_ERROR || last === REF_ERROR ? REF_ERROR : `${table.sheet}${first}${first === last ? '' : `:${last}`}`;
}

// A range in one: of the columns and of the rows the beginning and the end, those that are relative apart from those that are fixed. If
// one of each is, each has a list of its own with one number in it.
const ALL_COLUMNS = 0x7fff, ALL_ROWS = 0x7fffffff;

function area(node: Message, context: FormulaContext): string {
  const table = context.tableOf(tableId(node.message(28))), range = node.message(40), fixed = node.message(33);
  if (!table || !range) return REF_ERROR;
  const ends = (field: number, own: number, isFrom: boolean, isTo: boolean, all: number): readonly [from?: number, to?: number] => {
    const [relative, exact] = [range.message(field), range.message(field + 2)], end = (isExact: boolean, isLast: boolean): number | undefined => {
      const part = isExact ? exact : relative, value = (isLast ? part?.integer(2) : undefined) ?? part?.integer(1);
      return value === undefined || value >= all ? undefined : isExact ? value : own + value;
    };
    return [end(isFrom, false), end(isTo, true)];
  };
  const [fromRow, fromColumn, toRow, toColumn] = [1, 2, 3, 4].map((field) => fixed?.flag(field) ?? false) as [boolean, boolean, boolean, boolean];
  const [left, right] = ends(1, context.column, fromColumn, toColumn, ALL_COLUMNS), [top, bottom] = ends(2, context.row, fromRow, toRow, ALL_ROWS);
  const corner = (row: number | undefined, column: number | undefined, fixedRow: boolean, fixedColumn: boolean): Corner =>
    ({ table, ...(row !== undefined && { row, fixedRow }), ...(column !== undefined && { column, fixedColumn }) });
  return cornersText(corner(top, left, fromRow, fromColumn), corner(bottom, right, toRow, toColumn));
}
