// The same ST_NumberFormat can give a different result on a page and on a
// list. Bounds and restarts measured in Word's PDFs of word-page-number-formats
// and word-page-number-formats2, including the references to those pages.
import { entryOf } from '../../core/entries.ts';
import { COUNTERS, formatNumber } from './number-format.ts';

export const NUMBER_ERROR = 'Error! Number cannot be represented in specified format.';

// Lists resume at the first value after the last one of each sequence.
const PERIOD: Readonly<Record<string, number>> = {
  upperRoman: 32767, lowerRoman: 32767, hindiNumbers: 32767, thaiNumbers: 32767,
  upperLetter: 26 * 30, lowerLetter: 26 * 30, russianLower: 29 * 30, russianUpper: 29 * 30, chicago: 4 * 30,
  hebrew1: 392, hebrew2: 392, arabicAlpha: 392, arabicAbjad: 392,
  hindiVowels: 304, hindiConsonants: 304, thaiLetters: 41 * 30, vietnameseCounting: 1000,
};
const repeated = (value: number, period: number): number => value > period ? (value - 1) % period + 1 : value;

// These two Chinese formats write 一十 for the leading ten of a group of ten thousands.
const leadingTen = (text: string, value: number): string => value >= 100_000 && text.startsWith('十') ? '一' + text : text;

function sequence(value: number, format: string, options?: Parameters<typeof formatNumber>[2]): string {
  if (value === 0) switch (format) {
    case 'aiueo': case 'aiueoFullWidth': case 'iroha': case 'irohaFullWidth':
    case 'ganada': case 'chosung': case 'koreanLegal': return '0';
    case 'koreanDigital2': return '零';
  }
  const text = entryOf(COUNTERS, format)?.(value) ?? formatNumber(value, format, options);
  switch (format) {
    case 'japaneseDigitalTenThousand': return value > 9999 ? '' : text;
    case 'vietnameseCounting': return value === 1000 ? 'một ngàn' : text;
    case 'hindiCounting': return text.replaceAll('हज़ार', 'हजार');
    case 'taiwaneseCountingThousand': case 'chineseCountingThousand': return leadingTen(text, value);
    case 'koreanCounting': case 'koreanLegal': return text.replace(/^일만/, '만');
    default: return text;
  }
}

export function listNumber(value: number, format: string, options?: Parameters<typeof formatNumber>[2]): string {
  if (value === 0) switch (format) {
    case 'upperRoman': case 'lowerRoman': case 'upperLetter': case 'lowerLetter': case 'russianUpper': case 'russianLower':
    case 'hindiVowels': case 'hindiConsonants': case 'thaiLetters': return ' ';
  }
  const period = entryOf(PERIOD, format);
  return sequence(period ? repeated(value, period) : value, format, options);
}

export function pageNumber(value: number, format: string): string {
  switch (format) {
    case 'none': return NUMBER_ERROR;
    case 'bullet': return String(value);
    case 'hex': return value > 65535 ? NUMBER_ERROR : formatNumber(value, format);
    case 'japaneseDigitalTenThousand': return value > 9999 ? NUMBER_ERROR : formatNumber(value, format);
    case 'cardinalText': case 'ordinalText': return formatNumber(value, format).toLowerCase();
    case 'taiwaneseCountingThousand': return formatNumber(value, 'taiwaneseDigital');
    case 'vietnameseCounting': return sequence(value > 1000 ? 0 : value, format);
    case 'arabicAlpha': case 'arabicAbjad': return value < 1 ? NUMBER_ERROR : listNumber(value, format);
    // Word restarts after 120 symbols and rejects 1234. The exact upper bound
    // between them is unconfirmed. Use the alphabetic field limit there.
    case 'chicago': return value < 1 || value > PERIOD.upperLetter! ? NUMBER_ERROR : listNumber(value, format);
    case 'hebrew1': case 'hebrew2': case 'hindiNumbers': case 'thaiNumbers':
      if (value < 1) return NUMBER_ERROR;
      break;
    case 'hindiVowels': case 'hindiConsonants': case 'thaiLetters':
      return value > entryOf(PERIOD, format)! ? '' : sequence(value, format);
  }
  const limit = entryOf(PERIOD, format);
  return limit && value > limit ? NUMBER_ERROR : sequence(value, format);
}
