// Text functions. Older Excel workbooks count UTF-16 units in five functions.
import type { CellError } from '../../model.ts';
import { parseNumberCode, sectionFor } from '../../number/code.ts';
import { formatValue } from '../../number/format.ts';
import { constantText } from '../print.ts';
import { LONGEST_NUMBER, toNumber, toText } from '../coerce.ts';
import { readNumber } from '../input.ts';
import { roundTo } from '../shown.ts';
import {
  any, type At, dereference, eachValue, firstCell, type Functions, fn, fnAt, integer, logical, matrix, noLogical, number, omittable, optional, type Param, range, raw, scalar, text, toMatrix,
  variadic, variadicAt,
} from '../signature.ts';
import { CALC, hasCells, isError, Matrix, NA, Reference, type Result, VALUE, type Value } from '../values.ts';
import { longKey, wildcards } from './criteria.ts';
import { regex } from './regex.ts';

const LONGEST = 32_767;
const fitting = (result: string): string | CellError => (result.length > LONGEST ? VALUE : result);
const joining = (result: string): string | CellError => (result.length > LONGEST ? CALC : result);

// Excel Compatibility Version 2 and Calc count code points. Work with offsets
// into the original string so LEFT and RIGHT need no array of all its letters.
const DOUBLE = /[\ud800-\udbff]/;
const version2 = ({ book }: At): boolean => (book.workbook.calculation.compatibilityVersion ?? 1) >= 2;
const countsPoints = (at: At): boolean => at.book.workbook.dialect === 'opendocument' || version2(at);
function lengthOf(source: string, end = source.length): number {
  let count = end;
  if (DOUBLE.test(source)) for (let i = 0; i < end; i++) if (source.codePointAt(i)! > 0xffff) {
    count--;
    i++;
  }
  return count;
}
function offset(source: string, count: number, from = 0): number {
  let end = from + count;
  if (DOUBLE.test(source)) for (let i = from; i < end && i < source.length; i++) if (source.codePointAt(i)! > 0xffff) {
    end++;
    i++;
  }
  return end;
}
function right(source: string, count = 1): string | CellError {
  if (count < 0) return VALUE;
  let start = source.length - count;
  if (start < 1) return source;
  if (DOUBLE.test(source)) for (let i = source.length - 1; i >= start && i > 0; i--) if (source.codePointAt(i - 1)! > 0xffff) {
    start--;
    i--;
  }
  return source.slice(Math.max(0, start));
}

// ---- finding ----

const find = (wanted: string, source: string, start = 1): number | CellError => {
  const index = start < 1 || start > source.length + 1 ? -1 : source.indexOf(wanted, start - 1);
  return index < 0 ? VALUE : index + 1;
};
const search = (at: At, wanted: string, source: string, start = 1): number | CellError => {
  if (start < 1 || start > source.length || longKey(wanted, at)) return VALUE;
  const index = /[*?~]/.test(wanted) ? source.slice(start - 1).search(wildcards(wanted, false, 'is')) : source.toLowerCase().indexOf(wanted.toLowerCase(), start - 1) - start + 1;
  return index < 0 ? VALUE : index + start;
};
const position = (fold: boolean) => (at: At, wanted: string, source: string, start = 1): number | CellError => {
  const calc = at.book.workbook.dialect === 'opendocument';
  if (calc && !wanted) return VALUE;
  // Calc starts at a UTF-16 offset, even though it reports a code point index.
  const first = !calc && version2(at) && start > 1 ? offset(source, start - 1) + 1 : start;
  const found = fold ? search(at, wanted, source, first) : find(wanted, source, first);
  if (typeof found !== 'number' || found === 1 || !countsPoints(at)) return found;
  // A wildcard can match only the second half of a pair. It has no character index.
  return source.codePointAt(found - 2)! > 0xffff ? VALUE : lengthOf(source, found - 1) + 1;
};

// ---- bytes: characters of East Asian writing count as two ----

const isWide = (char: string): boolean => /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(char);
const bytesOf = (source: string): number => [...source].reduce((count, char) => count + (isWide(char) ? 2 : char.length), 0);
// A part by bytes; half a character becomes a space.
function byteSlice(source: string, from: number, to: number): string {
  let at = 0, result = '';
  for (const char of source) {
    const width = isWide(char) ? 2 : char.length;
    if (at >= from && at + width <= to) result += char;
    else if (at + width > from && at < to) result += ' ';
    at += width;
  }
  return result;
}
const charactersIn = (source: string, bytes: number): number => byteSlice(source, 0, bytes).length;

// ---- widths ----

const VOICED = 'ガギグゲゴザジズゼゾダヂヅデドバビブベボヴヷヸヹヺ', UNVOICED = 'カキクケコサシスセソタチツテトハヒフヘホウワヰヱヲ', HALF_VOICED = 'パピプペポ', PLAIN = 'ハヒフヘホ';
const FULL = '。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン';
// The width of these does not follow from their numbers.
const HALF_MARKS = '"\'\\`\uff9e\uff9f', FULL_MARKS = '\u201d\u2019\uffe5\u2018\u309b\u309c';
const toHalf = (source: string, calc: boolean): string => source.replace(/[\u2015\u2018\u2019\u201d\u3001-\u30fc\uff01-\uff5e\uffe5]/g, (char) => {
  if (char === '―') return calc ? 'ｰ' : char;
  const code = char.charCodeAt(0);
  if (code >= 0xff01 && code <= 0xff5e) return String.fromCharCode(code - 0xfee0);
  const mark = FULL_MARKS.indexOf(char);
  if (mark >= 0) return HALF_MARKS[mark]!;
  const voiced = VOICED.indexOf(char), half = HALF_VOICED.indexOf(char);
  const base = voiced >= 0 ? UNVOICED[voiced]! : half >= 0 ? PLAIN[half]! : char;
  const index = FULL.indexOf(base);
  return (index < 0 ? base : String.fromCharCode(0xff61 + index)) + (voiced >= 0 ? '\uff9e' : half >= 0 ? '\uff9f' : '');
});
const toFull = (source: string): string => source.replace(/([\uff61-\uff9d])([\uff9e\uff9f])?|[!-~\uff9e\uff9f]/g, (char, kana?: string, mark?: string) => {
  if (!kana) return HALF_MARKS.includes(char) ? FULL_MARKS[HALF_MARKS.indexOf(char)]! : String.fromCharCode(char.charCodeAt(0) + 0xfee0);
  const base = FULL[kana.charCodeAt(0) - 0xff61]!;
  // JIS leaves the dakuten on ウ separate, even though ASC decomposes ヴ.
  if (base === 'ウ' && mark === '\uff9e') return 'ウ゛';
  const marked = mark === '\uff9e' ? VOICED[UNVOICED.indexOf(base)] : mark ? HALF_VOICED[PLAIN.indexOf(base)] : undefined;
  return marked ?? base + (mark ? (mark === '\uff9e' ? '\u309b' : '\u309c') : '');
});

// Letters that have no capital of their own stay: ß, ŉ.
const oneToOne = (change: (source: string) => string) => (source: string): string => {
  const all = change(source);
  return all.length === source.length ? all : Array.from(source, (char) => (change(char).length === char.length ? change(char) : char)).join('');
};
const upper = oneToOne((source) => source.toUpperCase()), lower = oneToOne((source) => source.replaceAll('İ', 'i').toLowerCase());

// ---- numbers as text ----

const windows1252 = new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, code) => code));
const CODES = new Map(Array.from(windows1252, (character, code) => [character, code]));

// The digits before and after the point, however large the number is: 15 that count, and zeros.
function digitsOf(value: number, decimals: number): [whole: string, fraction?: string] {
  const [digits, power] = value.toExponential(14).split('e') as [string, string];
  if (value < 1e15) {
    const [whole, fraction] = value.toFixed(Math.min(decimals, 14 - Number(power))).split('.') as [string, string?];
    return decimals > 0 ? [whole, (fraction ?? '').padEnd(decimals, '0')] : [whole];
  }
  return [digits.replace('.', '').padEnd(Number(power) + 1, '0'), '0'.repeat(decimals)];
}

function fixed(value: number, digits: number, plain: boolean): string {
  const rounded = roundTo(value, digits);
  const [whole, fraction] = digitsOf(Math.abs(rounded), Math.min(100, Math.max(0, digits)));
  const grouped = plain ? whole : whole.replace(/\B(?=(?:\d{3})+$)/g, ',');
  return (rounded < 0 ? '-' : '') + grouped + (fraction ? `.${fraction}` : '');
}

const THAI = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'], PLACES = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
function thai(digits: string): string {
  if (digits.length > 6) return `${thai(digits.slice(0, -6))}ล้าน${thai(digits.slice(-6))}`;
  return [...digits].map((char, i) => {
    const digit = Number(char), place = digits.length - 1 - i;
    if (digit === 0) return '';
    if (place === 1) return (digit === 1 ? '' : digit === 2 ? 'ยี่' : THAI[digit]) + PLACES[1]!;
    return (place === 0 && digit === 1 && Number(digits) > 1 ? 'เอ็ด' : THAI[digit]!) + PLACES[place]!;
  }).join('');
}
function baht(value: number): string {
  const [whole, satang] = digitsOf(Math.abs(roundTo(value, 2)), 2);
  const bahts = Number(whole) ? `${thai(whole)}บาท` : '', rest = Number(satang) ? `${thai(String(Number(satang)))}สตางค์` : '';
  return (value < 0 ? 'ลบ' : '') + (bahts || rest ? bahts + (rest || 'ถ้วน') : 'ศูนย์บาทถ้วน');
}

function numberValue(date1904: boolean, source: string, decimal = '.', group = ','): number | CellError {
  const point = decimal[0], comma = group[0];
  if (point === undefined || comma === undefined || point === comma) return VALUE;
  let plain = source.replace(/[ \t\r\n]/g, '');
  if (plain === '') return 0;
  const place = plain.indexOf(point);
  const whole = place < 0 ? plain : plain.slice(0, place), rest = place < 0 ? '' : plain.slice(place + 1);
  if (rest.includes(comma)) return VALUE;
  plain = whole.replaceAll(comma, '') + (place < 0 ? '' : `.${rest}`);
  const percents = plain.match(/(?<!%)%*$/)![0].length;
  plain = plain.slice(0, plain.length - percents);
  if (plain === '') return 0;
  // Also '(5)', '$5', dates and times, as VALUE reads them.
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(plain)) return (percents ? undefined : readNumber(plain, date1904)?.value) ?? VALUE;
  return Number(plain) / 100 ** percents;
}

// ---- joining and splitting ----

function joined(at: At, args: readonly Result[], add: (part: string) => void, inside?: CellError): CellError | undefined {
  for (const arg of args) {
    const values = arg instanceof Reference && arg.areas.length === 1 ? at.book.matrix(arg.areas[0]!) : arg;
    let failure: CellError | undefined;
    eachValue(values, at, (value) => {
      const part = toText(value);
      if (typeof part === 'string') add(part);
      else failure ??= part;
    });
    if (failure && !hasCells(arg)) return failure;
    inside ??= failure;
  }
  return inside;
}

const textsOf = (values: Matrix): string[] => values.values.map((value) => String(toText(value)));

// Where any of the delimiters stands: the first there is, and of several there the longest.
function* delimitersIn(source: string, delimiters: readonly string[], ignoreCase: boolean): Generator<{ readonly at: number; readonly length: number }> {
  const text = ignoreCase ? source.toLowerCase() : source;
  const wanted = (ignoreCase ? delimiters.map((one) => one.toLowerCase()) : [...delimiters]).filter(Boolean).sort((a, b) => b.length - a.length);
  for (let at = 0; at < text.length; ) {
    const found = wanted.find((one) => text.startsWith(one, at));
    if (found) yield { at, length: found.length };
    at += found?.length ?? 1;
  }
}

const beside = (before: boolean) => fn([text, matrix, omittable(number), omittable(integer), omittable(integer), omittable(any)],
  (source, delimiters, count, mode = 0, end = 0, otherwise = NA) => {
    const instance = Math.floor(count ?? 1), wanted = textsOf(delimiters);
    if (instance === 0 || (mode !== 0 && mode !== 1) || (end !== 0 && end !== 1)) return VALUE;
    if (wanted.includes('')) return (instance > 0) === before ? '' : source;
    if (Math.abs(instance) > Math.max(1, source.length) || (count !== undefined && wanted.every((one) => one.length > source.length))) return VALUE;
    const places = [...delimitersIn(source, wanted, mode === 1)];
    if (end) places[instance > 0 ? 'push' : 'unshift'](instance > 0 ? { at: source.length, length: 0 } : { at: 0, length: 0 });
    const place = places.at(instance > 0 ? instance - 1 : instance);
    return !place ? otherwise ?? '' : before ? source.slice(0, place.at) : source.slice(place.at + place.length);
  });

function split(source: string, delimiters: Matrix | undefined, ignoreCase: boolean, ignoreEmpty: boolean): string[] {
  const parts: string[] = [];
  let from = 0;
  if (delimiters) {
    for (const { at, length } of delimitersIn(source, textsOf(delimiters), ignoreCase)) {
      parts.push(source.slice(from, at));
      from = at + length;
    }
  }
  parts.push(source.slice(from));
  return ignoreEmpty ? parts.filter(Boolean) : parts;
}

const exact = (value: Value): string => (typeof value === 'string' ? constantText(value) : String(toText(value === null ? '' : isError(value) ? value.error : value)));
const concise = (value: Value): string => (isError(value) ? value.error : String(toText(value)));
// ARRAYTOTEXT propagates a single cell's error. Errors in an array, even a
// one-element array constant, are part of the text.
const textArray: Param<Matrix> = { takes: 'array', convert: (result, at) => toMatrix(dereference(result, at), at) };

const proper = (source: string): string => source.replaceAll('İ', 'i').replace(/(\p{L})(\p{L}*)/gu,
  (_, first: string, rest: string) => upper(first) + lower(rest));

function code(source: string): number | CellError {
  if (source === '') return VALUE;
  const known = CODES.get(source[0]!);
  return known ?? (source.charCodeAt(0) < 256 ? source.charCodeAt(0) : 63);
}

const replaceAt = (source: string, found: RegExp, index: number, other: string): string =>
  source.slice(0, index) + source.slice(index).replace(new RegExp(found.source, found.flags.replace('g', '')), other);

const dollar = fn([number, optional(integer)], (value, digits = 2) => {
  if (digits > 127) return VALUE;
  const amount = fixed(value, digits, false);
  if (amount.length > LONGEST_NUMBER) return VALUE;
  return amount.startsWith('-') ? `($${amount.slice(1)})` : `$${amount}`;
});

export const functions: Functions = {
  LEN: fnAt([text], (at, source) => countsPoints(at) ? lengthOf(source) : source.length),
  LEFT: fn([text, optional(integer)], (source, count = 1) => count < 0 ? VALUE : source.slice(0, offset(source, count))),
  RIGHT: fn([text, optional(integer)], right),
  MID: fnAt([text, integer, integer], (at, source, start, count) => {
    if (start < 1 || count < 0 || count >= 2 ** 31) return VALUE;
    if (!countsPoints(at)) return source.slice(start - 1, start - 1 + count);
    const from = offset(source, start - 1);
    return source.slice(from, offset(source, count, from));
  }),
  LENB: fn([text], bytesOf),
  LEFTB: fn([text, optional(integer)], (source, count = 1) => (count < 0 ? VALUE : byteSlice(source, 0, count))),
  RIGHTB: fn([text, optional(integer)], (source, count = 1) => (count < 0 ? VALUE : byteSlice(source, Math.max(0, bytesOf(source) - count), bytesOf(source)))),
  MIDB: fn([text, integer, integer], (source, start, count) => (start < 1 || count < 0 ? VALUE : byteSlice(source, start - 1, start - 1 + count))),

  FIND: fnAt([text, text, optional(integer)], position(false)),
  SEARCH: fnAt([text, text, optional(integer)], position(true)),
  FINDB: fn([text, text, optional(integer)], (wanted, source, start = 1) => {
    const place = start < 1 ? VALUE : find(wanted, source, charactersIn(source, start - 1) + 1);
    return typeof place === 'number' ? bytesOf(source.slice(0, place - 1)) + 1 : place;
  }),
  SEARCHB: fnAt([text, text, optional(integer)], (at, wanted, source, start = 1) => {
    const place = start < 1 ? VALUE : search(at, wanted, source, charactersIn(source, start - 1) + 1);
    return typeof place === 'number' ? bytesOf(source.slice(0, place - 1)) + 1 : place;
  }),
  REPLACE: fnAt([text, integer, integer, text], (at, source, start, count, other) => {
    if (start < 1 || count < 0 || start > LONGEST || count > LONGEST) return VALUE;
    const points = countsPoints(at), from = points ? offset(source, start - 1) : start - 1;
    return fitting(source.slice(0, from) + other + source.slice(points ? offset(source, count, from) : from + count));
  }),
  REPLACEB: fn([text, integer, integer, text], (source, start, count, other) =>
    (start < 1 || count < 0 ? VALUE : byteSlice(source, 0, start - 1) + other + byteSlice(source, start - 1 + count, Math.max(start - 1 + count, bytesOf(source))))),
  SUBSTITUTE: fn([text, text, text, optional(noLogical(integer))], (source, old, other, instance) => {
    if (instance !== undefined && instance < 1) return VALUE;
    if (old === '') return source;
    if (instance === undefined) return fitting(source.replaceAll(old, () => other));
    let at = -1;
    for (let i = 0; i < instance; i++) if ((at = source.indexOf(old, at < 0 ? 0 : at + old.length)) < 0) return source;
    return fitting(source.slice(0, at) + other + source.slice(at + old.length));
  }),

  UPPER: fn([text], upper),
  LOWER: fn([text], lower),
  PROPER: fn([text], proper),
  TRIM: fn([text], (source) => source.replace(/ +/g, ' ').replace(/^ | $/g, '')),
  // Calc also removes DEL and the Unicode unassigned category (tdf#97706).
  CLEAN: fnAt([text], ({ book }, source) => book.workbook.dialect === 'opendocument'
    ? source.replace(/[\p{Cc}\p{Cn}]/gu, '') : source.replace(/[\0-\x1f\x80-\x9f]/g, '')),
  REPT: fn([text, integer], (source, count) => (count < 0 || source.length * count > LONGEST ? VALUE : source.repeat(count))),
  EXACT: fn([text, text], (a, b) => a === b),
  T: fn([firstCell(any)], (value) => (typeof value === 'string' || isError(value) ? value : '')),
  CHAR: fnAt([integer], ({ book }, value) => value === 0 && book.workbook.dialect !== 'opendocument' ? VALUE : windows1252[value] ?? VALUE),
  CODE: fn([text], code),
  UNICHAR: fnAt([integer], ({ book }, value) => {
    if (value < 0 || value > 0x10ffff) return VALUE;
    const text = String.fromCodePoint(value);
    if (book.workbook.dialect === 'opendocument') return text;
    if (!value) return VALUE;
    return /[\p{Cs}\p{Noncharacter_Code_Point}]/u.test(text) ? NA : text;
  }),
  UNICODE: fn([text], (source) => source.codePointAt(0) ?? VALUE),
  ASC: fnAt([text], ({ book }, source) => toHalf(source, book.workbook.dialect === 'opendocument')),
  DBCS: fn([text], toFull),
  JIS: fn([text], toFull),
  PHONETIC: fn([text], (source) => source),
  ROT13: fn([text], (source) => source.replace(/[a-z]/gi, (char) => String.fromCharCode(char.charCodeAt(0) + (/[a-m]/i.test(char) ? 13 : -13)))),
  ENCODEURL: fn([text], (source) => {
    const result = encodeURIComponent(source.toWellFormed()).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    return result.length < LONGEST ? result : VALUE; // one less than elsewhere
  }),

  VALUE: fnAt([any], ({ book }, value) => {
    if (typeof value === 'boolean') return VALUE;
    if (typeof value === 'string' && book.workbook.dialect === 'opendocument')
      return readNumber(value, book.date1904, true)?.value ?? VALUE;
    return toNumber(value, book.date1904);
  }),
  NUMBERVALUE: fnAt([text, optional(text), optional(text)], (at, ...args) => numberValue(at.book.date1904, ...args)),
  TEXT: fnAt([scalar, text], (at, value, format) => {
    const { date1904 } = at.book;
    const number = typeof value === 'string' ? readNumber(value, date1904)?.value ?? value : value ?? 0;
    // An empty format hides numbers. Identifiers that cannot be read as numbers stay intact (tdf#131536).
    if (format === '') return typeof number === 'string' ? number : '';
    const code = parseNumberCode(format);
    if (code.sections.some(({ refused }) => refused)) return VALUE;
    const shown = formatValue(number, format, { date1904 });
    if (typeof number === 'number' && shown.text.length > LONGEST_NUMBER) return VALUE;
    if (!shown.overflow) return shown.text;
    // General is the fallback only if no section applies, as in [<10]0 for 12.
    return typeof number === 'number' && sectionFor(code, number) ? VALUE : formatValue(number).text;
  }),
  FIXED: fn([number, omittable(integer), optional(logical)], (value, digits = 2, plain = false) => {
    const shown = digits > 127 ? '' : fixed(value, digits, plain);
    return shown && shown.length <= LONGEST_NUMBER ? shown : VALUE;
  }),
  DOLLAR: dollar,
  USDOLLAR: dollar,
  BAHTTEXT: fn([number], baht),

  CONCATENATE: variadic([], text, (...parts) => fitting(parts.join(''))),
  CONCAT: variadicAt([], raw, (at, ...args) => {
    let result = '';
    return joined(at, args, (part) => void (result += part)) ?? fitting(result);
  }),
  TEXTJOIN: variadicAt([range, omittable(logical)], raw, (at, delimiters, ignoreEmpty = true, ...args) => {
    const between = textsOf(delimiters);
    let result = '', count = 0;
    const failure = joined(at, args, (part) => {
      if (ignoreEmpty && part === '') return;
      result += (count ? between[(count - 1) % between.length] ?? '' : '') + part;
      count++;
    }, delimiters.values.find(isError));
    return failure ?? joining(result);
  }),
  TEXTBEFORE: beside(true),
  TEXTAFTER: beside(false),
  TEXTSPLIT: fn([text, omittable(matrix), omittable(matrix), omittable(logical), omittable(integer), omittable(any)],
    (source, columns, rows, ignoreEmpty = false, mode = 0, padding = NA) => {
      if ((!columns && !rows) || [columns, rows].some((list) => list && textsOf(list).includes(''))) return VALUE;
      const lines = split(source, rows, mode === 1, ignoreEmpty).map((line) => split(line, columns, mode === 1, ignoreEmpty));
      return lines.length && lines.some((line) => line.length) ? Matrix.from(lines, padding) : CALC;
    }),
  VALUETOTEXT: fn([any, omittable(integer)], (value, format = 0) => (format === 1 ? joining(exact(value)) : format === 0 ? concise(value) : VALUE)),
  ARRAYTOTEXT: fn([textArray, omittable(integer)], (values, format = 0) => {
    if (format !== 0 && format !== 1) return VALUE;
    if (values.size > LONGEST) return CALC; // there is a comma after each
    const all = values.stored();
    return joining(format === 0 ? all.values.map(concise).join(', ') : `{${all.toRows().map((row) => row.map(exact).join(',')).join(';')}}`);
  }),

  REGEXTEST: fn([text, text, omittable(integer)], (source, pattern, mode = 0) => {
    const found = regex(pattern, { ignoreCase: mode === 1 });
    return isError(found) ? found : found.test(source);
  }),
  REGEXEXTRACT: fn([text, text, omittable(integer), omittable(integer)], (source, pattern, what = 0, mode = 0) => {
    const found = regex(pattern, { ignoreCase: mode === 1, all: what === 1 });
    if (isError(found)) return found;
    if (what === 1) {
      const all = [...source.matchAll(found)].map(([whole]) => whole);
      return all.length ? Matrix.row(all) : NA;
    }
    const match = source.match(found);
    return !match ? NA : what === 2 ? (match.length > 1 ? Matrix.row(match.slice(1).map((part) => part ?? '')) : NA) : match[0];
  }),
  REGEXREPLACE: fn([text, text, text, omittable(integer), omittable(integer)], (source, pattern, other, occurrence = 0, mode = 0) => {
    const found = regex(pattern, { ignoreCase: mode === 1, all: true });
    if (isError(found)) return found;
    if (occurrence === 0) return fitting(source.replace(found, other));
    const matches = [...source.matchAll(found)];
    const match = matches.at(occurrence > 0 ? occurrence - 1 : occurrence);
    if (!match) return source;
    return replaceAt(source, found, match.index, other);
  }),
  // LibreOffice's: with a replacement, and 'g' or the number of the match to replace.
  REGEX: fn([text, text, omittable(any), omittable(any)], (source, pattern, other, which) => {
    const all = which === 'g';
    const found = regex(pattern, { all: true });
    if (isError(found)) return found;
    const matches = [...source.matchAll(found)];
    const instance = typeof which === 'number' ? Math.trunc(which) : 1;
    if (other === undefined || other === null) return instance === 0 ? source : matches[instance - 1]?.[0] ?? NA;
    if (isError(other)) return other;
    const replacement = String(toText(other)).replace(/\\(\d)/g, '$$$1');
    if (all) return source.replace(found, replacement);
    const match = matches[instance - 1];
    if (instance === 0 || !match) return source;
    return replaceAt(source, found, match.index, replacement);
  }),
};
