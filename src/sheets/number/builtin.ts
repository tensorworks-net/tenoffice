// The formats that files name by a number only: ECMA-376 part 1, 18.8.30. Those that depend on the country are given as in
// the United States; `localCode` has them for other places.
import { entryOf } from '../../core/entries.ts';
import { dateFormat } from './locale.ts';

const BUILTIN: Readonly<Record<number, string>> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 5: '"$"#,##0_);\\("$"#,##0\\)', 6: '"$"#,##0_);[Red]\\("$"#,##0\\)',
  7: '"$"#,##0.00_);\\("$"#,##0.00\\)', 8: '"$"#,##0.00_);[Red]\\("$"#,##0.00\\)', 9: '0%', 10: '0.00%', 11: '0.00E+00',
  12: '# ?/?', 13: '# ??/??', 14: 'm/d/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM',
  20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yyyy h:mm', 37: '#,##0_);(#,##0)', 38: '#,##0_);[Red](#,##0)', 39: '#,##0.00_);(#,##0.00)',
  40: '#,##0.00_);[Red](#,##0.00)', 41: '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)',
  42: '_("$"* #,##0_);_("$"* \\(#,##0\\);_("$"* "-"_);_(@_)', 43: '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)',
  44: '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0',
  49: '@',
};

// What East Asian and Thai files have at other numbers.
const DATES_ZH = {
  27: 'yyyy"年"m"月"', 28: 'm"月"d"日"', 29: 'm"月"d"日"', 30: 'm/d/yy', 31: 'yyyy"年"m"月"d"日"', 32: 'h"时"mm"分"', 33: 'h"时"mm"分"ss"秒"',
  34: 'AM/PMh"时"mm"分"', 35: 'AM/PMh"时"mm"分"ss"秒"', 36: 'yyyy"年"m"月"',
};
const LOCAL: Readonly<Record<string, Readonly<Record<number, string>>>> = {
  'zh-Hans': {
    ...DATES_ZH,
    50: 'yyyy"年"m"月"', 51: 'm"月"d"日"', 52: 'yyyy"年"m"月"', 53: 'm"月"d"日"', 54: 'm"月"d"日"', 55: 'AM/PMh"时"mm"分"',
    56: 'AM/PMh"时"mm"分"ss"秒"', 57: 'yyyy"年"m"月"', 58: 'm"月"d"日"',
  },
  'zh-Hant': {
    27: '[$-404]e/m/d', 28: '[$-404]e"年"m"月"d"日"', 29: '[$-404]e"年"m"月"d"日"', 30: 'm/d/yy', 31: 'yyyy"年"m"月"d"日"',
    32: 'hh"時"mm"分"', 33: 'hh"時"mm"分"ss"秒"', 34: 'AM/PMhh"時"mm"分"', 35: 'AM/PMhh"時"mm"分"ss"秒"', 36: '[$-404]e/m/d',
    50: '[$-404]e/m/d', 51: '[$-404]e"年"m"月"d"日"', 52: 'AM/PMhh"時"mm"分"', 53: 'AM/PMhh"時"mm"分"ss"秒"', 54: '[$-404]e"年"m"月"d"日"',
    55: 'AM/PMhh"時"mm"分"', 56: 'AM/PMhh"時"mm"分"ss"秒"', 57: '[$-404]e/m/d', 58: '[$-404]e"年"m"月"d"日"',
  },
  'ja': {
    27: '[$-411]ge.m.d', 28: '[$-411]ggge"年"m"月"d"日"', 29: '[$-411]ggge"年"m"月"d"日"', 30: 'm/d/yy', 31: 'yyyy"年"m"月"d"日"',
    32: 'h"時"mm"分"', 33: 'h"時"mm"分"ss"秒"', 34: 'yyyy"年"m"月"', 35: 'm"月"d"日"', 36: '[$-411]ge.m.d', 50: '[$-411]ge.m.d',
    51: '[$-411]ggge"年"m"月"d"日"', 52: 'yyyy"年"m"月"', 53: 'm"月"d"日"', 54: '[$-411]ggge"年"m"月"d"日"', 55: 'yyyy"年"m"月"',
    56: 'm"月"d"日"', 57: '[$-411]ge.m.d', 58: '[$-411]ggge"年"m"月"d"日"',
  },
  'ko': {
    27: 'yyyy"年" mm"月" dd"日"', 28: 'mm-dd', 29: 'mm-dd', 30: 'mm-dd-yy', 31: 'yyyy"년" mm"월" dd"일"', 32: 'h"시" mm"분"',
    33: 'h"시" mm"분" ss"초"', 34: 'yyyy-mm-dd', 35: 'yyyy-mm-dd', 36: 'yyyy"年" mm"月" dd"日"', 50: 'yyyy"年" mm"月" dd"日"', 51: 'mm-dd',
    52: 'yyyy-mm-dd', 53: 'yyyy-mm-dd', 54: 'mm-dd', 55: 'yyyy-mm-dd', 56: 'yyyy-mm-dd', 57: 'yyyy"年" mm"月" dd"日"', 58: 'mm-dd',
  },
  'th': {
    59: 't0', 60: 't0.00', 61: 't#,##0', 62: 't#,##0.00', 67: 't0%', 68: 't0.00%', 69: 't# ?/?', 70: 't# ??/??', 71: 'd/m/yyyy',
    72: 'd-mmm-yy', 73: 'd-mmm', 74: 'mmm-yy', 75: 'h:mm', 76: 'h:mm:ss', 77: 'd/m/yyyy h:mm', 78: 'mm:ss', 79: '[h]:mm:ss',
    80: 'mm:ss.0', 81: 'd/m/yyyy',
  },
};

const localOf = (locale: string): Readonly<Record<number, string>> | undefined => {
  const { language, script, region } = new Intl.Locale(locale).maximize();
  return entryOf(
    LOCAL,
    language === 'zh' ? `zh-${script === 'Hant' || region === 'TW' || region === 'HK' ? 'Hant' : 'Hans'}` : language,
  );
};

// What the same numbers are elsewhere: the usual format that is nearest.
const range = (from: number, to: number, id: number, step = 0): [number, number][] =>
  Array.from({ length: to - from + 1 }, (_, i) => [from + i, id + i * step]);
const ELSEWHERE: Readonly<Record<number, number>> = Object.fromEntries([
  ...range(27, 31, 14),
  ...range(32, 35, 21),
  [36, 14],
  ...range(50, 58, 14),
  ...range(59, 62, 1, 1),
  ...range(67, 68, 9, 1),
  ...range(69, 70, 12, 1),
  ...range(71, 74, 14, 1),
  ...range(75, 77, 20, 1),
  ...range(78, 80, 45, 1),
  [81, 14],
]);

// The code of a number that a file gives without one. `locale` is where the file is from, as far as one knows.
export function builtinCode(id: number, locale = 'en-US'): string | undefined {
  return BUILTIN[id] ?? localOf(locale)?.[id] ?? BUILTIN[ELSEWHERE[id]!];
}

// Where a file is from, by the character set of its usual font: the codes that Windows has for them.
const PLACES: Readonly<Record<number, string>> = { 128: 'ja-JP', 129: 'ko-KR', 134: 'zh-CN', 136: 'zh-TW', 222: 'th-TH' };
export const localeOfCharset = (charset: number | undefined): string | undefined => PLACES[charset!];

const NUMBERS = new Map(Object.entries(BUILTIN).map(([id, code]) => [code, Number(id)]));
export const builtinId = (code: string): number | undefined => NUMBERS.get(code);

// ---- by country ----

const codes = new Map<string, string>();
const known = (locale: string, kind: string, make: () => string): string => {
  const key = `${kind} ${locale}`, code = codes.get(key) ?? make();
  codes.set(key, code);
  return code;
};

// How Intl writes a date or time in a country, as a code.
const LETTERS: Readonly<Record<string, string>> = {
  year: 'y', month: 'm', day: 'd', weekday: 'd', hour: 'h', minute: 'm', second: 's',
};
function codeOf(locale: string, options: Intl.DateTimeFormatOptions): string {
  const parts = dateFormat(`${locale}-u-ca-gregory-nu-latn`, options).formatToParts(new Date(Date.UTC(2003, 3, 5, 6, 7, 8)));
  return parts.map(({ type, value }) => {
    const letter = LETTERS[type];
    if (type === 'dayPeriod') return 'AM/PM';
    if (letter) return letter.repeat(type === 'year' || type === 'weekday' || /\D/.test(value) ? 4 : value.length);
    return value.replace(/[\u200e\u200f]/g, '').replace(/[^\s\d,./:-]+/g, '"$&"').replace(/\s/g, ' ');
  }).join('');
}

// The short date of a country: 'dd.mm.yyyy'.
export const shortDateCode = (locale: string): string =>
  known(locale, 'date', () => codeOf(locale, { year: 'numeric', month: 'numeric', day: 'numeric' }));

// Windows' long date and time, which [$-F800] and [$-F400] ask for whatever is behind them. Not all countries have the same
// long date there as in Intl.
const LONG_DATES: Readonly<Record<string, string>> = {
  'en-GB': 'dd mmmm yyyy',
  'ja': 'yyyy"\u5e74"m"\u6708"d"\u65e5"',
  'zh': 'yyyy"\u5e74"m"\u6708"d"\u65e5"',
  'ru': 'd mmmm yyyy "\u0433."',
  'sv': '"den" d mmmm yyyy',
};
export const systemCode = (kind: 'date' | 'time', locale: string): string =>
  known(locale, `long ${kind}`, () =>
    kind === 'time'
      ? codeOf(locale, { hour: 'numeric', minute: 'numeric', second: 'numeric' })
      : (entryOf(LONG_DATES, locale) ??
        entryOf(LONG_DATES, locale.split('-')[0]!) ??
        codeOf(locale, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })),
  );

// Formats 14 and 22 mean the date of wherever the workbook is looked at. This is the code to show them with there.
export function localCode(code: string, locale: string): string {
  if (locale === 'en-US' || (code !== BUILTIN[14] && code !== BUILTIN[22])) return code;
  return shortDateCode(locale) + (code === BUILTIN[22] ? ' h:mm' : '');
}
