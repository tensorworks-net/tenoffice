// Numbers as text. The number formats of cells belong to sheets, whose formatter comes in through the environment. This
// is what charts do without it: digits, thousands, percent, plain dates and the text around them.
import { entryOf } from '../../entries.ts';
import { calendarDay, isDay } from '../scale.ts';
import type { ChartEnvironment } from './environment.ts';

export const GENERAL = 'General';

// Charts, unlike cells, are saved with the name that the language of the program has for it.
const LOCAL: ReadonlySet<string> = new Set(['G/通用格式', 'G/標準', 'G/표준', 'Standard', 'Standaard', 'Estándar', 'Geral', 'Основной', 'Genel', 'Yleinen', 'Standardowy']);

export function numberText(value: number, format: string | undefined, { formatNumber }: Pick<ChartEnvironment, 'formatNumber'>, date1904 = false): string {
  const code = !format || LOCAL.has(format) ? GENERAL : format;
  return formatNumber ? formatNumber(value, code, date1904) : simpleText(value, code, date1904);
}

export function simpleText(value: number, code: string, date1904 = false): string {
  if (!Number.isFinite(value)) return '';
  if (/^general$/i.test(code) || !code) return generalText(value);
  const sections = splitSections(code);
  const section = value < 0 && sections[1] ? sections[1] : value === 0 && sections[2] ? sections[2] : sections[0]!;
  const size = value < 0 && sections[1] ? -value : value;
  if (isDate(section)) return dateText(size, section, date1904);
  const digits = /[0#?][0#?,.]*/.exec(maskText(section));
  if (!digits) return literal(section);
  const percent = maskText(section).includes('%') ? 100 : 1;
  const [whole = '', fraction = ''] = digits[0].split('.');
  const thousands = /(?<!,),+$/.exec(digits[0])?.[0].length ?? 0; // commas at the end divide by a thousand each
  const least = (fraction.match(/0/g) ?? []).length, most = fraction.replace(/[^0#?]/g, '').length;
  const number = Math.abs(size * percent) / 1000 ** thousands;
  const text = new Intl.NumberFormat('en-US', {
    useGrouping: /[0#?],[0#?]/.test(whole), minimumIntegerDigits: Math.max(1, Math.min(20, (whole.match(/0/g) ?? []).length)),
    minimumFractionDigits: least, maximumFractionDigits: most,
  }).format(number);
  const from = digits.index;
  return (size < 0 && /[1-9]/.test(text) ? '-' : '') + literal(section.slice(0, from)) + text + literal(section.slice(from + digits[0].length));
}

const generalText = (value: number): string => {
  const size = Math.abs(value);
  if (size !== 0 && (size >= 1e11 || size < 1e-9)) return value.toExponential(5).replace(/(?:\.|(?<![.0]))0+e/, 'e').replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E');
  return String(Number(value.toPrecision(size >= 1 ? 10 : 9)));
};

const splitSections = (code: string): string[] => code.match(/(?:"[^"]*"|\\.|[^;"\\])+/g) ?? [code];

// The same text with what is only shown replaced, so that places in it stay.
const maskText = (section: string): string => section.replace(/"[^"]*"|\\.|_.|\*.|\[[^\]]{0,255}\]/g, (part) => '\x01'.repeat(part.length));

const literal = (section: string): string => section
  .replace(/\[\$([^\]-]{0,255})(?:-[^\]]{0,255})?\]|\[[^\]]{0,255}\]/g, (_, currency: string | undefined) => currency ?? '')
  .replace(/_./g, ' ').replace(/\*./g, '').replace(/"([^"]*)"|\\(.)/g, (_, quoted: string | undefined, single: string | undefined) => quoted ?? single ?? '');

export const isDate = (code: string): boolean => /[ymdhs]/i.test(maskText(code).replace(/general/gi, ''));

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const two = (value: number): string => String(value).padStart(2, '0');

const NO_DATE = '########'; // what cells show, too

function dateText(serial: number, section: string, date1904: boolean): string {
  if (!isDay(serial)) return NO_DATE;
  const { year, month, day } = calendarDay(serial, date1904);
  const seconds = Math.round((serial - Math.floor(serial)) * 86400), hour = Math.floor(seconds / 3600), minute = Math.floor(seconds / 60) % 60;
  const weekday = WEEKDAYS[((Math.floor(serial) - 1) % 7 + 7) % 7]!, noon = /am\/pm/i.test(section);
  const names: Readonly<Record<string, string>> = {
    yyyy: String(year), yy: two(year % 100), mmmmm: MONTHS[month]![0]!, mmmm: MONTHS[month]!, mmm: MONTHS[month]!.slice(0, 3), mm: two(month + 1), m: String(month + 1),
    dddd: weekday, ddd: weekday.slice(0, 3), dd: two(day), d: String(day),
    hh: two(noon ? hour % 12 || 12 : hour), h: String(noon ? hour % 12 || 12 : hour), ss: two(seconds % 60), s: String(seconds % 60), 'am/pm': hour < 12 ? 'AM' : 'PM',
  };
  let time = false; // an m after hours or before seconds is minutes
  return literal(section.replace(/"[^"]*"|\\.|\[[^\]]{0,255}\]|am\/pm|y+|m+|d+|h+|s+/gi, (token, at: number) => {
    const name = token.toLowerCase();
    if (!/^[ymdhsa]/.test(name)) return token;
    if (/^m{1,2}$/.test(name) && (time || /^[^a-z]*s/i.test(section.slice(at + token.length)))) { time = false; return name === 'm' ? String(minute) : two(minute); }
    time = name[0] === 'h';
    return entryOf(names, name) ?? (name[0] === 'y' ? String(year) : token);
  }));
}
