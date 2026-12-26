// How numbers are written: 'style:num-format' (§19.508), which for all but a few is an example of them, ↔ Word's names.
import { words } from '../../core/odf/values.ts';

const FORMATS = words<string>({
  '1': 'decimal', a: 'lowerLetter', A: 'upperLetter', i: 'lowerRoman', I: 'upperRoman', '': 'none', '01, 02, 03, ...': 'decimalZero', '1st': 'ordinal', First: 'ordinalText', One: 'cardinalText',
  '１, ２, ３, ...': 'decimalFullWidth', '①, ②, ③, ...': 'decimalEnclosedCircle', '一, 二, 三, ...': 'chineseCounting', '壹, 貳, 參, ...': 'ideographLegalTraditional', '壹, 贰, 叁, ...': 'chineseLegalSimplified',
  '甲, 乙, 丙, ...': 'ideographTraditional', '子, 丑, 寅, ...': 'ideographZodiac', '壱, 弐, 参, ...': 'japaneseLegal', 'ア, イ, ウ, ...': 'aiueoFullWidth', 'ｱ, ｲ, ｳ, ...': 'aiueo', 'イ, ロ, ハ, ...': 'irohaFullWidth', 'ｲ, ﾛ, ﾊ, ...': 'iroha',
  '일, 이, 삼, ...': 'koreanCounting', '하나, 둘, 셋, ...': 'koreanDigital2', 'ㄱ, ㄴ, ㄷ, ...': 'chosung', '가, 나, 다, ...': 'ganada', 'أ, ب, ت, ...': 'arabicAlpha', 'א, י, ק, ...': 'hebrew1', 'א, ב, ג, ...': 'hebrew2',
  'ก, ข, ฃ, ...': 'thaiLetters', '๑, ๒, ๓, ...': 'thaiNumbers', 'А, Б, .., Аа, Аб, ... (ru)': 'russianUpper', 'а, б, .., аа, аб, ... (ru)': 'russianLower', 'क, ख, ग, ...': 'hindiConsonants', '१, २, ३, ...': 'hindiNumbers',
  '¹, ², ³, ...': 'decimal', '*, †, ‡, §, **, ††, ...': 'chicago',
});

// Zeros before a number, and Greek letters, which LibreOffice does not know: Word has them as 'custom', by the same kind of example.
export const isCustom = (text: string | undefined): text is string => /^(0{2,}1|α|Α),/.test(text ?? '');

export const readNumberFormat = (text: string | undefined): string | undefined => (text === undefined ? undefined : FORMATS.read(text) ?? 'decimal');
export const writeNumberFormat = (format: string | undefined): string => (format === undefined ? '1' : FORMATS.write(format) ?? '1');
