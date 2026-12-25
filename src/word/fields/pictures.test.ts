import { expect, test } from 'vitest';
import { parseInstruction } from './instruction.ts';
import { format, formatDate, formatPicture, type Locale, parseNumber, shortDate, type Value } from './pictures.ts';

const US: Locale = { language: 'en-US', decimal: '.', group: ',' };
const shown = (value: Value, switches: string): string => format(value, parseInstruction(`X ${switches}`), US);

test('number pictures, with the examples of the standard', () => {
  const cases: [number, string, string][] = [
    [15, '$###', '$ 15'], [9, '00.00', '09.00'], [111053 + 111439, 'x##', '492'], [0.125, '0.00x', '0.125'], [0.75, '.x', '.8'], [2456800, '$#,###,###', '$2,456,800'],
    [-10, '-##', '-10'], [10, '-##', ' 10'], [10, '+##', '+10'], [95.4, '$###.00', '$ 95.40'], [2234.5, '$#,##0.00;-$#,##0.00', '$2,234.50'], [-2234.5, '$#,##0.00;($#,##0.00)', '($2,234.50)'],
    [0, '0;-0;none', 'none'], [38.5, "##0.0'%'", ' 38.5%'], [1234567, '0', '1234567'], [-5, '0', '-5'], [0, '#,##0.00', '   0.00'], [3, "'No. '0", 'No. 3'],
  ];
  for (const [value, picture, text] of cases) expect([picture, formatPicture(value, picture, US)]).toEqual([picture, text]);
});

test('formats by name', () => {
  expect([shown(17, '\\* roman'), shown(17, '\\* ROMAN'), shown(3, '\\* Alphabetic'), shown(32, '\\* Ordinal'), shown(1234.567, '\\* DollarText'), shown(9, '\\* CardText \\* Caps')])
    .toEqual(['xvii', 'XVII', 'C', '32nd', 'one thousand two hundred thirty-four and 57/100', 'Nine']);
  expect([shown('mary o’neil', '\\* Caps'), shown('mary smith', '\\* FirstCap'), shown('Mary', '\\* Upper \\* MERGEFORMAT'), shown('12', '\\* roman'), shown('ab', '\\* roman')])
    .toEqual(['Mary O’neil', 'Mary smith', 'MARY', 'xii', 'ab']);
  expect([shown(10 / 3, ''), shown(4, '')]).toEqual(['3.33', '4']);
});

test('date pictures', () => {
  const date = new Date(2026, 0, 9, 15, 4, 5);
  expect(shown(date, '\\@ "dddd, MMMM d, yyyy \'at\' h:mm am/pm"')).toBe('Friday, January 9, 2026 at 3:04 PM');
  expect(shown(date, '\\@ "ddd dd/MM/yy HH:mm:ss"')).toBe('Fri 09/01/26 15:04:05');
  expect(formatDate(date, 'd MMMM yyyy', 'ru-RU')).toBe('9 января 2026');
  expect(formatDate(date, 'MMMM', 'ru-RU')).toBe('январь');
  expect(formatDate(date, 'd M yyyy', 'en-US', 'islamic-umalqura')).toBe('20 7 1447');
});

test('days without a picture are written as Windows does', () => {
  const day = new Date(2003, 2, 3, 14, 3);
  expect(['en-US', 'en-AU', 'en-GB', 'de-CH', 'fr-FR', 'sv-SE', 'es-MX'].map((language) => shortDate(day, { language }, 'day'))).toEqual(['3/3/2003', '3/03/2003', '03/03/2003', '03.03.2003', '03/03/2003', '2003-03-03', '03/03/2003']);
});

test('numbers in text', () => {
  expect(['$1,200.50', '(3)', '-4 kg', '12%', 'none', '1.', 'about 7 of 9'].map((text) => parseNumber(text, US))).toEqual([1200.5, -3, -4, 0.12, undefined, 1, 7]);
  expect(parseNumber('1.234,5 €', { language: 'de', decimal: ',', group: '.' })).toBe(1234.5);
  expect(parseNumber('1 234,5', { language: 'fr', decimal: ',', group: '\u202f' })).toBe(1234.5);
});
