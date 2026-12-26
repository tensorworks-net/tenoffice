// Scripts and languages as OpenType names them, and how a text is cut into stretches of one script.
import { entryOf } from '../entries.ts';

type Joins = 'arabic' | 'indic' | 'khmer' | 'myanmar' | 'thai' | 'universal' | undefined; // which rules of its own a script needs

// Those that are set in syllables, which syllables.ts does, and the features that some letters of one take.
const SYLLABIC = /[\u0900-\u0dff\u0f00-\u109f\u1780-\u17ff\u19e0-\u1a1f\u1b00-\u1bbf\ua980-\ua9ff\uaa00-\uaa7f]/;
export const hasSyllables = (text: string): boolean => SYLLABIC.test(text);
export const SYLLABLE_FORMS: ReadonlySet<string> = new Set(['rphf', 'pref', 'blwf', 'abvf', 'half', 'pstf', 'cfar', 'init']);

export interface Script {
  readonly tags: readonly string[];        // the newer first
  readonly rules: Joins;
}

const script = (name: string, tags: string, rules?: Joins): readonly [RegExp, Script] =>
  [new RegExp(`\\p{Script=${name}}`, 'u'), { tags: tags.split(' ').map((tag) => tag.padEnd(4)), rules }];

const LATIN: Script = { tags: ['latn'], rules: undefined };
let table: readonly (readonly [RegExp, Script])[] | undefined;
const makeTable = (): NonNullable<typeof table> => [
  [/\p{Script=Latin}/u, LATIN], script('Greek', 'grek'), script('Cyrillic', 'cyrl'), script('Han', 'hani'),
  script('Hiragana', 'kana'), script('Katakana', 'kana'),
  script('Hangul', 'hang'), script('Bopomofo', 'bopo'), script('Arabic', 'arab', 'arabic'), script('Hebrew', 'hebr'),
  script('Syriac', 'syrc', 'arabic'), script('Thaana', 'thaa'),
  script('Nko', 'nko', 'arabic'), script('Mongolian', 'mong', 'arabic'), script('Thai', 'thai', 'thai'),
  script('Lao', 'lao', 'thai'),
  script('Devanagari', 'dev2 deva', 'indic'), script('Bengali', 'bng2 beng', 'indic'), script('Gurmukhi', 'gur2 guru', 'indic'),
  script('Gujarati', 'gjr2 gujr', 'indic'),
  script('Oriya', 'ory2 orya', 'indic'), script('Tamil', 'tml2 taml', 'indic'), script('Telugu', 'tel2 telu', 'indic'),
  script('Kannada', 'knd2 knda', 'indic'),
  script('Malayalam', 'mlm2 mlym', 'indic'), script('Sinhala', 'sinh', 'indic'), script('Khmer', 'khmr', 'khmer'),
  script('Myanmar', 'mym2 mymr', 'myanmar'),
  script('Tibetan', 'tibt', 'universal'), script('Georgian', 'geor'), script('Armenian', 'armn'), script('Ethiopic', 'ethi'),
  script('Cherokee', 'cher'), script('Canadian_Aboriginal', 'cans'),
  script('Tifinagh', 'tfng'), script('Lisu', 'lisu'), script('Javanese', 'java', 'universal'), script('Braille', 'brai'),
  script('Balinese', 'bali', 'universal'), script('Sundanese', 'sund', 'universal'), script('Cham', 'cham', 'universal'), script('Buginese', 'bugi', 'universal'),
];

const known = new Map<number, Script | undefined>();

// The script of a character, or undefined for one that many share: digits, punctuation, marks.
function scriptOf(code: number): Script | undefined {
  if (code < 0x250) return (code | 0x20) >= 0x61 && (code | 0x20)
    <= 0x7a || (code >= 0xc0 && code !== 0xd7 && code !== 0xf7) ? LATIN : undefined;
  const block = known.get(code);
  if (block !== undefined || known.has(code)) return block;
  const char = String.fromCodePoint(code), found = (table ??= makeTable()).find(([pattern]) => pattern.test(char))?.[1];
  known.set(code, found);
  return found;
}

export interface ScriptRun { readonly start: number; readonly end: number; readonly script: Script }

// What scripts share goes along with what is before it, or at the beginning with what comes after. Alone it is taken
// for Latin, as office programs do.
export function scriptRuns(text: string): ScriptRun[] {
  const runs: { start: number; end: number; script: Script }[] = [];
  let current: Script | undefined, start = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i)!, found = scriptOf(code);
    if (found && current && found !== current && found.tags[0] !== current.tags[0]) {
      runs.push({ start, end: i, script: current });
      start = i;
    }
    current = found ?? current;
    if (code > 0xffff) i++;
  }
  runs.push({ start, end: text.length, script: current ?? LATIN });
  return runs;
}

// Languages that fonts have forms of their own for.
const LANGUAGES: Readonly<Record<string, string>> = {
  'zh-tw': 'ZHT', 'zh-hant': 'ZHT', 'zh-hk': 'ZHH', 'zh-mo': 'ZHH', zh: 'ZHS', ja: 'JAN', ko: 'KOR', tr: 'TRK', az: 'AZE',
  ro: 'ROM', mo: 'MOL', nl: 'NLD', sr: 'SRB', mk: 'MKD', bg: 'BGR',
  pl: 'PLK', ca: 'CAT', vi: 'VIT', ur: 'URD', fa: 'FAR', ps: 'PAS', sd: 'SND', ku: 'KUR', ar: 'ARA', mr: 'MAR', ne: 'NEP',
  hi: 'HIN', sa: 'SAN', el: 'ELL', de: 'DEU', lt: 'LTH', se: 'NSM',
};
export function languageTag(language: string | undefined): string | undefined {
  if (!language) return undefined;
  if (language === last.language) return last.tag;
  const name = language.toLowerCase(), tag = entryOf(LANGUAGES, name) ?? entryOf(LANGUAGES, name.split('-')[0]!);
  last = { language, tag: tag?.padEnd(4) };
  return last.tag;
}
let last: { readonly language?: string; readonly tag?: string | undefined } = {}; // the next word is in the same, mostly
