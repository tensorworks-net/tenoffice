// How the results of fields are written: numbers by \# and dates by \@ pictures, and either or text by \* (§17.16.4).
import { entryOf } from '../../core/entries.ts';
import { formatNumber } from '../resolve/number-format.ts';
import type { Instruction } from './instruction.ts';

export interface Locale {
  readonly language: string;               // 'en-US'
  readonly decimal: string;                // '.'
  readonly group: string;                  // ','
}

// What a language has between the parts of a number. Undefined for one that is none.
const separators = new Map<string, Partial<Record<'decimal' | 'group', string>> | undefined>();
export function separatorsOf(language: string): Partial<Record<'decimal' | 'group', string>> | undefined {
  if (!separators.has(language)) {
    let found: Partial<Record<string, string>> | undefined;
    try {
      found = Object.fromEntries(new Intl.NumberFormat(language).formatToParts(12345.6).map(({ type, value }) => [type, value]));
    } catch { /* no language */ }
    separators.set(language, found);
  }
  return separators.get(language);
}

export type Value = string | number | Date;

// The result as text.
export function format(value: Value, { switches, formats }: Pick<Instruction, 'switches' | 'formats'>, locale: Locale, picture?: string): string {
  if (value instanceof Date) return changeCase(formatDate(value, switches.get('@') || picture || 'M/d/yyyy', locale.language, calendarOf(switches)), formats);
  const pattern = switches.get('#'), number = typeof value === 'number' ? value : pattern || formats.some((name) => numberFormat(name)) ? parseNumber(value, locale) : undefined;
  if (number === undefined) return changeCase(String(value), formats);
  if (pattern) return changeCase(formatPicture(number, pattern, locale), formats);
  for (const name of formats) {
    const text = asNumberFormat(number, name, locale);
    if (text !== undefined) return changeCase(text, formats);
  }
  return typeof value === 'number' ? plain(value, locale) : changeCase(value, formats);
}

export function plain(value: number, { decimal, group }: Locale, decimals = 2, grouped = false): string {
  const [whole = '', fraction] = String(Number(value.toFixed(Math.min(decimals, 20)))).split('.');
  return `${grouped ? whole.replace(/\B(?=(\d{3})+$)/g, group) : whole}${fraction ? decimal + fraction : ''}`;
}

// The number a text begins with or has in it, as in '$1,200.50' or '12%'. Undefined if there is none.
export function parseNumber(text: string, { decimal, group }: Locale): number | undefined {
  const cleaned = text.replaceAll(group === ' ' || group === '\u00a0' || group === '\u202f' ? /(?<=\d)[ \u00a0\u202f](?=\d{3})/g : group, '').replace(decimal, '.');
  const found = /(?:(\()\s{0,9})?(?:(-)\s{0,9})?(?:[^\d\s.()-]\s{0,9})?(-)?(\d+(?:\.\d*)?|\.\d+)\s*(%)?/.exec(cleaned);
  if (!found) return undefined;
  const [, open, before, after, digits] = found, percent = found[5], negative = !!(before ?? after) || (!!open && cleaned.includes(')'));
  return (Number(digits) / (percent ? 100 : 1)) * (negative ? -1 : 1);
}

// The day a text says: '2026-12-25', or as the language writes them, '12/25/2026'. Undefined if it is none.
export function dateIn(text: string, { language }: Pick<Locale, 'language'>): Date | undefined {
  const said = isoDate(text);
  if (said) return said;
  const numbers = /^\s*(\d{1,4})[/. -]+(\d{1,2})[/. -]+(\d{1,4})\s*$/.exec(text)?.slice(1).map(Number);
  if (!numbers) return undefined;
  const order = shortDate(new Date(2003, 3, 5), { language }, 'day').match(/\d+/g)!.map(Number); // the year is 3, the month 4, the day 5
  const [y = 0, m = 0, d = 0] = [2003, 4, 5].map((part) => numbers[order.findIndex((number) => number === part || number === part % 100)]);
  return dateOf(y < 100 ? y + 2000 : y, m, d);
}

// The same for '2026-12-25' and '2026-12-25T08:30:00Z' alone. That is in the time here, whatever zone it says: the dates of
// content controls are of none.
export function isoDate(text: string): Date | undefined {
  const [, year, month, day, time = '0'] = /^\s*(\d{4})-(\d\d?)-(\d\d?)(?:[T ](\d\d?:\d\d(?::\d\d)?)\S*)?\s*$/.exec(text) ?? [];
  return year === undefined ? undefined : dateOf(Number(year), Number(month), Number(day), ...time.split(':').map(Number));
}

const dateOf = (year: number, month: number, day: number, ...time: readonly number[]): Date | undefined =>
  (month >= 1 && month <= 12 && day >= 1 && day <= 31 ? new Date(year, month - 1, day, ...time) : undefined);

// ---- \* ----

// By the names in small letters; that of a few says by its first letter whether the result has capitals.
const FORMATS: Readonly<Record<string, string>> = {
  arabic: 'decimal', roman: 'lowerRoman', alphabetic: 'lowerLetter', ordinal: 'ordinal', cardtext: 'cardinalText', ordtext: 'ordinalText', dollartext: 'dollarText', hex: 'hex', arabicdash: 'numberInDash',
  arabicabjad: 'arabicAbjad', arabicalpha: 'arabicAlpha', bahttext: 'bahtText', chosung: 'chosung', circlenum: 'decimalEnclosedCircle', dbchar: 'decimalFullWidth', ganada: 'ganada',
  gb1: 'decimalEnclosedFullstop', gb2: 'decimalEnclosedParen', gb3: 'decimalEnclosedCircleChinese', gb4: 'ideographEnclosedCircle', hebrew1: 'hebrew1', hebrew2: 'hebrew2',
  hindiarabic: 'hindiNumbers', hindicardtext: 'hindiCounting', hindiletter1: 'hindiVowels', hindiletter2: 'hindiConsonants', iroha: 'irohaFullWidth', aiueo: 'aiueoFullWidth',
  sbchar: 'decimalHalfWidth', thaiarabic: 'thaiNumbers', thaicardtext: 'thaiCounting', thailetter: 'thaiLetters', vietcardtext: 'vietnameseCounting', zodiac1: 'ideographTraditional',
  zodiac2: 'ideographZodiac', zodiac3: 'ideographZodiacTraditional',
};
// Those that depend on the language.
const BY_LANGUAGE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  chinesenum1: { zh: 'chineseCounting', 'zh-TW': 'taiwaneseCounting' }, chinesenum2: { zh: 'chineseLegalSimplified', 'zh-TW': 'ideographLegalTraditional' },
  chinesenum3: { zh: 'chineseCountingThousand', 'zh-TW': 'taiwaneseCountingThousand' },
  dbnum1: { ja: 'ideographDigital', ko: 'koreanDigital' }, dbnum2: { ja: 'japaneseCounting', ko: 'koreanCounting' }, dbnum3: { ja: 'japaneseLegal', ko: 'koreanLegal' },
  dbnum4: { ja: 'japaneseDigitalTenThousand', ko: 'koreanDigital2', 'zh-TW': 'taiwaneseDigital' },
  kanjinum1: { ko: 'koreanDigital', ja: 'ideographDigital', zh: 'chineseCounting', 'zh-TW': 'taiwaneseCounting' },
  kanjinum2: { ko: 'koreanCounting', ja: 'chineseCountingThousand', zh: 'chineseLegalSimplified', 'zh-TW': 'ideographLegalTraditional' },
  kanjinum3: { ko: 'koreanLegal', ja: 'japaneseLegal', zh: 'chineseCountingThousand', 'zh-TW': 'taiwaneseCountingThousand' },
};

export function numberFormat(name: string, language = ''): string | undefined {
  const key = name.toLowerCase(), byLanguage = entryOf(BY_LANGUAGE, key);
  if (byLanguage) return entryOf(byLanguage, language) ?? entryOf(byLanguage, language.slice(0, 2)) ?? Object.values(byLanguage)[0];
  const format = entryOf(FORMATS, key);
  return (key === 'roman' || key === 'alphabetic') && name[0] !== key[0] ? format!.replace('lower', 'upper') : format;
}

// \* CardText and its like, for whole numbers but for DollarText. Undefined for what is no number's format.
export function asNumberFormat(value: number, name: string, { language }: Pick<Locale, 'language'>): string | undefined {
  const format = numberFormat(name, language);
  if (!format) return undefined;
  const written = (number: number, as: string): string => {
    const text = formatNumber(number, as, { language });
    return /Text$/.test(as) ? text.toLowerCase() : text; // lists begin such numbers with a capital, fields do not
  };
  if (format !== 'dollarText') return written(Math.round(value), format);
  const cents = Math.round(value * 100);
  return `${written(Math.trunc(cents / 100), 'cardinalText')} and ${String(Math.abs(cents) % 100).padStart(2, '0')}/100`;
}

const CASES: Readonly<Record<string, (text: string) => string>> = {
  upper: (text) => text.toUpperCase(),
  lower: (text) => text.toLowerCase(),
  firstcap: (text) => text.replace(/[\p{L}\p{N}]/u, (letter) => letter.toUpperCase()),
  caps: (text) => text.replace(/(?<![\p{L}\p{N}'\u2019])\p{L}/gu, (letter) => letter.toUpperCase()),
};
export const changeCase = (text: string, formats: readonly string[]): string => formats.reduce((result, name) => entryOf(CASES, name.toLowerCase())?.(result) ?? result, text);

// ---- \# ----

// '$#,##0.00;($#,##0.00);-': for numbers above zero, below it and zero itself.
export function formatPicture(value: number, picture: string, locale: Locale): string {
  const sections = splitSections(picture), chosen = value < 0 ? sections[1] : value === 0 ? sections[2] : undefined;
  return chosen !== undefined ? fill(Math.abs(value), chosen, locale) : fill(value, sections[0] ?? '', locale);
}

function splitSections(picture: string): string[] {
  const sections = [''];
  let quoted = false;
  for (const character of picture) {
    if (character === "'") quoted = !quoted;
    if (character === ';' && !quoted) sections.push('');
    else sections[sections.length - 1] += character;
  }
  return sections;
}

type Part = { readonly digit: string } | { readonly text: string } | { readonly sign: string };

function fill(value: number, picture: string, { decimal, group }: Locale): string {
  // Letters in quotes are text, and all but digits, signs and separators are as well.
  const parts: Part[] = [];
  let whole = 0, places = 0, point = false, grouped = false, cut = -1, quoted = false;
  for (const character of picture) {
    if (character === "'") quoted = !quoted;
    else if (quoted) parts.push({ text: character });
    else if ('#0x'.includes(character)) {
      if (character === 'x' && !point) cut = whole;
      parts.push({ digit: character });
      if (point) places++;
      else whole++;
    } else if (character === '.' || character === decimal) {
      if (point) parts.push({ text: character });
      else parts.push({ digit: '.' });
      point = true;
    } else if (character === group || character === ',') grouped = true;
    else if (character === '-' || character === '+') parts.push({ sign: character });
    else parts.push({ text: character });
  }
  const [digits = '0', fraction = ''] = Math.abs(value).toFixed(Math.min(places, 20)).split('.');
  const zero = Number(digits) === 0, own = zero ? '' : digits, kept = cut >= 0 ? own.slice(-(whole - cut)) : own;
  const signs = parts.some((part) => 'sign' in part), sign = value < 0 && !(Number(digits) === 0 && Number(fraction) === 0) ? '-' : '';
  // What there are no digits for is a space, or a zero from the first 0 on.
  const needed = whole - parts.filter((part): part is { digit: string } => 'digit' in part).slice(0, whole).findIndex(({ digit }) => digit === '0');
  const least = needed > whole ? 0 : needed, shown = kept.padStart(Math.max(least, 0), '0');
  const all = shown.padStart(whole, ' ');

  let out = '', at = 0, place = 0;
  const separated = (from: number, to: number): string => {
    let text = '';
    for (let i = from; i < to; i++) {
      const left = all.length - i;
      text += all[i] + (grouped && left > 1 && left % 3 === 1 && all[i] !== ' ' ? group : '');
    }
    return text;
  };
  let first = true, before = false;
  for (const part of parts) {
    if ('text' in part) out += part.text;
    else if ('sign' in part) out += sign || (part.sign === '+' && value > 0 ? '+' : ' ');
    else if (part.digit === '.') {
      out += decimal;
      before = true;
    } else if (before) {
      const digit = fraction[place++] ?? '';
      out += part.digit === '#' && !/[1-9]/.test(fraction.slice(place - 1)) ? ' ' : digit;
    } else {
      const next = first ? all.length - whole + 1 : at + 1; // the first place takes all digits there are too many of
      out += separated(at, next);
      at = next;
      first = false;
    }
  }
  return signs || !sign ? out : out.replace(/^(\s*)/, `$1${sign}`);
}

// ---- \@ ----

type Calendar = 'gregory' | 'islamic-civil' | 'islamic-umalqura' | 'indian' | 'buddhist' | 'hebrew';
const CALENDARS: Readonly<Record<string, Calendar>> = { h: 'islamic-civil', s: 'indian', u: 'islamic-umalqura' };
const calendarOf = (switches: ReadonlyMap<string, string>): Calendar => entryOf(CALENDARS, Object.keys(CALENDARS).find((letter) => switches.has(letter)) ?? '') ?? 'gregory';

const two = (value: number | string): string => String(value).padStart(2, '0');

export function formatDate(date: Date, picture: string, language: string, calendar: Calendar = 'gregory'): string {
  const named = (options: Intl.DateTimeFormatOptions, wanted: keyof Intl.DateTimeFormatPartTypesRegistry): string => {
    const parts = formatter(language, calendar, options).formatToParts(date);
    return (parts.find(({ type }) => type === wanted) ?? parts.find(({ type }) => (type as string) === 'relatedYear'))?.value ?? '';
  };
  const inCalendar = (options: Intl.DateTimeFormatOptions, wanted: 'day' | 'month' | 'year'): number => Number(formatter('en-u-nu-latn', calendar, options).formatToParts(date).find(({ type }) => type === wanted)?.value.replace(/\D/g, ''));
  const own = calendar === 'gregory', day = own ? date.getDate() : inCalendar({ day: 'numeric' }, 'day'), month = own ? date.getMonth() + 1 : inCalendar({ month: 'numeric' }, 'month');
  const year = own ? date.getFullYear() : inCalendar({ year: 'numeric' }, 'year'), hour = date.getHours(), withDay = /(^|[^d])d{1,2}([^d]|$)/.test(picture);
  const items: Readonly<Record<string, () => string>> = {
    d: () => String(day), dd: () => two(day), ddd: () => named({ weekday: 'short' }, 'weekday'), dddd: () => named({ weekday: 'long' }, 'weekday'),
    M: () => String(month), MM: () => two(month),
    // Many languages have another form of the month for one with a day.
    MMM: () => named({ month: 'short', ...(withDay && { day: 'numeric' }) }, 'month'), MMMM: () => named({ month: 'long', ...(withDay && { day: 'numeric' }) }, 'month'),
    yy: () => two(year % 100), yyyy: () => String(year),
    h: () => String(hour % 12 || 12), hh: () => two(hour % 12 || 12), H: () => String(hour), HH: () => two(hour), m: () => String(date.getMinutes()), mm: () => two(date.getMinutes()),
    s: () => String(date.getSeconds()), ss: () => two(date.getSeconds()),
  };
  return picture.replace(/'([^']*)'?|am\/pm|AM\/PM|d{1,4}|M{1,4}|[yY]+|D{1,4}|h{1,2}|H{1,2}|m{1,2}|s{1,2}|S{1,2}/g, (item, text?: string) => {
    if (text !== undefined) return text;
    if (/^am\/pm$/i.test(item)) return hour < 12 ? 'AM' : 'PM'; // whichever way it is written
    const key = item.replace(/^[yY]+$/, (years) => (years.length > 2 ? 'yyyy' : 'yy')).replace(/^[DS]+$/, (letters) => letters.toLowerCase());
    return entryOf(items, key)!();
  });
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(language: string, calendar: Calendar, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${language} ${calendar} ${JSON.stringify(options)}`;
  let found = formatters.get(key);
  if (!found) {
    try {
      found = new Intl.DateTimeFormat(language, { calendar, ...options });
    } catch {
      found = new Intl.DateTimeFormat('en-US', { calendar, ...options }); // a language that is none
    }
    formatters.set(key, found);
  }
  return found;
}

// Where Windows, whose settings Word goes by, writes a day in another way than the tables of Unicode have it.
const DAYS: Readonly<Record<string, string>> = {
  cs: 'dd.MM.yyyy', da: 'dd-MM-yyyy', de: 'dd.MM.yyyy', 'en-AU': 'd/MM/yyyy', 'en-IE': 'dd/MM/yyyy', 'en-IN': 'dd-MM-yyyy', es: 'dd/MM/yyyy', he: 'dd/MM/yyyy', hi: 'dd-MM-yyyy',
  id: 'dd/MM/yyyy', ja: 'yyyy/MM/dd', ko: 'yyyy-MM-dd', nb: 'dd.MM.yyyy', 'nl-BE': 'd/MM/yyyy', nn: 'dd.MM.yyyy', no: 'dd.MM.yyyy', pl: 'dd.MM.yyyy', tr: 'd.MM.yyyy', vi: 'dd/MM/yyyy',
};

// The short forms of a language, for fields that do not say how: '12/31/2026', '3:04 PM' and '12/31/2026 3:04:00 PM'.
export type Moment = 'day' | 'time' | 'both';
export function moment(when: Date | string | undefined, usual: Moment, switches: Instruction['switches'], locale: Locale): Date | string | undefined {
  const date = typeof when === 'string' ? new Date(when) : when;
  if (!date || Number.isNaN(date.getTime())) return undefined;
  return switches.get('@') || ['h', 's', 'u'].some((calendar) => switches.has(calendar)) ? date : shortDate(date, locale, usual);
}

export function shortDate(date: Date, { language }: Pick<Locale, 'language'>, which: Moment): string {
  const picture = entryOf(DAYS, language) ?? entryOf(DAYS, language.slice(0, 2));
  const day = (): string => (picture ? formatDate(date, picture, language) : formatter(language, 'gregory', { year: 'numeric', month: 'numeric', day: 'numeric' }).format(date));
  const time = (): string => formatter(language, 'gregory', { hour: 'numeric', minute: '2-digit', ...(which === 'both' && { second: '2-digit' }) }).formatToParts(date)
    .map(({ type, value }) => (type === 'dayPeriod' ? value.toUpperCase() : value)).join('').replaceAll('\u202f', ' ');
  return which === 'day' ? day() : which === 'time' ? time() : `${day()} ${time()}`;
}
