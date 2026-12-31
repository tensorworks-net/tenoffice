// Values as texts, by format pictures like Excel's: `0.00 u` with the unit behind it, `# #/# u` in fractions, `MMM d, yyyy`,
// and `@` for texts. In front may stand what the number is in, and what it is to be shown in: `<FT,IN>0.0 u`.
import { entryOf } from '../../core/entries.ts';
import { languageId, languageTag } from '../languages.ts';
import { storedCurrency } from './currency.ts';
import { dateOf, daysOf } from './dates.ts';
import { formatNumber } from './numbers.ts';
import { UNITS, unitNamed, unitOf, type Unit } from './units.ts';
import { errorOf, isCurrency, numberOf, textOf, type Value } from './value.ts';

const PICTURES: Readonly<Record<number, string>> = {
  0: '0.####', 1: '0.#### u', 2: '0', 3: '0 u', 4: '0.0', 5: '0.0 u', 6: '0.00', 7: '0.00 u', 8: '0.000', 9: '0.000 u', 10: '<,FEET/INCH>0.000 u', 11: '<,rad>0.#### u', 12: '<,deg>0.# u',
  13: '<,FEET/INCH># #/# u', 14: '<,FEET/INCH># #/## u', 15: '0 #/#', 16: '0 #/# u', 17: '0 #/##', 18: '0 #/## u',
  20: 'ddddd', 21: 'dddddd', 22: 'M/d/yy', 23: 'MM/dd/yy', 24: 'MMM d, yyyy', 25: 'MMMM d, yyyy', 26: 'd/M/yy', 27: 'dd/MM/yy', 28: 'd MMM, yyyy', 29: 'd MMMM, yyyy',
  30: 'T', 31: 'h:mm', 32: 'hh:mm', 33: 'H:mm', 34: 'HH:mm', 35: 'h:mm tt', 36: 'hh:mm tt', 37: '@', 38: '@-', 39: '@+',
  200: 'ddddd', 201: 'dddddd', 202: 'MMMM d, yyyy', 203: 'M/d/yy', 204: 'yyyy-MM-dd', 205: 'd-MMM-yy', 206: 'M.d.yyyy', 207: 'MMM. d, yy', 208: 'd MMMM yyyy', 209: 'MMMM yy', 210: 'MMM-yy',
  211: 'ddddd h:mm tt', 212: 'ddddd h:mm:ss tt', 213: 'h:mm tt', 214: 'h:mm:ss tt', 215: 'HH:mm', 216: 'HH:mm:ss', 217: 'ddddd', 218: 'ddddd', 219: 'ddddd',
};
export const fieldPicture = (index: number): string =>
  !Number.isInteger(index) || !Object.hasOwn(PICTURES, index) ? '0' : index <= 18 ? `esc(${index})` : index <= 39 ? PICTURES[index]! : `{<${index}>}`;

const LONGEST = 255;                       // letters of a picture; those that people write have twenty

interface FormatOptions {
  readonly from?: string;
  readonly to?: string;
  readonly unit?: Unit | undefined;        // what the value is in by itself, as its cell says
  readonly language?: string | number;     // Char.LangID has a name, FORMATEX usually has a number
}

const DEFAULT = 'en-US';
const LITERAL = /"[^"]*"|'[^']*'|\\./gs;

function localeOf(language: string | number): string {
  const id = Number(language) || languageId(String(language));
  return id ? languageTag(id)?.split('_')[0] ?? DEFAULT : DEFAULT;
}

// The two ways to name a built-in picture have different defaults (MS-VSDX, vFormatString).
function pictureOf(index: number, escape: boolean, value: Value, unit?: Unit): string {
  if (index === 1 && unit === UNITS['DATE']) return PICTURES[20]!;
  if (escape && index > 18) return PICTURES[0]!;
  if (index >= 40 && index <= 81) return PICTURES[200]!;
  return PICTURES[index] ?? (unit?.dimension === 'time' ? PICTURES[200]! : typeof value === 'number' || isCurrency(value) ? PICTURES[0]! : '');
}

// Text fields can inherit a system short-date picture from a master. Its
// example can record an ISO preference even when Char.LangID is en-US.
export function formatField(value: Value, picture: string, unit: string | undefined, language: string | number, example = '', weekday?: number): string {
  if (unit === 'STR' && typeof value === 'string' && /^(?:esc\(0\)|\{<0>\})$/i.test(picture)) return value;
  // Old system pictures can display a five-digit year cached by Visio
  // when a DATE formula underflows. Office date pictures leave it blank.
  if (unit === 'DATE' && typeof value === 'string' && /^\d{5}-/.test(value)) {
    const stored = daysOf(value, true);
    if (stored === undefined || /^\{<2\d\d>\}$/.test(picture)) return '';
    // The weekday still comes from the signed serial, while the remaining
    // date components come from the saved extended date.
    if (picture === 'dddddd' && weekday !== undefined) return formatDate(stored, picture, localeOf(language), false, dateOf(weekday));
    value = stored;
  }
  const system = /^\{<(200|211|212)>\}$/.exec(picture)?.[1];
  if ((system || picture === 'ddddd') && /^\d{4}-\d\d-\d\d(?:$| )/.test(example)) {
    if (system && typeof value === 'number' && value < 0) return '';
    picture = (system ? PICTURES[Number(system)]! : picture).replace('ddddd', 'yyyy-MM-dd');
  }
  return formatValue(value, picture || '@', { unit: unitNamed(unit), language });
}

export function formatValue(value: Value, picture: string, { from = '', to = '', unit, language = '' }: FormatOptions = {}): string {
  if (!picture) return '';
  if (picture.length > LONGEST) throw errorOf('#VALUE!');
  if (unit === UNITS['CY'] && typeof value === 'string') value = storedCurrency(value) ?? value;
  const code = isCurrency(value) ? value.currency : undefined;
  if (code) unit = UNITS['CY'];
  const locale = language ? localeOf(language) : DEFAULT;
  const cast = /^<([^,<>]*),([^<>]*)>/.exec(picture);
  if (cast) picture = picture.slice(cast[0].length);
  const builtin = /^\{<(\d+)>\}$|^esc\((\d+)\)$/i.exec(picture);
  const index = builtin && Number(builtin[1] ?? builtin[2]);
  let format = builtin ? pictureOf(index!, builtin[1] === undefined, value, unit) : picture;
  if (!format) return '';
  const inner = /^<([^,<>]*),([^<>]*)>/.exec(format);
  if (inner) format = format.slice(inner[0].length);
  const source = unitOf(from || cast?.[1] || inner?.[1] || ''), shown = unitOf(to || cast?.[2] || inner?.[2] || '');
  const office = /^\{\{(.*)\}\}$/s.exec(format);
  if (office) format = office[1]!;
  const codes = format.replace(LITERAL, '');
  if (codes.includes('@') && (typeof value === 'string' || !codes.includes(';'))) return formatText(textOf(value), format, locale);
  if (typeof value === 'string') {
    if (unit === UNITS['DATE']) value = daysOf(value) ?? value;
    if (typeof value === 'string' && (Number.isNaN(Number(value)) || !value.trim())) return value;
  }
  const number = numberOf(value) * (unit ? 1 : source?.size ?? 1), last = shown ?? unit ?? source;
  if (/[dDMyYHhmSsTtwWcC]/.test(codes) && !/[0#]/.test(codes)) {
    if (index !== null && index >= 200 && index <= 219 && number < 0) return '';
    return formatDate(number, format, locale, !!office);
  }
  return formatNumber(number / (last?.size ?? 1), sectionsOf(format), last, {
    locale, localized: !!language && language !== '0' && language !== 'x-none', code, field: index !== null && index <= 18 ? index : undefined,
  });
}

// A semicolon between quotes is part of what is shown.
function sectionsOf(format: string): string[] {
  const parts: string[] = [];
  let at = 0;
  for (const match of format.matchAll(/"[^"]*"|'[^']*'|\\.|;/gs)) {
    if (match[0] !== ';') continue;
    parts.push(format.slice(at, match.index));
    at = match.index + 1;
  }
  parts.push(format.slice(at));
  return parts;
}

function formatText(text: string, format: string, locale: string): string {
  const section = sectionsOf(format)[3] ?? format;
  return section.replace(/"([^"]*)"|'([^']*)'|\\(.)|@([+-]?)/gs, (_, quoted?: string, single?: string, escaped?: string, change?: string) =>
    quoted ?? single ?? escaped ?? (change === '+' ? text.toLocaleUpperCase(locale) : change === '-' ? text.toLocaleLowerCase(locale) : text));
}

// ---- dates ----

const two = (value: number): string => String(value).padStart(2, '0');
const ELAPSED: Readonly<Record<string, number>> = { y: 365 * 86400, w: 7 * 86400, d: 86400, h: 3600, m: 60, s: 1 };
const DATE_PARTS = /"([^"]*)"|'([^']*)'|\\(.)|\[([yYwWdDhHms]{1,2})\]|(am\/pm|AM\/PM|d{1,6}|D{1,6}|w{1,2}|W{1,2}|M{1,4}|y{1,4}|Y{1,4}|h{1,2}|H{1,2}|m{1,4}|s{1,2}|S{1,2}|t{1,2}|T|[cC])/gs;
const DATE_FORMATS = {
  short: { year: 'numeric', month: '2-digit', day: '2-digit' }, long: { dateStyle: 'full' }, time: { timeStyle: 'medium' },
  MMM: { month: 'short' }, MMMM: { month: 'long' }, ddd: { weekday: 'short' }, dddd: { weekday: 'long' },
} satisfies Record<string, Intl.DateTimeFormatOptions>;
const dates = new Map<string, Intl.DateTimeFormat>();

function formatDate(days: number, format: string, locale: string, office: boolean, weekday?: Date): string {
  const date = dateOf(days);
  if (Number.isNaN(date.getTime())) return '';
  const day = date.getUTCDate(), month = date.getUTCMonth() + 1, year = date.getUTCFullYear(), hour = date.getUTCHours(), half = hour % 12 || 12, period = hour < 12 ? 'AM' : 'PM';
  const minute = date.getUTCMinutes(), second = date.getUTCSeconds();
  const named = (part: keyof typeof DATE_FORMATS): string => {
    const key = locale + part;
    let formatter = dates.get(key);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...DATE_FORMATS[part] });
      dates.set(key, formatter);
    }
    if (part === 'long' && weekday)
      return formatter.formatToParts(date).map(({ type, value }) => type === 'weekday' ? named('dddd') : value).join('');
    return formatter.format(part === 'dddd' && weekday ? weekday : date);
  };
  const short = (): string => locale === DEFAULT ? `${month}/${day}/${year}` : named('short');
  const long = (): string => named('long');
  const time = (): string => locale === DEFAULT ? `${half}:${two(minute)}:${two(second)} ${period}` : named('time');
  const shown: Readonly<Record<string, string>> = {
    d: String(day), dd: two(day), M: String(month), MM: two(month), y: String(year % 100), yy: two(year % 100), yyyy: String(year).padStart(4, '0'),
    h: String(half), hh: two(half), H: String(hour), HH: two(hour), m: String(minute), mm: two(minute), s: String(second), ss: two(second),
    t: period[0]!, tt: period, 'am/pm': period, 'AM/PM': period,
  };
  const twelve = !office || /am\/pm|tt/i.test(format);
  let afterHour = false;
  return format.replace(DATE_PARTS, (_, quoted?: string, single?: string, escaped?: string, elapsed?: string, part?: string, at?: number) => {
    if (part === undefined && elapsed === undefined) return quoted ?? single ?? escaped!;
    if (elapsed) {
      const seconds = Math.round(days * 86400), divisor = entryOf(ELAPSED, elapsed[0]!.toLowerCase())!;
      return String(Math.trunc(seconds / divisor)).padStart(elapsed.length, '0');
    }
    let code = part!.replace(/[DYWS]/g, (one) => one.toLowerCase());
    // In an Office picture, m is the month except after hours or before seconds. Visio itself distinguishes M and m.
    if (office && code.startsWith('m') && !afterHour && !/^:s/i.test(format.slice(at! + code.length))) code = code.toUpperCase();
    if (!twelve && code.startsWith('h')) code = code.toUpperCase();
    afterHour = /^[hH]/.test(code);
    switch (code) {
      case 'ddd': case 'w': return named('ddd');
      case 'dddd': case 'ww': return named('dddd');
      case 'MMM': case 'MMMM': return named(code);
      case 'ddddd': return short();
      case 'dddddd': return long();
      case 'T': return time();
      case 'c': return hour || minute || second ? `${short()} ${time()}` : short();
      case 'C': return `${long()} ${time()}`;
      default: return entryOf(shown, code) ?? code;
    }
  });
}
