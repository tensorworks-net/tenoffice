import { expect, test } from 'vitest';
import { codeOfField, fieldOfCode } from './date-fields.ts';

test('each field is what its own code is read as', () => {
  for (let i = 1; i <= 13; i++) expect(fieldOfCode(codeOfField(`datetime${i}`))).toBe(`datetime${i}`);
});

test('a date in another style is the field most like it', () => {
  expect(['DD.MM.YYYY', 'DD.MM.YY', 'YYYY-MM-DD', 'NN DD MMM YY', '[$-407]D. MMMM YYYY', 'DDDD, D. MMMM YYYY', 'HH:MM:SS', undefined].map((code) => fieldOfCode(code)))
    .toEqual(['datetime1', 'datetime1', 'datetime1', 'datetime5', 'datetime3', 'datetime2', 'datetime11', 'datetime1']);
});
