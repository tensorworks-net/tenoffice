// What a cell or a value is. Also the functions that would have to ask somebody else: what stands in for the outside
// world is a value that says so, never a request.
import { entryOf } from '../../../core/entries.ts';
import { toLogical, toNumber } from '../coerce.ts';
import { formatAt } from '../../format.ts';
import { calcDecimals, EURO } from '../euro.ts';
import { roundTo } from '../shown.ts';
import { crossing } from '../operators.ts';
import type { CellFormat } from '../../model.ts';
import { cellName } from '../../refs.ts';
import {
  any, type At, closedBook, dereference, firstCell, forCells, type Functions, fn, fnAt, integer, number, omittable, optional, raw, reference, text, variadicAt, toolPak,
} from '../signature.ts';
import { errorNumber, isError, Lambda, Matrix, NA, NAME, REF, Reference, type Result, VALUE, type Value } from '../values.ts';
import { pivotData, pivotDataByText, wholePivot } from './pivot.ts';

const is = (test: (value: Value) => boolean) => fn([any], test);
const parity = (odd: boolean) => fn([any], (value) => {
  if (value === null) return !odd;
  const parsed = typeof value === 'boolean' ? VALUE : toNumber(value);
  return typeof parsed === 'number' ? Math.abs(Math.trunc(parsed)) % 2 === (odd ? 1 : 0) : parsed;
});
const LIBREOFFICE_ERRORS: Readonly<Record<string, number>> = {
  '#NUM!': 503, '#VALUE!': 519, '#NULL!': 521, '#CIRCULAR!': 522, '#REF!': 524, '#NAME?': 525, '#DIV/0!': 532, '#N/A': 32767,
};

const first = (result: Reference | undefined, at: At) => result?.areas[0] ?? { sheet: at.sheet, top: at.row, left: at.column, bottom: at.row, right: at.column };

// The letter and number CELL("format") has for a number format.
function formatCode(format = 'General'): string {
  const section = format.split(';')[0]!;
  const suffix = /\[(?:red|blue|green|color ?\d+)\]/i.test(format.split(';')[1] ?? '') ? '-' : '';
  const plain = section.replace(/"[^"]*"|\\.|_.|\*.|\[[^\]]{0,255}\]/g, '');
  const decimals = plain.match(/\.(0+)/)?.[1]!.length ?? 0;
  if (/^general$/i.test(section) || section === '@') return 'G';
  const dates: readonly (readonly [RegExp, string])[] = [
    [/^h+:m+:s+ *am/i, 'D6'], [/^h+:m+ *am/i, 'D7'], [/^h+:m+:s+/i, 'D8'], [/^h+:m+/i, 'D9'],
    [/^d+[-/ ]mmm+[-/ ]y+/i, 'D1'], [/^d+[-/ ]mmm+/i, 'D2'], [/^mmm+[-/ ]y+/i, 'D3'], [/^m+[-/]d+[-/]y+/i, 'D4'], [/^m+[-/]d+/i, 'D5'],
  ];
  for (const [pattern, code] of dates) if (pattern.test(plain)) return code;
  if (/%/.test(plain)) return `P${decimals}${suffix}`;
  if (/e[+-]/i.test(plain)) return `S${decimals}${suffix}`;
  if (/[$€£¥]/.test(section)) return `C${decimals}${suffix}`;
  if (/#,##0/.test(plain)) return `,${decimals}${suffix}`;
  return /[0#]/.test(plain) ? `F${decimals}${suffix}` : 'G';
}

const CELL_INFO: Readonly<Record<string, (at: At, area: { sheet: number; top: number; left: number; bottom: number; right: number }) => Value>> = {
  address: (at, { sheet, top, left }) => {
    const cell = `$${cellName(top, left).replace(/(?<!\d)(\d+)$/, '$$$1')}`;
    return sheet === at.sheet ? cell : `'${at.book.workbook.sheets[sheet]?.name}'!${cell}`;
  },
  col: (_, { left }) => left + 1,
  color: (at, area) => (/\[(?:red|blue|green|color ?\d+)\]/i.test(lookOf(at, area)?.number?.split(';')[1] ?? '') ? 1 : 0),
  contents: (at, { sheet, top, left }) => at.book.read(sheet, top, left) ?? 0,
  filename: (at, { sheet }) => `[${at.book.workbook.properties.title ?? 'Book1'}]${at.book.workbook.sheets[sheet]?.name ?? ''}`,
  format: (at, area) => formatCode(lookOf(at, area)?.number),
  parentheses: (at, area) => (/^[^;(]*\([^;)]*\)/.test(lookOf(at, area)?.number ?? '') ? 1 : 0),
  prefix: (at, area) => {
    if (typeof at.book.read(area.sheet, area.top, area.left) !== 'string') return '';
    const { horizontal = 'general' } = lookOf(at, area)?.align ?? {};
    return ({ general: "'", left: "'", right: '"', center: '^', fill: '\\' } as Record<string, string>)[horizontal] ?? '';
  },
  protect: (at, area) => (lookOf(at, area)?.locked === false ? 0 : 1),
  row: (_, { top }) => top + 1,
  type: (at, { sheet, top, left }) => {
    const value = at.book.read(sheet, top, left);
    return value === null ? 'b' : typeof value === 'string' ? 'l' : 'v';
  },
  width: (at, { sheet, left }) => {
    const { grid, defaults } = at.book.workbook.sheets[sheet] ?? {};
    const info = grid?.column(left);
    return info?.hidden ? 0 : Math.round(info?.width ?? defaults?.columnWidth ?? 8);
  },
  sheet: (_, { sheet }) => sheet + 1,
  coord: (at, { sheet, top, left }) => `$${at.book.workbook.sheets[sheet]?.name}.$${cellName(top, left).replace(/(?<!\d)(\d+)$/, '$$$1')}`,
};
const lookOf = ({ book: { workbook } }: At, { sheet, top, left }: { sheet: number; top: number; left: number }): CellFormat | undefined =>
  workbook.sheets[sheet] && formatAt(workbook, workbook.sheets[sheet], top, left);

const INFO: Readonly<Record<string, (at: At) => Value>> = {
  directory: () => '/',
  numfile: (at) => at.book.workbook.sheets.length,
  origin: () => '$A:$A$1',
  osversion: () => 'Windows (32-bit) NT 10.00',
  recalc: (at) => (at.book.workbook.calculation.mode === 'manual' ? 'Manual' : 'Automatic'),
  release: () => '16.0',
  system: () => 'pcdos',
};

const pivotFunction = variadicAt([raw, raw], optional(any), (at, field, where, ...pairs) => {
  const valueOf = (result: Result): Value => { const value = dereference(result, at); return value instanceof Matrix ? value.at(0, 0) : value instanceof Lambda ? VALUE : value; };
  if (where instanceof Reference) return pivotData(at, valueOf(field), where, pairs.map((value) => value ?? null));
  return field instanceof Reference ? pivotDataByText(at, field, valueOf(where)) : isError(where) ? where : REF;
}, { reaches: wholePivot });

export const functions: Functions = {
  ISBLANK: fnAt([raw], (at, result) => {
    const test = (value: Value) => value === null;
    if (result instanceof Matrix) return result.map(test);
    if (result instanceof Reference && result.areas.length === 1) {
      const value = dereference(result, at);
      if (!(value instanceof Matrix)) return value === null;
      return at.array ? value.map(test) : value.size > 0 && crossing(result, at) === null;
    }
    return result === null || result === undefined;
  }),
  ISERROR: is(isError),
  ISERR: is((value) => isError(value) && value.error !== '#N/A'),
  ISNA: is((value) => isError(value) && value.error === '#N/A'),
  ISNUMBER: is((value) => typeof value === 'number'),
  ISTEXT: is((value) => typeof value === 'string'),
  ISNONTEXT: is((value) => typeof value !== 'string'),
  ISLOGICAL: is((value) => typeof value === 'boolean'),
  ISREF: fn([raw], (result) => result instanceof Reference),
  ISOMITTED: fn([raw], (result) => result === undefined),
  ISFORMULA: fnAt([reference], (at, { areas: [area] }) => {
    if (!area) return REF;
    if (closedBook(area, at)) return NA;
    return forCells(at, area, (row, column) => at.book.formulaAt(area.sheet, row, column) !== undefined);
  }),
  N: fn([firstCell(any)], (value) => (typeof value === 'number' || isError(value) ? value : value === true ? 1 : 0)),
  NA: fn([], () => NA),
  TYPE: fnAt([raw], (at, result) => {
    if (result instanceof Lambda) return 128;
    const value = dereference(result, at);
    if (value instanceof Matrix) return at.array || result instanceof Matrix ? 64 : typeOf(crossing(result as Reference, at));
    return value instanceof Lambda ? 128 : typeOf(value);
  }),
  'ERROR.TYPE': fn([any], (value) => (isError(value) && errorNumber(value)) || NA),
  ERRORTYPE: fn([any], (value) => (isError(value) && LIBREOFFICE_ERRORS[value.error]) || NA),
  SHEET: fnAt([optional(raw)], (at, what) => {
    if (what === undefined) return at.sheet + 1;
    if (what instanceof Reference) return closedBook(what.areas[0]!, at) ? NA : what.areas[0]!.sheet + 1;
    if (typeof what !== 'string') return isError(what) ? what : NA;
    const index = at.book.sheetIndex(what);
    return index === undefined ? NA : index + 1;
  }, { position: true }),
  SHEETS: fnAt([optional(reference)], (at, what) => {
    if (!what) return at.book.workbook.sheets.length;
    if (what.areas.some((area) => closedBook(area, at))) return NA;
    return new Set(what.areas.map((area) => area.sheet)).size;
  }, { position: true }),
  CELL: fnAt([text, optional(reference)], (at, what, where) => {
    const area = first(where, at);
    return closedBook(area, at) ? NA : entryOf(CELL_INFO, what.toLowerCase())?.(at, area) ?? VALUE;
  }, { volatile: true, position: true }),
  INFO: fnAt([text], (at, what) => entryOf(INFO, what.toLowerCase())?.(at) ?? VALUE, { volatile: true }),
  FORMULA: fnAt([reference], (at, { areas: [area] }) => {
    const formula = area && at.book.formulaAt(area.sheet, area.top, area.left);
    return formula === undefined ? NA : `=${formula}`;
  }, { position: true }),
  CURRENT: fn([], () => 0),
  STYLE: fn([text, optional(number), optional(text)], () => 0),

  HYPERLINK: fn([text, omittable(any)], (link, shown = link) => shown),
  GETPIVOTDATA: pivotFunction,
  EUROCONVERT: fnAt([number, text, text, optional(any), optional(integer)], euroConvert),
  CONVERT_OOO: fn([number, text, text], (amount, from, to) => {
    const source = entryOf(EURO, from), target = entryOf(EURO, to);
    return source && target && (from === 'EUR') !== (to === 'EUR') ? amount / source[0] * target[0] : NA;
  }),

  ...toolPak({
    ISEVEN: parity(false),
    ISODD: parity(true),
  }),
};

const typeOf = (value: Value): number => (typeof value === 'string' ? 2 : typeof value === 'boolean' ? 4 : isError(value) ? 16 : 1);

const topLeft = (result: Result, at: At): Value => {
  if (result instanceof Reference) return at.book.read(result.areas[0]!.sheet, result.areas[0]!.top, result.areas[0]!.left);
  return result instanceof Matrix ? result.at(0, 0) : result instanceof Lambda ? VALUE : result ?? null;
};

function euroConvert({ book }: At, amount: number, from: string, to: string, full: Value = false, precision?: number): Value {
  const source = entryOf(EURO, from.toUpperCase()), target = entryOf(EURO, to.toUpperCase());
  if (!source || !target || (precision !== undefined && precision < 3)) return VALUE;
  const exact = toLogical(full), calc = book.workbook.dialect === 'opendocument';
  if (isError(exact)) return exact;
  if (source === target) return amount;
  let euros = amount / source[0];
  if (precision !== undefined && source[0] !== 1) {
    euros = calc ? roundTo(euros, precision) : Number(euros.toPrecision(Math.min(precision, 100)));
  }
  const result = euros * target[0];
  return exact ? result : roundTo(result, calc ? calcDecimals(to.toUpperCase()) : target[1]);
}
