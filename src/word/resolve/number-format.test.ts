import { expect, test } from 'vitest';
import { cardinalText, formatNumber, NUMBER_FORMATS, ordinal, ordinalText } from './number-format.ts';

const row = (format: string, ...values: number[]): string => values.map((value) => formatNumber(value, format)).join(' ');

test.each([
  ['decimal', [0, 1, 21], '0 1 21'],
  ['decimalZero', [1, 10, 100], '01 10 100'],
  ['upperRoman', [4, 9, 1994], 'IV IX MCMXCIV'],
  ['lowerRoman', [3, 40], 'iii xl'],
  ['upperLetter', [1, 26, 27, 53], 'A Z AA AAA'],
  ['cardinalText', [1, 21, 115, 2000], 'One Twenty-one One hundred fifteen Two thousand'],
  ['ordinalText', [1, 12, 20, 21, 100], 'First Twelfth Twentieth Twenty-first One hundredth'],
  ['chicago', [1, 4, 5], '* § **'],
  ['numberInDash', [3], '- 3 -'],
  ['decimalEnclosedCircle', [1, 20, 21], '① ⑳ 21'],
  ['decimalEnclosedCircleChinese', [10, 11], '⑩ 11'],
  ['ideographDigital', [10, 21], '一〇 二一'],
  ['chineseCounting', [9, 10, 11, 20, 99, 101], '九 十 十一 二十 九十九 一○一'],
  ['chineseCountingThousand', [10, 11, 20, 101, 110, 1005, 10_000, 12_345], '十 十一 二十 一百零一 一百一十 一千零五 一万 一万二千三百四十五'],
  ['chineseLegalSimplified', [1, 10, 105], '壹 壹拾 壹佰零伍'],
  ['ideographLegalTraditional', [2, 3, 12], '貳 叁 壹拾貳'],
  ['japaneseCounting', [10, 100, 111, 2000, 10_000], '十 百 百十一 二千 一万'],
  ['japaneseLegal', [10, 23], '壱拾 弐拾参'],
  ['ideographZodiacTraditional', [1, 11, 60, 61], '甲子 甲戌 癸亥 甲子'],
  ['koreanDigital', [10], '일영'],
  ['koreanLegal', [1, 11, 20, 99], '하나 열하나 스물 아흔아홉'],
  ['ganada', [1, 14, 15], '가 하 가'],
  ['aiueoFullWidth', [1, 46, 47], 'ア ン ア'],
  ['irohaFullWidth', [1, 48], 'イ ン'],
  ['russianUpper', [1, 29, 30], 'А Я АА'],
  ['hebrew1', [1, 10, 15, 16, 21, 100, 401], 'א י טו טז כא ק תא'],
  ['thaiLetters', [1, 41], 'ก ฮ'],
  ['thaiNumbers', [12], '๑๒'],
  ['thaiCounting', [1, 11, 21, 105], 'หนึ่ง สิบเอ็ด ยี่สิบเอ็ด หนึ่งร้อยห้า'],
  ['hindiNumbers', [10], '१०'],
  ['hindiCounting', [5, 99, 100], 'पाँच निन्यानबे एक सौ'],
  ['vietnameseCounting', [15, 21, 105], 'mười lăm hai mươi mốt một trăm lẻ năm'],
  ['hex', [255], 'FF'],
])('%s', (format, values, expected) => {
  expect(row(format, ...values)).toBe(expected);
});

test('every format has something to say about every number up to a hundred', () => {
  for (const format of NUMBER_FORMATS) {
    if (format === 'none' || format === 'bullet') continue;
    for (let value = 1; value <= 100; value++) expect(formatNumber(value, format), `${format} ${value}`).toMatch(/^[^]+$/);
  }
});

test('alphabets have the length that the standard says', () => {
  expect(['aiueo', 'iroha', 'thaiLetters', 'russianLower'].map((format) => new Set(Array.from({ length: 60 }, (_, i) => formatNumber(i + 1, format).replace(/(.)\1+/, '$1'))).size)).toEqual([46, 48, 41, 29]);
});

test('custom formats go by their first number', () => {
  expect(formatNumber(7, 'custom', { custom: '001, 002, 003, ...' })).toBe('007');
});

test('ordinals', () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 112].map((value) => ordinal(value))).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '112th']);
  expect(ordinal(1, 'fr-FR')).toBe('1er');
  expect(ordinal(3, 'de-DE')).toBe('3.');
  expect(ordinalText(1_000_000)).toBe('one millionth');
  expect(cardinalText(342)).toBe('three hundred forty-two');
});
