import { expect, test } from 'vitest';
import { drawingOf, shapeOf, viewIn } from '../testing.ts';
import { dayOf } from './dates.ts';
import { fieldPicture, formatValue } from './format.ts';
import { placeOf } from './parse.ts';
import { unitNamed } from './units.ts';

const when = dayOf(2024, 3, 2) + (18 * 3600 + 5 * 60 + 4) / 86400;

test('the dates and times on the Insert Field menu, including the long date and ISO choices', () => {
  const shown = (index: number): string => formatValue(when, fieldPicture(index));
  expect([200, 201, 202, 204, 205, 209, 211, 212, 213, 214, 215, 216].map(shown)).toEqual([
    '3/2/2024', 'Saturday, March 02, 2024', 'March 2, 2024', '2024-03-02', '2-Mar-24', 'March 24',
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

test('the German timeline picture of tdf#76829 and the language argument of FORMATEX', () => {
  expect(formatValue(when, '{{dddd, d. MMMM yyyy}}', { language: 'de-DE' })).toBe('Samstag, 2. März 2024');
  const shape = shapeOf('1', { Caption: ['', 'FORMATEX(DATE(2015,7,6),FIELDPICTURE(200),,,User.LCID)'] }, { sections: { User: { rows: { LCID: { cells: { Value: { value: 1031 } } } } } } });
  expect(viewIn(drawingOf([shape]), '1', true).value(placeOf('Caption'))).toBe('06.07.2015');
});

test('literal text and semicolons in pictures are left alone', () => {
  expect(formatValue('Blue', '"@ is "@ \\@ @-')).toBe('@ is Blue @ blue');
  expect(formatValue('Blue', '0.00;;;"Value; "@+')).toBe('Value; BLUE');
  expect(formatValue(1, '0.00;;;@')).toBe('1.00');
  expect(formatValue('i', '@+', { language: 1055 })).toBe('İ');
});
