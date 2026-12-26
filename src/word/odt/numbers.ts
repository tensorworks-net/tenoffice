// How numbers are written: 'style:num-format' (§19.508), which for all but a few is an example of them, ↔ Word's names. What Word 2021
// and LibreOffice 26.8 write was asked of both, and all of it is read. The first of a format is written: one that both know if there is any,
// or else LibreOffice's for Western and Russian numbers and signs, and Word's for the rest. The other program shows plain numbers there.
import { entryOf } from '../../core/entries.ts';
import { words } from '../../core/odf/values.ts';

const FORMATS = words<string>({
  '1': 'decimal', a: 'lowerLetter', A: 'upperLetter', i: 'lowerRoman', I: 'upperRoman', '': 'none', '01, 02, 03, ...': 'decimalZero', '1st': 'ordinal', First: 'ordinalText', One: 'cardinalText',
  '１, ２, ３, ...': 'decimalFullWidth', '①, ②, ③, ...': 'decimalEnclosedCircle', '一, 二, 三, ...': 'chineseCounting', '一, 十, 一○○(简), ...': 'chineseCounting', '一, 十, 一百(简), ...': 'chineseCountingThousand', '一, 十, 一○○(繁), ...': 'taiwaneseCounting', '一, 十, 一百(繁), ...': 'taiwaneseCountingThousand', '一, 一○, 一○○(繁), ...': 'taiwaneseDigital',
  '一, 一〇, 一〇〇, ...': 'ideographDigital', '一, 二, 三, 万, ...': 'japaneseDigitalTenThousand', '㈠, ㈡, ㈢, ...': 'ideographEnclosedCircle', '甲子, 乙丑, 丙寅, ...': 'ideographZodiacTraditional', '壹, 貳, 參, ...': 'ideographLegalTraditional', '壹, 贰, 叁, ...': 'chineseLegalSimplified',
  '甲, 乙, 丙, ...': 'ideographTraditional', '子, 丑, 寅, ...': 'ideographZodiac', '壱, 弐, 参, ...': 'japaneseLegal', 'ア, イ, ウ, ...': 'aiueoFullWidth', 'ｱ, ｲ, ｳ, ...': 'aiueo', 'イ, ロ, ハ, ...': 'irohaFullWidth', 'ｲ, ﾛ, ﾊ, ...': 'iroha',
  '일, 이, 삼, ...': 'koreanCounting', '하나, 둘, 셋, ...': 'koreanLegal', '일, 일영, 일영영, ...': 'koreanDigital', '일, 이, 삼, ... (ko-x-digital)': 'koreanDigital', '一, 一零, 一零零, ...': 'koreanDigital2', '一, 二, 三, ... (ko)': 'koreanDigital2', 'ㄱ, ㄴ, ㄷ, ...': 'chosung', '가, 나, 다, ...': 'ganada', 'أ, ب, ت, ...': 'arabicAlpha', 'أ, ب, ج, ...': 'arabicAbjad', 'ا, ب, ج, ...': 'arabicAbjad', 'א, י, ק, ...': 'hebrew1', 'א, ב, ג, ...': 'hebrew2',
  'ก, ข, ค, ...': 'thaiLetters', '๑, ๒, ๓, ...': 'thaiNumbers', 'А, Б, .., Аа, Аб, ... (ru)': 'russianUpper', 'а, б, .., аа, аб, ... (ru)': 'russianLower', 'क, ख, ग, ...': 'hindiVowels', 'अ, आ, इ, ...': 'hindiConsonants', 'एक, दो, तीन, ...': 'hindiCounting', 'หนึ่ง, สอง, สาม, ...': 'thaiCounting', 'một, hai, ba, ...': 'vietnameseCounting', '१, २, ३, ...': 'hindiNumbers',
  '¹, ², ³, ...': 'decimal', '1, 2, 3, ...': 'decimalFullWidth', '⒈, ⒉, ⒊, ...': 'decimalEnclosedFullstop', '⑴, ⑵, ⑶, ...': 'decimalEnclosedParen', '- 1 -, - 2 -, - 3 -, ...': 'numberInDash', '1, A, B, ...': 'hex',
  '*, †, ‡, §, **, ††, ...': 'chicago', '*, †, ‡, ...': 'chicago', '1st, 2nd, 3rd, ...': 'ordinal', 'First, Second, Third, ...': 'ordinalText', 'One, Two, Three, ...': 'cardinalText', 'А, Б, В, ...': 'russianUpper', 'а, б, в, ...': 'russianLower',
});

// Zeros before a number, and Greek letters, which LibreOffice does not know: Word has them as 'custom', by the same kind of example.
export const isCustom = (text: string | undefined): text is string => /^(0{2,}1|α|Α),/.test(text ?? '');

export const readNumberFormat = (text: string | undefined): string | undefined => (text === undefined ? undefined : FORMATS.read(text) ?? 'decimal');
// Three that look like another one, or do up to a hundred.
const ALIKE: Readonly<Record<string, string>> = { japaneseCounting: 'chineseCounting', decimalEnclosedCircleChinese: 'decimalEnclosedCircle', decimalFullWidth2: 'decimalFullWidth' };
export const writeNumberFormat = (format: string | undefined): string => (format === undefined ? '1' : FORMATS.write(entryOf(ALIKE, format) ?? format) ?? '1');
