import { expect, test } from 'vitest';
import { formatValue } from './index.ts';
import { parseInput, type InputOptions } from './input.ts';

// What a cell without a format would show.
const shown = (text: string, options?: InputOptions) => {
  const { value, number } = parseInput(text, options);
  return [value, number && formatValue(value, number).text];
};

test('numbers in all their forms', () => {
  expect(shown('1,234.50')).toEqual([1234.5, '1,234.50']);
  expect(shown('50%')).toEqual([0.5, '50%']);
  expect(shown('$5')).toEqual([5, '$5 ']);
  expect(shown('1 1/2')).toEqual([1.5, '1 1/2']);
  expect(shown('-3')).toEqual([-3, undefined]);
  expect(shown('1e3')).toEqual([1000, '1.00E+03']);
});

test('dates and times', () => {
  expect(shown('3/4/2024')).toEqual([45355, '3/4/2024']);
  expect(shown('12:30')).toEqual([0.5208333333333334, '12:30']);
  expect(shown('4.3.2024', { locale: 'de-DE' })).toEqual([45355, '3/4/2024']);
  expect(shown('04/03/2024', { locale: 'en-GB' })).toEqual([45355, '3/4/2024']);
  expect(shown('2024-03-04', { locale: 'en-GB' })).toEqual([45355, '3/4/2024']);
});

test('dates whose year has one digit, in the order of the place', () => {
  const day = (year: number, month: number, date: number) => Date.UTC(year, month - 1, date) / 86_400_000 + 25_569;
  const value = (text: string, locale: string) => parseInput(text, { locale }).value;
  for (const text of ['1/2/3', '1-2-3']) {
    expect([text, value(text, 'en-US')]).toEqual([text, day(2003, 1, 2)]);
    for (const locale of ['en-GB', 'de-DE', 'fr-FR', 'nl-NL']) expect([text, locale, value(text, locale)]).toEqual([text, locale, day(2003, 2, 1)]);
    for (const locale of ['sv-SE', 'ja-JP']) expect([text, locale, value(text, locale)]).toEqual([text, locale, day(2001, 2, 3)]);
  }
  // With dots only where dates are written so: elsewhere it is the number of a version or a chapter.
  for (const locale of ['de-DE', 'de-CH', 'fi-FI']) expect([locale, value('1.2.3', locale)]).toEqual([locale, day(2003, 2, 1)]);
  for (const locale of ['en-US', 'en-GB', 'fr-FR', 'nl-NL']) expect([locale, value('1.2.3', locale)]).toEqual([locale, '1.2.3']);
});

test('a day and a month without a year, in the order of the place', () => {
  const year = new Date().getFullYear(), day = (month: number, date: number, of = year) => Date.UTC(of, month - 1, date) / 86_400_000 + 25_569;
  const value = (text: string, locale: string) => parseInput(text, { locale }).value;
  expect([value('1/2', 'en-US'), value('1/2', 'en-GB'), value('1-2', 'nl-NL'), value('1/2', 'sv-SE')]).toEqual([day(1, 2), day(2, 1), day(2, 1), day(1, 2)]);
  expect([value('1.2.', 'de-DE'), value('1.2', 'de-DE'), value('1.2', 'de-CH'), value('1.2', 'en-GB')]).toEqual([day(2, 1), day(2, 1), 1.2, 1.2]);
  expect([value('5/13', 'en-GB'), value('5/2024', 'en-GB'), value('31/2', 'en-GB')]).toEqual([day(5, 1, 2013), day(5, 1, 2024), '31/2']);
  expect([value('1 1/2', 'en-GB'), value('1.234', 'de-DE'), value('1,5', 'de-DE')]).toEqual([1.5, 1234, 1.5]);
});

test('numbers as other places write them', () => {
  expect(parseInput('1.234,5', { locale: 'de-DE' }).value).toBe(1234.5);
  expect(parseInput('1 234,5', { locale: 'fr-FR' }).value).toBe(1234.5);
  expect(parseInput('1.5', { locale: 'en-IN' }).value).toBe(1.5);
});

test('formulas, also without the equals sign', () => {
  expect(parseInput('=A1+1')).toEqual({ formula: 'A1+1' });
  expect(parseInput('+A1*2')).toEqual({ formula: 'A1*2' });
  expect(parseInput('-A1')).toEqual({ formula: '-A1' });
  expect(parseInput('=')).toEqual({ value: '=' });
});

test('what is text stays text', () => {
  for (const text of ['hello', '- a list item', '1-800-CALL', '@someone', '12 monkeys'])
    expect(parseInput(text)).toEqual({ value: text });
  expect(parseInput("'0042")).toEqual({ value: '0042', quotePrefix: true });
  expect(parseInput('0042', { number: '@' })).toEqual({ value: '0042' });
});

test('logical values, errors, and nothing', () => {
  expect([parseInput('true'), parseInput('#n/a'), parseInput('')]).toEqual([{ value: true }, { value: { error: '#N/A' } }, {}]);
});

test('in a cell for percentages, 5 is five percent', () => {
  expect(parseInput('5', { number: '0%' })).toEqual({ value: 0.05 });
  expect(parseInput('0.5', { number: '0%' })).toEqual({ value: 0.5 });
});

test('months by their names in the language of the place', () => {
  const day = 45356; // March 5, 2024
  expect(parseInput('5. März 2024', { locale: 'de-DE' }).value).toBe(day);
  expect(parseInput('5 de marzo de 2024', { locale: 'es-ES' }).value).toBe(day);
  expect(parseInput('5 mars 2024', { locale: 'fr-FR' }).value).toBe(day);
  expect(parseInput('5 mrt. 2024', { locale: 'nl-NL' }).value).toBe(day);
  expect(parseInput('Mars 1 ist ein Planet', { locale: 'de-DE' })).toEqual({ value: 'Mars 1 ist ein Planet' });
});
