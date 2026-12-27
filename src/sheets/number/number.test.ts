import { expect, test } from 'vitest';
import {
  builtinCode, builtinId, formatValue, generalText, isDateCode, localCode, localeOfCharset, shortDateCode,
} from './index.ts';

const show = (value: number | string | boolean, code: string, options?: Parameters<typeof formatValue>[2]) =>
  formatValue(value, code, options).text;

test.each([
  [1234.5, '#,##0.00', '1,234.50'],
  [0.5, '#,##0.00', '0.50'],
  [0.5, '#.##', '.5'],
  [5, '000', '005'],
  [5, '???', '  5'],
  [1.005, '0.00', '1.01'],
  [0.256, '0.0%', '25.6%'],
  [1234567, '#,##0,', '1,235'],
  [1234567, '0.0,,"M"', '1.2M'],
  [12345, '0.0,', '12.3'],
  [-5, '0', '-5'],
  [-0.4, '0', '0'],
  [1e15, '0', '1000000000000000'],
  [2813308004, '(###) ###-####', '(281) 330-8004'],
  [5, '0,000', '0,005'],
  [0.00012, '0.000', '0.000'],
  [12.345, '#.0000,', '.0123'],
])('%d as %s is %s', (value, code, text) => {
  expect(show(value, code)).toBe(text);
});

test('sections are for positive, negative, zero and text', () => {
  const code = '0.0;(0.0);"none";"<"@">"';
  expect([5, -5, 0, 'x'].map((value) => show(value, code))).toEqual(['5.0', '(5.0)', 'none', '<x>']);
  expect([5, -5, 'x'].map((value) => show(value, '0;@'))).toEqual(['5', '-5', 'x']);
});

test('conditions pick a section, which stands for the sign only if all its numbers are negative', () => {
  expect([150, 50, -50].map((value) => show(value, '[>100]"big";[<0]"minus "0;0'))).toEqual(['big', '50', 'minus 50']);
  expect(show(-5, '[>100]0;0.0')).toBe('-5.0');
  expect(formatValue(4, '[>5]0;[<3]0').overflow).toBe(true);
});

test('what a cell needs to draw it: color, room and repeated characters', () => {
  expect(formatValue(-5, '_(* 0_);[Red]_(* (0)')).toEqual({
    text: ' (5)',
    color: { rgb: 'FF0000' },
    pads: [{ at: 0, like: '(' }],
    fill: { at: 1, text: ' ' },
  });
  expect(formatValue(1, '[Color 10]0').color).toEqual({ indexed: 17 });
});

test.each([
  [12345.6789, '0.00E+00', '1.23E+04'],
  [0.00012, '0.0E-0', '1.2E-4'],
  [12345.6789, '##0.0E+0', '12.3E+3'],
  [999.96, '##0.0E+0', '1.0E+3'],
  [0, '0.0E+00', '0.0E+00'],
])('scientific: %d as %s is %s', (value, code, text) => {
  expect(show(value, code)).toBe(text);
});

test.each([
  [1.5, '# ?/?', '1 1/2'],
  [0.5, '# ?/?', ' 1/2'],
  [3, '# ?/?', '3    '],
  [1e21, '# ?/?', '1000000000000000000000    '],
  [1.25e25, '# ?/2', '12500000000000000000000000    '],
  [16_383.5, '?/2', '32767/2'],
  [16_384, '?/2', '#######'],
  [2_147_483_646, '?/?', '2147483646/1'],
  [2_147_483_647, '?/?', '#######'],
  [0, '# ?/?', '0    '],
  [0.3, '# ?/?', ' 2/7'],
  [0.1 + 0.2, '# ?/?', ' 1/3'],
  [0.7, '# ?/?', ' 2/3'],
  [3.7, '# ?/?', '3 5/7'],
  [-3.7, '# ?/?', '-3 5/7'],
  [3.7, '?/?', '26/7'],
  [0.024, '# ??/??', '  2/83'],
  [0.03, '# ??/??', '  2/67'],
  [1.25, '# ??/16', '1  4/16'],
  [2.5, '?/?', '5/2'],
  [-1.25, '# ?/4', '-1 1/4'],
  [1, '#\\:#/#', '1'],
  [0.75, '#\\:#/#', '3/4'],
  [0.75, '?\\:?/?', '  3/4'],
  [1, '#\\:#/?', '1    '],
  [0, '# 0/0', '0/1'],
  [0.75, '0\\:#/#', '0:3/4'],
])('fractions: %d as %s is %s', (value, code, text) => {
  expect(show(value, code)).toBe(text);
});

test.each([
  [45292.75, 'yyyy-mm-dd hh:mm', '2024-01-01 18:00'],
  [45292, 'dddd, mmmm d', 'Monday, January 1'],
  [45292.75, 'h:mm AM/PM', '6:00 PM'],
  [45292.75, 'h:mm am/pm', '6:00 PM'],
  [45292.75, 'h:mm a/p', '6:00 p'],
  [1.5, '[h]:mm', '36:00'],
  [60, 'yyyy-mm-dd', '1900-02-29'],
  [0, 'yyyy-mm-dd', '1900-01-00'],
  [0.70707, 'hh:mm:ss.000', '16:58:10.848'],
  [45292, 'mmmmm', 'J'],
  [0.5, 'mm:ss', '00:00'],
])('dates: %d as %s is %s', (value, code, text) => {
  expect(show(value, code)).toBe(text);
});

test('dates in the 1904 system, where they may be negative', () => {
  expect(show(0, 'yyyy-mm-dd', { date1904: true })).toBe('1904-01-01');
  expect(show(-0.5, '[h]:mm', { date1904: true })).toBe('-12:00');
  expect(formatValue(-1, 'yyyy').overflow).toBe(true);
});

test('other languages, calendars and digits', () => {
  expect(show(45356, '[$-407]d. mmmm yyyy')).toBe('5. März 2024');
  expect(show(45356, '[$-419]d mmmm')).toBe('5 марта');
  expect(show(45356, '[$-405]d. mmm yyyy')).toBe('5. bře 2024');
  expect(show(45356, '[$-402]d mmm yyyy')).toBe('5 март 2024');
  expect(show(43831, '[$-411]ggge"年"')).toBe('令和2年');
  expect(show(45356, '[$-107041E]yyyy')).toBe('2567');
  expect(show(123, '[$-D00041E]0')).toBe('๑๒๓');
  expect(show(1204, '[DBNum1][$-804]General')).toBe('一千二百○四');
  expect(show(1234.5, '[$€-407] #,##0.00', { locale: 'de-DE' })).toBe('€ 1.234,50');
});

test('General shows what fits', () => {
  expect(
    [1234.56789012, 123456789012, 0.000012345678, 0.00001, 1 / 3, -1 / 3, 99999999999.9, 1e100].map((value) =>
      generalText(value),
    ),
  ).toEqual(['1234.56789', '1.23457E+11', '1.23457E-05', '0.00001', '0.333333333', '-0.333333333', '1E+11', '1E+100']);
  expect([generalText(1234.567, 6), generalText(1234567, 5), generalText(1234567, 4), generalText(0.0001234, 4)]).toEqual([
    '1234.6', '1E+06', undefined, '0',
  ]);
});

test('logical values and errors do not mind the format', () => {
  expect(show(true, '0.00')).toBe('TRUE');
  expect(formatValue({ error: '#N/A' }, '0.00').text).toBe('#N/A');
});

test('codes that make no sense show something', () => {
  for (const code of [
    '', '[', '"', '\\', '*', '_', ';;;', '0/', 'E+', '[$', '/0', ';', '☃', '0E', '[h', '#/#/#', '0.0.0', '@@;0;0;@',
  ]) {
    for (const value of [1.5, -1.5, 0, 'x']) expect(typeof show(value, code)).toBe('string');
  }
  expect(show(5, ';;;')).toBe('');
});

test('formats that files know by number', () => {
  expect(builtinCode(10)).toBe('0.00%');
  expect(builtinId('0.00%')).toBe(10);
  expect([
    builtinCode(31, 'ja-JP'),
    builtinCode(31),
    builtinCode(32),
    builtinCode(57),
    builtinCode(68),
    builtinCode(68, 'th-TH'),
  ]).toEqual(['yyyy"年"m"月"d"日"', 'm/d/yyyy', 'h:mm:ss', 'm/d/yyyy', '0.00%', 't0.00%']);
  expect([builtinCode(27, localeOfCharset(134)), builtinCode(27, localeOfCharset(0))]).toEqual(['yyyy"年"m"月"', 'm/d/yyyy']);
  expect([shortDateCode('de-DE'), shortDateCode('en-GB'), localCode('m/d/yyyy h:mm', 'de-DE'), localCode('0', 'de-DE')]).toEqual([
    'd.m.yyyy', 'dd/mm/yyyy', 'd.m.yyyy h:mm', '0',
  ]);
});

test('which formats are dates', () => {
  expect(['m/d/yyyy', '[h]:mm', '[$-409]mmm', '0.00', 'General', '"day"0', '[Red]0', '@'].map(isDateCode)).toEqual([
    true, true, true, false, false, false, false, false,
  ]);
});

test('true and false go through the section for text', () => {
  expect(show(true, '0;0;0;"is "@')).toBe('is TRUE');
  expect(show(false, '0.00')).toBe('FALSE');
  expect(show(true, ';;;')).toBe('');
});

test('a unit that is shown in total once is so everywhere', () => {
  expect(show(3.14159, '[h]" of "h:mm')).toBe('75 of 75:23');
});

test('m between seconds and hours is minutes, but behind seconds the month', () => {
  expect(show(45292.75, 's:m:h')).toBe('0:0:18');
  expect(show(45292.75, 'h:mm:ss m/d/yyyy')).toBe('18:00:00 1/1/2024');
});

test('a comma before all digits is only a comma', () => {
  expect(show(1234567, ',0')).toBe(',1234567');
});

test('languages by their names, as later versions of Excel write them, and the dates of the system', () => {
  const day = 43586.6; // May 1, 2019, the first day of Reiwa
  expect(show(day, '[$-en-US]d-mmm-yy')).toBe('1-May-19');
  expect(show(day, '[$-de-DE]d. mmmm yyyy')).toBe('1. Mai 2019');
  expect(show(day, '[$-th-TH,D07]yyyy')).toBe('๒๕๖๒');
  expect(show(day, '[$-ja-JP-x-gannen]ggge"年"m"月"')).toBe('令和元年5月');
  expect(show(5, '[$CHF-de-CH] 0')).toBe('CHF 5');
  expect(show(day, '[$-x-sysdate]dddd, mmmm dd, yyyy')).toBe('Wednesday, May 1, 2019');
  expect(show(day, '[$-xx-YY]yyyy')).toBe('2019');
});

test('Buddhist years are counted from Hijri ones', () => {
  expect([show(100000, 'B2 bbbb eeee yyyy'), show(100000, 'bbbb yyyy')]).toEqual([' 2142 1599 1599', '2716 2173']);
});

test('other calendars, where leap months count', () => {
  expect(show(45056, '[$-130000]yyyy-m-d')).toBe('2023-4-21');            // after the second month came twice
  expect(show(45185, '[$-8040D]d/m/yyyy')).toBe('1/1/5784');              // the Hebrew new year
  expect(show(45371, '[$-80409]d mmmm yyyy')).toBe('10 Adar II 5784');
  expect(show(45371, '[$-160409]d mmmm yyyy')).toBe('1 Farvardin 1403');  // and the Persian one
  expect(show(45371, '[$-50409]yyyy')).toBe('4357');
  expect(show(45026, '[$-1060409]mmmm')).toBe('Ramadan');
});

test('groups of the place', () => {
  expect(show(1234567890.5, '#,##0.0', { locale: 'en-IN' })).toBe('1,23,45,67,890.5');
  expect(show(12, '0,000,000', { locale: 'en-IN' })).toBe('00,00,012');
});

test('numerals that LibreOffice asks for', () => {
  expect(show(1203, '[NatNum1][$-404]0')).toBe('一二○三');
  expect(show(1203, '[NatNum4][$-804]0')).toBe('一千二百○三');
  expect(show(12, '[NatNum1][$-39]0')).toBe('१२');
});

// What Excel gives, from workbooks of its own making.
test.each([
  [123456.789, '#.#e-#', '1.2e5'], [123456.789, '0.0"|"E+"|"0', '1.2|E|+5'], [0.0000123456789, '####.####E+#', '1234.5679E-8'],
  [123456.789, '#,E-#', '1E5'], [123456.789, '#%E-#', '1%E5'], [123456.789, '#######.####E+#', '123456.789E+0'],
  [0, '####.####E-#', '0000.E0'], [0, '?.?E+?', '0. E+0'],
])('exponents: %s as %s is %s', (value, code, text) => {
  expect(show(value, code)).toBe(text);
});

test.each([
  [123123123, '0,q,w,,', '123123q,w,'],
  [123123123, '00,,q,,,q00', '1231231q,q23'],
  [123123123, '0,0,, q,w,,,w,,0,,0', '123,123,1 q,w,w,23'],
  [123123123, ',,,#', ',123123123'],
  [123123123, '###0 ,', '123123123 ,'],
  [1234567, '0.0,,"M"', '1.2M'],
  [1234567, '0,.0', '1234.6'],
])('commas: %s as %s is %s', (value, code, text) => {
  expect(show(value, code)).toBe(text);
});

test('dates and times as the computer of the reader is set', () => {
  const shown = (code: string, locale?: string) => formatValue(46085.6, code, locale === undefined ? {} : { locale }).text;
  const DATE = '[$-F800]dddd, mmmm dd, yyyy', TIME = '[$-F400]h:mm:ss AM/PM';
  expect([
    shown(DATE),
    shown(DATE, 'de-DE'),
    shown(DATE, 'fr-FR'),
    shown(DATE, 'en-GB'),
    shown(DATE, 'ja-JP'),
    shown('[$-x-sysdate]dddd, mmmm dd, yyyy', 'nl-NL'),
  ]).toEqual([
    'Wednesday, March 4, 2026', 'Mittwoch, 4. März 2026', 'mercredi 4 mars 2026', '04 March 2026', '2026年3月4日',
    'woensdag 4 maart 2026',
  ]);
  expect([shown(TIME), shown(TIME, 'de-DE'), shown(TIME, 'ko-KR')]).toEqual(['2:24:00 PM', '14:24:00', '오후 2:24:00']);
  expect(formatValue('x', `${DATE};@`).text).toBe('x');
});

test('the usual short date is that of the reader, others stay as they are', () => {
  const shown = (code: string, locale?: string) => formatValue(46085.6, code, locale === undefined ? {} : { locale }).text;
  expect([
    shown('m/d/yyyy'),
    shown('m/d/yyyy', 'en-US'),
    shown('m/d/yyyy', 'de-DE'),
    shown('m/d/yyyy h:mm', 'en-GB'),
    shown('mm/dd/yyyy', 'de-DE'),
  ]).toEqual(['3/4/2026', '3/4/2026', '4.3.2026', '04/03/2026 14:24', '03/04/2026']);
});
