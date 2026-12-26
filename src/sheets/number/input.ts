// What a person types into a cell, as a value and the format it suggests: '1,234.50', '3/4/2024', '12:30', '50%', '$5', 'TRUE',
// '1 1/2', '=A1+1'. Numbers and dates as Americans write them are read by formula/input.ts; other places are turned into that.
import { daysInMonth } from '../formula/dates.ts';
import { fullYear, readNumber } from '../formula/input.ts';
import type { ErrorCode, Scalar } from '../model.ts';
import { shortDateCode } from './builtin.ts';
import { monthNamed, separatorsOf } from './locale.ts';

export interface CellInput {
  readonly value?: Scalar;                 // neither value nor formula: the cell is to be empty
  readonly formula?: string;
  readonly number?: string;                // a format for a cell that has none
  readonly quotePrefix?: boolean;          // it was typed with a ' in front, to be text
}

export interface InputOptions {
  readonly locale?: string;
  readonly date1904?: boolean;
  readonly number?: string;                // the format the cell has. In '@' all is text, in '0%' a 5 is 5%
}

const ERRORS = /^#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A)$/i;

export function parseInput(text: string, { locale = 'en-US', date1904 = false, number: code }: InputOptions = {}): CellInput {
  if (text === '') return {};
  if (code === '@') return { value: text };
  if (text[0] === "'") return { value: text.slice(1), quotePrefix: true };
  if (text[0] === '=' && text.length > 1) return { formula: text.slice(1) };
  if (/^(?:true|false)$/i.test(text)) return { value: text.toLowerCase() === 'true' };
  if (ERRORS.test(text)) return { value: { error: text.toUpperCase() as ErrorCode } };
  const found = readNumber(locale === 'en-US' ? text : americanized(text, locale), date1904);
  if (found) {
    const value = found.value + 0, { format } = found; // no -0
    if (format === undefined && code?.includes('%') && Math.abs(value) >= 1) return { value: Number(`${value}e-2`) };
    return { value, ...(format && { number: isShortDate(format) ? 'm/d/yyyy' : format }) };
  }
  return /^[-+@](?=.*[A-Za-z(\d])/.test(text) && !/^[-+@]\s|^@\w+$/.test(text)
    ? { formula: text.replace(/^\+/, '') }
    : { value: text };
}

const isShortDate = (code: string): boolean => code === 'm/d/yy' || code === 'm/d/yyyy';

const ENGLISH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Day, month and year in the order of the place, with whatever is between them, as month/day/year. Dots are only between the
// parts of a date where people write it so, and two numbers with one are a number where that is the decimal point.
const DATE = /^(\d{1,4})([./-])\s?(\d{1,2})\2\s?(\d{1,4})\.?(?=\s|$)/, DAY_OR_MONTH = /^(\d{1,2})([./-])\s?(\d{4}|\d{1,2})\.?(?=\s|$)/;
function americanDate(text: string, locale: string): string | undefined {
  const code = shortDateCode(locale), order = code.replace(/[^dmy]|(.)(?=\1)/g, '');
  const hasDots = code.includes('.'), date = DATE.exec(text);
  if (date && (date[2] !== '.' || hasDots)) {
    const parts = [date[1]!, date[3]!, date[4]!], isYearFirst = parts[0]!.length > 2;
    const [year, month, day] = [...'ymd'].map((letter) => parts[(isYearFirst ? 'ymd' : order).indexOf(letter)]);
    return `${month}/${day}/${year}${text.slice(date[0].length)}`;
  }
  const short = DAY_OR_MONTH.exec(text);
  if (!short || (short[2] === '.' && (!hasDots || separatorsOf(locale).decimal === '.'))) return undefined;
  const [, first = '', , second = ''] = short, rest = text.slice(short[0].length);
  if (order.indexOf('d') > order.indexOf('m') || second.length > 2) return `${first}/${second}${rest}`;
  // The day and the month or, where that is none, the month and the year.
  const isDay = Number(second) <= 12 && Number(first) <= daysInMonth(new Date().getFullYear(), Number(second));
  return isDay ? `${second}/${first}${rest}` : Number(first) <= 12 ? `${first}/${fullYear(second)}${rest}` : undefined;
}

function americanized(text: string, locale: string): string {
  const date = americanDate(text, locale);
  if (date !== undefined) return date;
  const words = text.match(/\p{L}[\p{L}\p{M}]*/gu) ?? [],
    month = words.map((word) => monthNamed(word, locale)).find((found) => found !== undefined);
  if (month !== undefined && /\d/.test(text)) { // 5. März 2024, 5 de marzo de 2024
    return text
      .replace(/(\d)\.(?=\s*\p{L})/u, '$1 ')
      .replace(/\p{L}[\p{L}\p{M}]*\.?/gu, (word) =>
        monthNamed(word, locale) ? ENGLISH[month - 1]! : /^de$/i.test(word) ? '' : word,
      )
      .replace(/\s+/g, ' ');
  }
  const { decimal, group } = separatorsOf(locale);
  if (!/^[^\p{L}]*$/u.test(text) || /[:/]/.test(text)) return text;
  const isGroup = (char: string): boolean =>
    char === group || (/\s/.test(group) && /\s/.test(char)) || (group === '’' && char === "'");
  return [...text.replace(/(\d)\s+(?=%|[$€£¥])/g, '$1')]
    .map((char) => (char === decimal ? '.' : isGroup(char) ? ',' : char))
    .join('');
}
