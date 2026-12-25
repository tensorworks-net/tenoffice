import { expect, test } from 'vitest';
import { codeOfField, fieldOfCode } from './date-fields.ts';

test('fields are written as the styles that LibreOffice knows, and most of them come back', () => {
  const back = Array.from({ length: 13 }, (_, i) => fieldOfCode(codeOfField(`datetime${i + 1}`)).slice(8));
  expect(back.join(' ')).toBe('1 2 4 4 5 4 5 8 8 10 11 12 13');
});

test('a date in another style is the field most like it', () => {
  expect(['DD.MM.YYYY', 'DD.MM.YY', 'YYYY-MM-DD', 'NN DD MMM YY', '[$-407]D. MMMM YYYY', 'DDDD, D. MMMM YYYY', 'HH:MM:SS', 'D MMMM YYYY', undefined].map((code) => fieldOfCode(code)))
    .toEqual(['datetime1', 'datetime1', 'datetime1', 'datetime5', 'datetime3', 'datetime2', 'datetime11', 'datetime3', 'datetime1']);
});
