import { beforeAll, expect, test } from 'vitest';
import { readFormula } from '../../edit/formulas.ts';
import { FormulaError } from '../parse.ts';
import { allFunctions } from '../metadata/index.ts';
import { sheetOf, workbookOf } from '../testing.ts';
import { callAt, completionsAt } from '../typing.ts';
import { WORDS as DE } from './de.ts';
import { WORDS as FR } from './fr.ts';
import { fromLocal, loadWords, localName, toLocal } from './index.ts';

beforeAll(async () => { await Promise.all(['de', 'fr-FR'].map(loadWords)); });

const pairs = (words: typeof DE) => words.functions.replace(/\n/g, '').split(',').map((pair) => pair.split(' ') as [string, string]);

test('words are loaded for the languages that have a table', async () => {
  expect(await loadWords('de-AT')).toBe(true);
  expect(await loadWords('ja-JP')).toBe(false);
  expect(localName('SUM', 'de-AT')).toBe('SUMME');
  expect(localName('SUM', 'ja-JP')).toBe('SUM');
});

test.each([['de', DE], ['fr', FR]])('%s has one name for each function, and none that is another one in English', (_, words) => {
  const known = allFunctions(), list = pairs(words), translated = new Map(list);
  expect(list.filter(([english, local]) => !known.has(english) || !/^[\p{Lu}\d._]+$/u.test(local))).toEqual([]);
  expect(translated.size).toBe(list.length);
  expect(new Set(translated.values()).size).toBe(list.length);
  expect(list.filter(([english, local]) => local !== english && known.has(local) && !translated.has(local))).toEqual([]);
});

test.each([
  ['de-DE', 'SUM(A1:A9,1.5)', 'SUMME(A1:A9;1,5)'],
  ['de-DE', 'IF(TRUE,"a,b;WAHR",#N/A)', 'WENN(WAHR;"a,b;WAHR";#NV)'],
  ['de-DE', "'SUM(1,2)'!A1+Sheet1!#REF!+#REF!A1", "'SUM(1,2)'!A1+Sheet1!#BEZUG!+#BEZUG!A1"],
  ['de-DE', 'VLOOKUP(1,{1.5,TRUE;2,#N/A},2,FALSE)', 'SVERWEIS(1;{1,5.WAHR;2.#NV};2;FALSCH)'],
  ['fr-FR', 'VLOOKUP(1,{1.5,TRUE;2,"a"},2,FALSE)', 'RECHERCHEV(1;{1,5\\VRAI;2\\"a"};2;FAUX)'],
  ['fr-FR', 'VAR.P(A:A)+VARP(1:1)+TRIM(A1)+MIRR(A1,1,1)', 'VAR.P.N(A:A)+VAR.P(1:1)+SUPPRESPACE(A1)+TRIM(A1;1;1)'],
  ['de-DE', "SUM(T[[#Headers],[a,b]:[#c'[]])+T[#All]+T[@Preis]+T[[#Data] , [x]]", "SUMME(T[[#Kopfzeilen];[a,b]:[#c'[]])+T[#Alle]+T[@Preis]+T[[#Daten] ; [x]]"],
  ['de-DE', '#N/A/A1+#DIV/0!/2', '#NV/A1+#DIV/0!/2'],
  ['de-CH', 'SUM(A1:A9,1.5)', 'SUMME(A1:A9,1.5)'],
  ['de-DE', 'MyMacro(1,2)+Summe+A1#', 'MyMacro(1;2)+Summe+A1#'],
])('%s: %s', (locale, english, local) => {
  expect(toLocal(english, locale)).toBe(local);
  expect(fromLocal(local, locale).formula).toBe(english);
});

test('reads small letters, English functions and both separators of columns', () => {
  const read = (text: string) => readFormula(text, workbookOf([sheetOf('One', {})]), 'de-DE');
  expect(read('summe(a1;wahr;1,5')).toBe('SUM(A1,TRUE,1.5)');
  expect(read('sum({1\\2;3.4})')).toBe('SUM({1,2;3,4})');
  expect(read('SUMME({wahr.falsch;wahr\\falsch})')).toBe('SUM({TRUE,FALSE;TRUE,FALSE})');
});

test('says where the mistake is in what was typed', () => {
  const typed = ' MITTELWERT(1;2)+*3';
  try {
    readFormula(typed, workbookOf([sheetOf('One', {})]), 'de-DE');
    expect.unreachable();
  } catch (error) {
    expect(error instanceof FormulaError && typed.slice(error.at)).toBe('*3');
  }
});

test('positions within a word that has another length stay within it', () => {
  const { formula, toEnglish, toLocal } = fromLocal('=WENN(ISTFEHLER(A1);1,5)', 'de-DE');
  expect(formula).toBe('=IF(ISERROR(A1),1.5)');
  expect([0, 1, 2, 3, 4, 5, 6].map(toEnglish)).toEqual([0, 1, 2, 3, 3, 3, 4]);
  expect(formula.slice(toEnglish(16))).toBe('A1),1.5)');
  expect([1, 3, 4].map(toLocal)).toEqual([1, 5, 6]);
});

test('helps while someone types', () => {
  const book = workbookOf([sheetOf('One', { A1: 'Preis' }, { tables: [{ id: 't', name: 'T', range: 'A1:A3', columns: [{ name: 'Preis' }] }] })]);
  const typed = '=WENN(1,5>A1;MITTELWERT(1,5;2,5;';
  expect(callAt(typed, typed.length, 'de-DE')).toEqual({ name: 'AVERAGE', at: 13, argument: 2 });
  const complete = (text: string) => completionsAt(text, text.length, { workbook: book }, 0, 'de-DE');
  expect(complete('=WENN(A1;summew')).toEqual({ at: 9, end: 15, items: [{ kind: 'function', text: 'SUMMEWENN' }, { kind: 'function', text: 'SUMMEWENNS' }] });
  expect(complete('=T[[#k')?.items).toEqual([{ kind: 'column', text: '#Kopfzeilen' }]);
});
