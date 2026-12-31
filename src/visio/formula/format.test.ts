import { expect, test } from 'vitest';
import { drawingOf, shapeOf, viewIn } from '../testing.ts';
import { dayOf } from './dates.ts';
import { fieldPicture, formatField, formatValue } from './format.ts';
import { placeOf } from './parse.ts';
import { unitNamed } from './units.ts';

const when = dayOf(2024, 3, 2) + (18 * 3600 + 5 * 60 + 4) / 86400;

test('the dates and times on the Insert Field menu, including the long date and ISO choices', () => {
  const shown = (index: number): string => formatValue(when, fieldPicture(index));
  expect([200, 201, 202, 204, 205, 209, 211, 212, 213, 214, 215, 216].map(shown)).toEqual([
    '3/2/2024', 'Saturday, March 2, 2024', 'March 2, 2024', '2024-03-02', '2-Mar-24', 'March 24',
    '3/2/2024 6:05 PM', '3/2/2024 6:05:04 PM', '6:05 PM', '6:05:04 PM', '18:05', '18:05:04',
  ]);
  expect(formatValue(when, 'w ww h:mm am/pm')).toBe('Sat Saturday 6:05 PM');
  expect(formatValue(when, 'c')).toBe('3/2/2024 6:05:04 PM');
  expect(formatValue(Math.floor(when), 'c')).toBe('3/2/2024');
  expect(formatValue('1899-12-30T00:00:00', '{<204>}', { unit: unitNamed('DATE') })).toBe('1899-12-30');
  expect(formatValue(when, '{{dd/mm/yyyy hh:mm:ss}}')).toBe('02/03/2024 18:05:04');
});

test('unknown pictures use the defaults for the kind of value and the form of the picture', () => {
  expect(formatValue(2.25, 'esc(201)')).toBe('2.25');
  expect(formatValue(2.25, '{<999>}')).toBe('2.25');
  expect(formatValue(when, '{<999>}', { unit: unitNamed('DATE') })).toBe('3/2/2024');
  expect(formatValue('abc', '{<999>}')).toBe('');
});

test('elapsed hours, minutes and seconds do not start over at midnight', () => {
  const elapsed = 2 + (3 * 3600 + 7 * 60 + 59) / 86400;
  expect(formatValue(elapsed, '[h]:mm:ss')).toBe('51:07:59');
  expect(formatValue(elapsed, '[dd] [mm] [ss]')).toBe('02 3067 184079');
});

test('optional decimal places and long grouped integers', () => {
  expect(formatValue(1234567.5, '#,##0.0#0##')).toBe('1,234,567.500');
  expect(formatValue(12, '0.' + '#'.repeat(250))).toBe('12');
  expect(formatValue(123, '#,' + '0'.repeat(243))).toBe('000,'.repeat(80) + '123');
  expect(formatValue(1.23e21, '#,##0.00')).toBe('1,230,000,000,000,000,000,000.00');
});

test('the German timeline picture of tdf#76829 and the language argument of FORMATEX', () => {
  expect(formatValue(when, '{{dddd, d. MMMM yyyy}}', { language: 'de-DE' })).toBe('Samstag, 2. März 2024');
  const shape = shapeOf('1', { Caption: ['', 'FORMATEX(DATE(2015,7,6),FIELDPICTURE(200),,,User.LCID)'] }, { sections: { User: { rows: { LCID: { cells: { Value: { value: 1031 } } } } } } });
  expect(viewIn(drawingOf([shape]), '1', true).value(placeOf('Caption'))).toBe('06.07.2015');
});

test('text fields change one letter at a time, retaining the Visio alphabet', () => {
  const change = (text: string, index: number) => formatField(text, fieldPicture(index), 'STR', 'en-US');
  expect(change('Straße café İΣ', 38)).toBe('straße café iσ');
  expect(change('Straße café İΣ', 39)).toBe('STRAßE CAFÉ İΣ');
  expect(change('ΑΒΓΣ ẞ K Ａ 𐐀', 38)).toBe('αβγσ ẞ K ａ 𐐨');
  expect(change('ﬃ µ ſ ΐ ΰ', 39)).toBe('ﬃ µ ſ Ϊ Ϋ');
  expect(change('Ⴀ', 38)).toBe('ა');
  expect(change('ა', 39)).toBe('ა');
  expect(formatField('Iİ', '@-', 'STR', 'tr-TR')).toBe('ıi');
});

test('literal text and semicolons in pictures are left alone', () => {
  expect(formatValue('Blue', '"@ is "@ \\@ @-')).toBe('@ is Blue @ blue');
  expect(formatValue('Blue', '0.00;;;"Value; "@+')).toBe('Value; BLUE');
  expect(formatValue(1, '0.00;;;@')).toBe('1.00');
  expect(formatValue('i', '@+', { language: 1055 })).toBe('İ');
});

function formula(source: string): string {
  const shape = shapeOf('1', { Caption: ['fallback', source] });
  return viewIn(drawingOf([shape]), '1', true).string(placeOf('Caption'));
}

test('FORMAT keeps the unit of a measurement and FORMATEX converts scalar values once', () => {
  expect(formula('FORMAT(250 cm,"0.000 u")')).toBe('250.000 cm');
  expect(formula('FORMAT(12.43in,"# #/4 UU")')).toBe('12 2/4 INCHES');
  expect(formula('FORMATEX(1.5,"0.0 u","ft","in")')).toBe('18.0 in.');
  expect(formula('FORMATEX(-1.5ft,"0.0 u","ft","in")')).toBe('-18.0 in.');
  expect(formula('FORMATEX(50%,"0.0%")')).toBe('50.0%');
  expect(formatValue(288, '<,SQ FT>0.00 u')).toBe('2.00 ft.^2');
  expect(formatValue(0.125, '<,%>0.00u')).toBe('12.50%');
  expect(formatValue(0.125, '0.000"%"')).toBe('0.125%');
});

test('metric labels retain their saved punctuation when the value changes, as in tdf#165700', () => {
  const shape = shapeOf('1', {
    First: ['1200.00 mm.', 'FORMAT(925mm,"#.00 u")'],
    Second: ['1200.00 mm', 'FORMAT(925mm,"#.00 u")'],
    Third: ['1200.00 mm.', 'FORMAT(3m,"0 u")'],
    Size: [0, 'First*1'],
  });
  const view = viewIn(drawingOf([shape]), '1', true);
  expect([view.string('First'), view.string('Second'), view.string('Third')]).toEqual(['925.00 mm.', '925.00 mm', '3 m']);
  expect(view.number('Size')).toBeCloseTo(925 / 25.4);
  expect(formatField(10 / 25.4, '0 u', 'MM', 'en-US', '5 mm.')).toBe('10 mm.');
});

test('FORMAT keeps the unit of a referenced cell after evaluating its value in inches', () => {
  const first = shapeOf('1', { Caption: ['', 'FORMAT(Sheet.2!Width,"0.0 u")'] });
  const second = shapeOf('2', {}, { cells: { Width: { value: 24, unit: 'FT' } } });
  expect(viewIn(drawingOf([first, second]), '1', true).string(placeOf('Caption'))).toBe('2.0 ft.');
});

test('Visio11PlanWithDimensions and angular fields show all the parts of a measurement', () => {
  expect(formatValue(246, fieldPicture(10), { unit: unitNamed('FT') })).toBe('20 ft. 6.000 in.');
  expect(formatValue(12.5, fieldPicture(13))).toBe('1 ft. 1/2 in.');
  expect(formatValue(11.9999, '<,FEET/INCH>0.00 u')).toBe('1 ft. 0.00 in.');
  expect(formula('FORMAT(0ft 11.25in,"#.##u")')).toBe('11.25in.');
  expect(formula('FORMAT(2ft 11.33in,"0.## u")')).toBe('2 ft. 11.33 in.');
  expect(formatValue(1.5, fieldPicture(1), { unit: unitNamed('IN_F') })).toBe('1 1/2 in.');
  expect(formatValue(Math.PI / 648000, fieldPicture(1), { unit: unitNamed('AD') })).toBe('0 deg. 0 \' 1 "');
  expect(formatValue(27 / 72, '<,PICAPOINTS>0 u')).toBe('2 p 3 pt');
});

test('Visio11TextFieldsWithCurrency labels, places, and separators follow the language', () => {
  expect(formatValue(1, '<,$>U #,##0.00')).toBe('$ 1.00');
  expect(formatValue(1, '<,$>#,##0.00 UU')).toBe('1.00 U.S. dollar');
  expect(formatValue(1, '<,$>#,##0.00 UUU')).toBe('1.00 USD');
  expect(formatValue(1, '<,$>#,##0.00 UUU', { language: 'pl-PL' })).toBe('1,00 PLN');
  expect(formula('FORMATEX(1234.56,"<,$>#,##0.00 U",,,1031)')).toBe('1.234,56 €');
});

test('scientific notation and fractions including the five-place denominator limit', () => {
  expect(formatValue(12345.67, '###.#E+0')).toBe('123.5E+2');
  expect(formatValue(0.001234, '0.00e-00')).toBe('1.23e-03');
  expect(formatValue(9.9999, '0.00E+00')).toBe('1.00E+01');
  expect(formatValue(12.43, '# #/#')).toBe('12 3/7');
  expect(formatValue(12.43, '# #/4')).toBe('12 2/4');
  expect(formatValue(2.75, '#/4')).toBe('11/4');
  expect(formatValue(3 + 1 / 65537, '# #/#####')).toBe('3 1/65537');
  expect(() => formatValue(3, '# #/9999999999999999999')).toThrow();
});

test('a dimension can round to sixteenths with or without simplifying the fraction', () => {
  expect(formatValue(12.43, '# #/#4')).toBe('12 1/2');
  expect(formatValue(8, '0 #/#16\\"')).toBe('8"');
  expect(formatValue(0.99, '0/#16')).toBe('1');
  expect(formatValue(1.99, '0 #/#16')).toBe('2');
  expect(formatValue(1.125, '0 #/#16')).toBe('1 1/8');
  expect(formatValue(1.125, '0 #/16')).toBe('1 2/16');
  expect(formatValue(0, '0/#16')).toBe('0');
  expect(formatValue(-3.25, '# #/#16')).toBe('-3 1/4');
  expect(() => formatValue(2, '0 #/#999999')).toThrow();
});

test('rounding at a decimal midpoint after converting a length from inches', () => {
  expect(formatValue(47.834645669291206, '<,CM>0u')).toBe('122cm');
  expect(formatValue(47.83464566, '<,CM>0u')).toBe('121cm');
  expect(formatValue(-1.005, '0.00')).toBe('-1.01');
  expect(formatValue(2.675, '0.00')).toBe('2.68');
});

test('numeric fields switch to scientific notation only when the display cannot represent the value', () => {
  const shown = (value: number, index: number) => formatValue(value, fieldPicture(index));
  expect(shown(0.00005, 0)).toBe('0.0001');
  expect(shown(0.00004999, 0)).toBe('4.999E-5');
  expect(shown(0.000010005, 1)).toBe('1.001e-5');
  expect(shown(-0.0001, 4)).toBe('-1.E-4');
  expect(shown(0.000105, 7)).toBe('1.1e-4');
  expect(shown(0.0000099995, 8)).toBe('1.000E-5');
  expect(shown(0.001, 8)).toBe('0.001');
  expect(shown(1e15, 9)).toBe('1.000e15');
  expect(shown(1e15, 2)).toBe('1000000000000000');
  expect(formatValue(0.0001, '0.0')).toBe('0.0');
  expect(formatField('73.50', 'esc(0)', 'STR', 'en-US')).toBe('73.50');
  expect(formatField('1.23456789E-5', 'esc(0)', undefined, 'en-US')).toBe('1.235E-5');
});

test('Visio field pictures have their own spacing and localized unit labels, including tdf#126292', () => {
  const field = (value: number, unit: string, language = 'pl-PL', picture = 1) => formatField(value, fieldPicture(picture), unit, language);
  expect(field(1, 'DATE')).toBe('31.12.1899');
  expect(field(0.01, 'PER')).toBe('1%');
  expect(field(Math.PI / 180, 'DEG')).toBe('1 deg');
  expect(field(1, 'IN^2')).toBe('1 in^2');
  expect(field(1, 'IN', 'en-US', 3)).toBe('1 in.');
  expect(field(1.25, 'MM', 'en-US', 16)).toBe('31 3/4 mm.');
  expect(field(1 / 2.54, 'CM', 'en-US')).toBe('1 cm.');
  expect(formatField(1 / 2.54, '0 u', 'CM', 'en-US')).toBe('1 cm');
});

test('inherited short date preferences and modern pictures before the date epoch', () => {
  expect(formatField(when, 'ddddd', 'DATE', 'en-US', '2026-01-01')).toBe('2024-03-02');
  expect(formatField(when, '{<212>}', 'DATE', 'en-US', '2026-01-01 1:02:03 AM')).toBe('2024-03-02 6:05:04 PM');
  expect(formatField(when, '{<212>}', 'DATE', 'en-US', '1/1/2026 1:02:03 AM')).toBe('3/2/2024 6:05:04 PM');
  expect(formatField(-1, '{<204>}', 'DATE', 'en-US')).toBe('');
  const beforeEpoch = '30177-04-13T00:00:00';
  expect(formatField(beforeEpoch, 'ddddd', 'DATE', 'en-US', '2026-01-01')).toBe('30177-04-13');
  expect(formatField(beforeEpoch, 'dddddd', 'DATE', 'en-US', '', -1)).toBe('Friday, April 13, 30177');
  expect(formatField(beforeEpoch, '{<201>}', 'DATE', 'en-US')).toBe('');
});
