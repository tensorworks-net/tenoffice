import { expect, test } from 'vitest';
import { formatNumber } from './number-format.ts';
import { listNumber, NUMBER_ERROR, pageNumber } from './sequences.ts';

// Word's saved PDFs of word-page-number-formats and word-page-number-formats2.
test.each([
  ['upperLetter', 780, 'Z'.repeat(30), 'A'],
  ['russianLower', 870, 'я'.repeat(30), 'а'],
  ['upperRoman', 32767, 'M'.repeat(32) + 'DCCLXVII', 'I'],
  ['thaiNumbers', 32767, '๓๒๗๖๗', '๑'],
  ['hindiNumbers', 32767, '३२७६७', '१'],
] as const)('%s lists wrap while unrepresentable page numbers show an error', (format, last, end, first) => {
  expect(pageNumber(last, format)).toBe(end);
  expect(pageNumber(last + 1, format)).toBe(NUMBER_ERROR);
  expect(listNumber(last + 1, format)).toBe(first);
});

test('suppressing a number, showing an error and restarting at one are separate results', () => {
  expect([120, 121, 1234].map((v) => pageNumber(v, 'chicago'))).toEqual(['§'.repeat(30), '*', NUMBER_ERROR]);
  expect([0, 1, 1230, 1231].map((v) => pageNumber(v, 'thaiLetters'))).toEqual(['', 'ก', 'ฮ'.repeat(30), '']);
  expect([0, 1231].map((v) => listNumber(v, 'thaiLetters'))).toEqual([' ', 'ก']);
  expect([0, 37, 38, 1110].map((v) => pageNumber(v, 'hindiVowels'))).toEqual(['', 'ह', 'कक', '']);
  expect(listNumber(1234, 'hindiConsonants')).toBe('अः');
  expect(pageNumber(65536, 'hex')).toBe(NUMBER_ERROR);
  expect(pageNumber(10000, 'japaneseDigitalTenThousand')).toBe(NUMBER_ERROR);
  expect(listNumber(10000, 'japaneseDigitalTenThousand')).toBe('');
  expect(pageNumber(1, 'none')).toBe(NUMBER_ERROR);
  expect(pageNumber(1, 'bullet')).toBe('1');
});

test('the letters of right-to-left counters stand apart and wrap at a different place from Latin letters', () => {
  expect([27, 28, 30, 1177].map((v) => pageNumber(v, 'arabicAbjad'))).toEqual(['ظ', 'غ', 'ب\u200cب', 'أ']);
  expect(listNumber(1234, 'arabicAlpha')).toBe('ب\u200cب\u200cب');
  expect(listNumber(23, 'hebrew2')).toBe('\u200fתא');
  expect(listNumber(1234, 'hebrew1')).toBe('נח');
  expect(pageNumber(399, 'hebrew1')).toBe(NUMBER_ERROR);
  expect(pageNumber(0, 'arabicAlpha')).toBe(NUMBER_ERROR);
});

test('page numbers and list labels have their own digits and words', () => {
  expect(listNumber(101, 'chineseCountingThousand')).toBe('一百〇一');
  expect(listNumber(100_000, 'chineseCountingThousand')).toBe('一十万');
  expect(listNumber(3, 'ideographLegalTraditional')).toBe('參');
  expect(listNumber(11, 'ideographZodiacTraditional')).toBe('甲戍');
  expect(listNumber(10001, 'koreanCounting')).toBe('만일');
  expect(listNumber(101, 'taiwaneseCountingThousand')).toBe('一百零一');
  expect(pageNumber(101, 'taiwaneseCountingThousand')).toBe('一○一');
  expect([999, 1000, 1001].map((v) => pageNumber(v, 'vietnameseCounting'))).toEqual(['chín trăm chín mươi chín', 'một ngàn', 'không']);
  expect(listNumber(1001, 'vietnameseCounting')).toBe('một');
  expect(pageNumber(0, 'koreanDigital2')).toBe('零');
  expect(pageNumber(4, 'cardinalText')).toBe('four');
  expect(listNumber(4, 'cardinalText')).toBe('Four');
  expect(formatNumber(101, 'chineseCountingThousand')).toBe('一百零一');
});
