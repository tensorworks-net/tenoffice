// Numbers as lists, pages, notes and fields show them: every value of ST_NumberFormat (§17.18.59), the way Word writes it
// where that differs from the standard ([MS-OI29500] 2.1.548).
import { entryOf } from '../../core/entries.ts';

const characters = (ranges: string): string[] => [...ranges.matchAll(/([0-9A-F]+)(?:-([0-9A-F]+))?/g)].flatMap(([, from, to]) => {
  const start = Number.parseInt(from!, 16), end = to ? Number.parseInt(to, 16) : start;
  return Array.from({ length: end - start + 1 }, (_, i) => String.fromCodePoint(start + i));
});

type Format = (value: number) => string;

const decimal: Format = String;
const pad = (width: number): Format => (value) => (value < 0 ? '-' : '') + String(Math.abs(value)).padStart(width, '0');

// a … z, aa, bb …
const repeated = (letters: readonly string[]): Format => (value) =>
  (value < 1 ? '' : letters[(value - 1) % letters.length]!.repeat(Math.min(100, Math.floor((value - 1) / letters.length) + 1)));
// ア … ン, and from the start again
const cycled = (letters: readonly string[]): Format => (value) => (value < 1 ? '' : letters[(value - 1) % letters.length]!);
// ① … ⑳, 21, 22
const listed = (letters: readonly string[]): Format => (value) => letters[value - 1] ?? decimal(value);
// Other digits in the places of 0–9.
const digits = (letters: string): Format => {
  const each = [...letters];
  return (value) => decimal(value).replace(/\d/g, (digit) => each[Number(digit)]!);
};

function roman(value: number): string {
  if (value < 1 || value > 32767) return '';
  let result = '';
  for (const [letters, worth] of [
    ['M', 1000], ['CM', 900], ['D', 500], ['CD', 400], ['C', 100], ['XC', 90], ['L', 50], ['XL', 40], ['X', 10], ['IX', 9], ['V', 5], ['IV', 4], ['I', 1],
  ] as const) {
    for (; value >= worth; value -= worth) result += letters;
  }
  return result;
}

// ---- East Asian numbers, with a word for each power of ten ----

interface Counting {
  readonly digits: string;                 // 0–9
  readonly units: string;                  // ten, hundred, thousand
  readonly myriads: string;                // 10,000 and 100,000,000
  readonly zero?: boolean;                 // empty places between others are said: 一百零一
  readonly one?: 'never' | 'inside' | 'always'; // whether it is "one ten" or "ten": never, only after something else, always
}

const counting = ({ digits, units, myriads, zero, one = 'never' }: Counting): Format => {
  const digit = [...digits], unit = ['', ...units], myriad = ['', ...myriads];
  const group = (value: number, first: boolean): string => {
    let result = '', gap = false;
    for (let place = 3; place >= 0; place--) {
      const at = Math.floor(value / 10 ** place) % 10;
      if (!at) {
        gap ||= result !== '' || !first;
        continue;
      }
      if (gap && zero) result += digit[0];
      gap = false;
      const silent = at === 1 && place > 0 && (one === 'never' || (one === 'inside' && place === 1 && first && !result));
      result += (silent ? '' : digit[at]!) + unit[place]!;
    }
    return result;
  };
  return (value) => {
    if (value === 0) return digit[0]!;
    if (value < 0 || value > 999_999_999_999) return decimal(value);
    let result = '';
    for (let power = 2; power >= 0; power--) {
      const part = Math.floor(value / 10_000 ** power) % 10_000;
      if (part) result += group(part, !result) + myriad[power]!;
    }
    return result;
  };
};

const CHINESE = '〇一二三四五六七八九';
const JAPANESE_COUNTING = counting({ digits: CHINESE, units: '十百千', myriads: '万億' });
const KOREAN_COUNTING = counting({ digits: '영일이삼사오육칠팔구', units: '십백천', myriads: '만억' });

// 十一, 二十, 九十九, but 一〇〇
const chineseCounting = (zero: string): Format => {
  const small = counting({ digits: CHINESE, units: '十百千', myriads: '万亿' }), large = digits(CHINESE.replace('〇', zero));
  return (value) => (value > 0 && value < 100 ? small(value) : large(value));
};

const KOREAN_ONES = ['', '하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉'];
const KOREAN_TENS = ['', '열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔'];

// ---- numbers in words ----

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen',
  'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const IRREGULAR: Readonly<Record<string, string>> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };

export function cardinalText(value: number): string {
  if (value < 0) return `minus ${cardinalText(-value)}`;
  if (value < 20) return ONES[value]!;
  if (value < 100) return TENS[Math.floor(value / 10)]! + (value % 10 ? `-${ONES[value % 10]}` : '');
  for (const [worth, name] of [[1_000_000, 'million'], [1000, 'thousand'], [100, 'hundred']] as const) {
    if (value >= worth) return `${cardinalText(Math.floor(value / worth))} ${name}${value % worth ? ` ${cardinalText(value % worth)}` : ''}`;
  }
  return '';
}

export const ordinalText = (value: number): string => cardinalText(value).replace(/(?<![a-z])[a-z]+$/, (last) =>
  entryOf(IRREGULAR, last) ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`));

export function ordinal(value: number, language = 'en'): string {
  const tens = value % 100, ones = value % 10;
  switch (language.slice(0, 2).toLowerCase()) {
    case 'en': return value + (tens > 10 && tens < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][ones] ?? 'th'));
    case 'fr': return value + (value === 1 ? 'er' : 'e');
    case 'es': case 'it': case 'pt': return `${value}º`;
    case 'nl': return `${value}e`;
    case 'sv': return value + ((ones === 1 || ones === 2) && tens !== 11 && tens !== 12 ? ':a' : ':e');
    case 'ru': return `${value}-й`;
    case 'zh': case 'ja': return `第${value}`;
    default: return `${value}.`;
  }
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const upToAMillion = (format: Format): Format => (value) => (Math.abs(value) > 999_999 ? '' : format(value));

const THAI = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'], THAI_UNITS = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
function thaiCounting(value: number): string {
  if (value === 0) return 'ศูนย์';
  if (value >= 1_000_000) return `${thaiCounting(Math.floor(value / 1_000_000))}ล้าน${value % 1_000_000 ? thaiCounting(value % 1_000_000) : ''}`;
  let result = '';
  for (let place = 5; place >= 0; place--) {
    const at = Math.floor(value / 10 ** place) % 10;
    if (!at) continue;
    if (place === 0 && at === 1 && result) result += 'เอ็ด';
    else if (place === 1 && at <= 2) result += (at === 2 ? 'ยี่' : '') + THAI_UNITS[1];
    else result += THAI[at]! + THAI_UNITS[place]!;
  }
  return result;
}

const VIETNAMESE = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
function vietnamese(value: number): string {
  if (value < 10) return VIETNAMESE[value]!;
  if (value < 100) {
    const tens = Math.floor(value / 10), ones = value % 10;
    const last = ones === 5 ? 'lăm' : ones === 1 && tens > 1 ? 'mốt' : VIETNAMESE[ones]!;
    return (tens === 1 ? 'mười' : `${VIETNAMESE[tens]} mươi`) + (ones ? ` ${last}` : '');
  }
  const [worth, name] = value < 1000 ? [100, 'trăm'] : value < 1_000_000 ? [1000, 'nghìn'] : [1_000_000, 'triệu'];
  const rest = value % worth;
  return `${vietnamese(Math.floor(value / worth))} ${name}${rest ? ` ${rest < 10 ? 'lẻ ' : ''}${vietnamese(rest)}` : ''}`;
}

const HINDI = ('शून्य एक दो तीन चार पाँच छः सात आठ नौ दस ग्यारह बारह तेरह चौदह पन्द्रह सोलह सत्रह अठारह उन्नीस बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस '
  + 'तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन '
  + 'तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर '
  + 'उनासी अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानबे बानबे तिरानबे चौरानबे पंचानबे छियानबे सत्तानबे अट्ठानबे निन्यानबे').split(' ');
function hindi(value: number): string {
  if (value < 100) return HINDI[value]!;
  const [worth, name] = value < 1000 ? [100, 'सौ'] : value < 100_000 ? [1000, 'हज़ार'] : [100_000, 'लाख'];
  return `${hindi(Math.floor(value / worth))} ${name}${value % worth ? ` ${hindi(value % worth)}` : ''}`;
}

// ---- Hebrew ----

const HEBREW = characters('5D0-5D9 5DB 5DC 5DE 5E0-5E2 5E4 5E6-5EA');
// Letters as numbers: א 1 … י 10, כ 20 … ת 400. 15 and 16 are written as 9 + 6 and 9 + 7.
function gematria(value: number): string {
  if (value < 1) return '';
  value = ((value - 1) % 999) + 1;
  let result = '';
  for (; value >= 400; value -= 400) result += 'ת';
  if (value >= 100) result += HEBREW[17 + Math.floor(value / 100)]!;
  value %= 100;
  if (value === 15 || value === 16) return `${result}ט${value === 15 ? 'ו' : 'ז'}`;
  if (value >= 10) result += HEBREW[8 + Math.floor(value / 10)]!;
  return result + (value % 10 ? HEBREW[(value % 10) - 1]! : '');
}
const hebrewLetters = (value: number, prefix = false): string => {
  if (value < 1) return '';
  const letter = HEBREW[(value - 1) % 22]!, cycles = 'ת'.repeat(Math.min(100, Math.floor((value - 1) / 22)));
  return '\u200f' + (prefix ? cycles + letter : letter + cycles);
};

// ---- all of them ----

const LATIN = characters('61-7A'), RUSSIAN = characters('430-438 43A-449 44B 44D-44F');
const AIUEO = characters('FF71-FF9C FF66 FF9D');
const AIUEO_WIDE = [...'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン'];
const IROHA = [...'ｲﾛﾊﾆﾎﾍﾄﾁﾘﾇﾙｦﾜｶﾖﾀﾚｿﾂﾈﾅﾗﾑｳヰﾉｵｸﾔﾏｹﾌｺｴﾃｱｻｷﾕﾒﾐｼヱﾋﾓｾｽﾝ'];
const IROHA_WIDE = [...'イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセスン'];
const STEMS = [...'甲乙丙丁戊己庚辛壬癸'], BRANCHES = [...'子丑寅卯辰巳午未申酉戌亥'];
const HINDI_CONSONANTS = characters('915-939'), HINDI_VOWELS = [...characters('905-914'), 'अं', 'अः'];
const upper = (letters: readonly string[]): string[] => letters.map((letter) => letter.toUpperCase());

const FORMATS: Readonly<Record<string, (value: number, language?: string) => string>> = {
  decimal,
  decimalZero: pad(2),
  decimalHalfWidth: decimal,
  decimalFullWidth: digits('０１２３４５６７８９'),
  decimalFullWidth2: digits('０１２３４５６７８９'),
  decimalEnclosedCircle: listed(characters('2460-2473')),
  decimalEnclosedCircleChinese: listed(characters('2460-2469')),
  decimalEnclosedFullstop: listed(characters('2488-249B')),
  decimalEnclosedParen: listed(characters('2474-2487')),
  numberInDash: (value) => `- ${value} -`,
  upperRoman: roman,
  lowerRoman: (value) => roman(value).toLowerCase(),
  upperLetter: repeated(upper(LATIN)),
  lowerLetter: repeated(LATIN),
  ordinal,
  cardinalText: upToAMillion((value) => capital(cardinalText(value))),
  ordinalText: upToAMillion((value) => capital(ordinalText(value))),
  hex: (value) => (value < 0 || value > 65535 ? '' : value.toString(16).toUpperCase()),
  chicago: repeated(['*', '†', '‡', '§']),
  none: () => '',
  bullet: () => '',
  dollarText: decimal,
  bahtText: decimal,

  aiueo: cycled(AIUEO), aiueoFullWidth: cycled(AIUEO_WIDE), iroha: cycled(IROHA), irohaFullWidth: cycled(IROHA_WIDE),
  ideographDigital: digits(CHINESE),
  japaneseDigitalTenThousand: digits(CHINESE),
  japaneseCounting: JAPANESE_COUNTING,
  japaneseLegal: counting({ digits: '〇壱弐参四伍六七八九', units: '拾百阡', myriads: '萬億', one: 'always' }),
  ideographEnclosedCircle: listed(characters('3220-3229')),
  ideographTraditional: listed(STEMS),
  ideographZodiac: listed(BRANCHES),
  ideographZodiacTraditional: (value) => (value < 1 ? '' : STEMS[(value - 1) % 10]! + BRANCHES[(value - 1) % 12]!),
  chineseCounting: chineseCounting('○'),
  chineseCountingThousand: counting({ digits: '零一二三四五六七八九', units: '十百千', myriads: '万亿', zero: true, one: 'inside' }),
  chineseLegalSimplified: counting({ digits: '零壹贰叁肆伍陆柒捌玖', units: '拾佰仟', myriads: '萬亿', zero: true, one: 'always' }),
  taiwaneseCounting: chineseCounting('○'),
  taiwaneseCountingThousand: counting({ digits: '零一二三四五六七八九', units: '十百千', myriads: '萬億', zero: true, one: 'inside' }),
  taiwaneseDigital: digits(CHINESE.replace('〇', '○')),
  ideographLegalTraditional: counting({ digits: '零壹貳叁肆伍陸柒捌玖', units: '拾佰仟', myriads: '萬億', zero: true, one: 'always' }),

  ganada: cycled([...'가나다라마바사아자차카타파하']),
  chosung: cycled([...'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ']),
  koreanDigital: digits('영일이삼사오육칠팔구'),
  koreanDigital2: digits('零一二三四五六七八九'),
  koreanCounting: KOREAN_COUNTING,
  koreanLegal: (value) => (value > 0 && value < 100 ? KOREAN_TENS[Math.floor(value / 10)]! + KOREAN_ONES[value % 10]! : KOREAN_COUNTING(value)),

  vietnameseCounting: (value) => (value < 0 ? decimal(value) : vietnamese(value)),
  russianLower: repeated(RUSSIAN),
  russianUpper: repeated(upper(RUSSIAN)),
  hebrew1: gematria,
  hebrew2: (value) => hebrewLetters(value),
  arabicAlpha: (value) => (value < 1 ? '' : `${repeated(ARABIC_ALPHABET)(value)}\u200c`),
  arabicAbjad: (value) => (value < 1 ? '' : `\u200c${repeated(ARABIC_ABJAD)(value)}`),
  // Word has these two the wrong way around, and so has everybody else by now.
  hindiVowels: repeated(HINDI_CONSONANTS),
  hindiConsonants: repeated(HINDI_VOWELS),
  hindiNumbers: digits('०१२३४५६७८९'),
  hindiCounting: (value) => (value < 0 ? decimal(value) : hindi(value)),
  thaiLetters: repeated(characters('E01 E02 E04 E07-E23 E25 E27-E2E')),
  thaiNumbers: digits('๐๑๒๓๔๕๖๗๘๙'),
  thaiCounting: (value) => (value < 0 ? decimal(value) : thaiCounting(value)),
};
const ARABIC_ALPHABET = characters('623 628 62A-63A 641-648 64A');
const ARABIC_ABJAD = characters('623 628 62C 62F 647 648 632 62D 637 64A 643-646 633 639 641 635 642 631 634 62A 62B 62E 630 636 63A 638');

// The alphabets and digits in Word's page and list counters differ from the
// corresponding general number formats. Repeated Arabic letters stand apart.
const WORD_BRANCHES = [...'子丑寅卯辰巳午未申酉戍亥'];
const WORD_ARABIC = repeated(ARABIC_ALPHABET), WORD_ABJAD = repeated([...ARABIC_ABJAD.slice(0, -2), 'ظ', 'غ']);
export const COUNTERS: Readonly<Record<string, Format>> = {
  arabicAlpha: (value) => [...WORD_ARABIC(value)].join('\u200c'),
  arabicAbjad: (value) => [...WORD_ABJAD(value)].join('\u200c'),
  hebrew2: (value) => hebrewLetters(value, true),
  ideographZodiac: listed(WORD_BRANCHES),
  ideographZodiacTraditional: (value) => value < 1 ? '0' : STEMS[(value - 1) % 10]! + WORD_BRANCHES[(value - 1) % 12]!,
  ideographLegalTraditional: counting({ digits: '零壹貳參肆伍陸柒捌玖', units: '拾佰仟', myriads: '萬億', zero: true, one: 'always' }),
  chineseCountingThousand: counting({ digits: CHINESE, units: '十百千', myriads: '万亿', zero: true, one: 'inside' }),
};

// `custom` is the pattern of the format 'custom': the first numbers of the sequence, '001, 002, 003, ...'.
export function formatNumber(value: number, format = 'decimal', options: { readonly custom?: string; readonly language?: string } = {}): string {
  if (format === 'custom') {
    const [first = '1'] = (options.custom ?? '').split(',').map((text) => text.trim());
    if (/^0*1$/.test(first)) return pad(first.length)(value);
    const greek = first === 'α' ? characters('3B1-3C1 3C3-3C9') : first === 'Α' ? characters('391-3A1 3A3-3A9') : undefined;
    return greek ? repeated(greek)(value) : decimal(value);
  }
  return (entryOf(FORMATS, format) ?? decimal)(value, options.language);
}

export const NUMBER_FORMATS: readonly string[] = Object.keys(FORMATS);
