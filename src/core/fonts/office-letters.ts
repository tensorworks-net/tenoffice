// How wide the letters of Hebrew, Arabic and Thai are in the fonts of Office, whose free replacements either lack them or
// have them in other widths: Hebrew is 7% wider in Liberation Sans than in Arial, and Arabic comes from quite another font.
import { entryOf } from '../entries.ts';
import type { Font } from '../paint/scene.ts';
import { DIGITS } from './office-fonts.ts';
import { OFFICE_LETTERS } from './office-letter-data.ts';
import { type Lettering, LETTERINGS } from './letterings.ts';
import type { FontFile } from './font-file.ts';
import { JOINED_FORMS, joinedForms } from './arabic.ts';

const range = (first: number, last: number): string => Array.from({ length: last - first + 1 }, (_, i) => String.fromCharCode(first + i)).join('');

// Letters with the same strokes are as wide as each other, whatever dots they have: the first of each stands for all.
const ALIKE = ['بتثپٹ', 'جحخچ', 'دذڈ', 'رزژڑ', 'سش', 'صض', 'طظ', 'عغ', 'اأإآٱ', 'وؤ', 'يىئی', 'كک', 'هھ'];
const LETTERS = 'ءابةجدرسصطعفقكلمنهويگےہں';
const LIKE = new Map(ALIKE.flatMap((group) => Array.from(group, (letter) => [letter, group[0]!] as const)));
// Lam and alef are one sign, joined with what is before them or not.
const LAM = 'ل', ALEF = 'ا', JOINER = '\u200d';
const SINGLE = { hebrew: `${range(0x5d0, 0x5ea)}\u05be\u05f3\u05f4`, arabic: '٠۰،؛؟٪ـ', thai: range(0xe01, 0xe30) + range(0xe32, 0xe33) + range(0xe3f, 0xe46) + range(0xe4f, 0xe5b) } as const satisfies Readonly<Record<Lettering, string>>;
const BLOCKS: Readonly<Record<Lettering, RegExp>> = { hebrew: /[\u0590-\u05ff]/, arabic: /[\u0600-\u06ff]/, thai: /[\u0e00-\u0e7f]/ };
// What is drawn on or below a letter, or not at all.
const NO_ROOM = /[\p{Mn}\p{Cf}]/u;
const DIGIT = /[٠-٩]/, PERSIAN_DIGIT = /[۰-۹]/;

const letteringOf = (text: string): Lettering | undefined => LETTERINGS.find((name) => BLOCKS[name].test(text));
// What each of the numbers for a script measures.
const samples = (name: Lettering): string[] => [...SINGLE[name], ...(name !== 'arabic' ? [] : [...LETTERS, LAM + ALEF].flatMap((letter) => [letter, JOINER + letter, JOINER + letter + JOINER, letter + JOINER]))];
const placeOf = Object.fromEntries(LETTERINGS.map((name) => [name, new Map([...SINGLE[name]].map((char, i) => [char, i]))])) as Record<Lettering, Map<string, number>>;
const FORM = new Map(JOINED_FORMS.map((form, i) => [form as string, i]));

// Two digits for each, in 1/2048 of the size; once if they are all the same, and nothing if the font does not have them.
export function writeLetters(font: Pick<FontFile, 'glyph' | 'shape' | 'measures'>, name: Lettering): string {
  if (![...(name === 'arabic' ? 'ابجدرسكلمنهوي' : SINGLE[name])].every((char) => /[\u05be\u05f3\u05f4\u0e4f-\u0e5b\u0e3f]/.test(char) || font.glyph(char.codePointAt(0)!))) return '';
  const values = samples(name).map((text) => {
    if (![...text].every((char) => char === JOINER || font.glyph(char.codePointAt(0)!))) return 0;
    return Math.round((2048 * font.shape(text, { rtl: name !== 'thai' }).reduce((sum, { advance }) => sum + advance, 0)) / font.measures.unitsPerEm);
  });
  const written = values.map((value) => DIGITS[value >> 6]! + DIGITS[value & 63]!), found = written.filter((_, i) => values[i]);
  return new Set(found).size === 1 ? found[0]! : written.join('');
}

// Those of one style of a font.
export class Letters {
  private readonly data: Readonly<Partial<Record<Lettering, string>>>;
  constructor(data: Readonly<Partial<Record<Lettering, string>>>) { this.data = data; }

  // In parts of the size. Undefined if the font does not have all of them, or it is text of another script.
  width(text: string): number | undefined {
    const name = letteringOf(text), data = name && this.data[name];
    if (!name || !data) return undefined;
    const at = (i: number): number => { const from = data.length === 2 ? 0 : 2 * i; return (DIGITS.indexOf(data[from]!) << 6) | DIGITS.indexOf(data[from + 1]!); };
    const chars = Array.from(text), forms = name === 'arabic' ? joinedForms(chars.map((char) => char.codePointAt(0)!)) : [];
    let sum = 0, lam = false;
    for (const [i, char] of chars.entries()) {
      if (NO_ROOM.test(char)) continue;
      const single = placeOf[name].get(name !== 'arabic' ? char : DIGIT.test(char) ? '٠' : PERSIAN_DIGIT.test(char) ? '۰' : char);
      let one = single === undefined ? 0 : at(single);
      if (single === undefined && name === 'arabic') {
        const like = LIKE.get(char) ?? char, letter = LETTERS.indexOf(like), form = FORM.get([...(forms[i] ?? [])][0] ?? '') ?? 0, first = SINGLE.arabic.length;
        if (letter < 0) return undefined;
        one = at(first + 4 * letter + form);
        if (lam && like === ALEF) {                               // the pair instead of the lam that was counted
          const before = FORM.get([...(forms[this.lamBefore(chars, i)] ?? [])][0] ?? '') ?? 0, joined = before === 2;
          sum -= at(first + 4 * LETTERS.indexOf(LAM) + before);
          one = at(first + 4 * LETTERS.length + (joined ? 1 : 0)) || one;
        }
        lam = char === LAM;
      } else lam = false;
      if (!one) return undefined;
      sum += one;
    }
    return sum / 2048;
  }
  // Whether the font has the script of a text, and so is as high with it as without.
  has(text: string): boolean { const name = letteringOf(text); return name !== undefined && this.data[name] !== undefined; }
  private lamBefore(chars: readonly string[], from: number): number {
    let i = from - 1;
    while (i > 0 && NO_ROOM.test(chars[i]!)) i--;
    return i;
  }
}

const known = new Map<string, Letters | undefined>();

// The letters of a font of Office. For those that lack a script, Office takes another font: these are in Arial and in Times
// New Roman. `isSerif` says which one a font is like.
export function lettersOf({ family, bold = false, italic = false }: Pick<Font, 'family' | 'bold' | 'italic'>, isSerif: boolean): Letters | undefined {
  const name = family.toLowerCase(), key = `${bold ? 1 : 0}${italic ? 2 : 0}${isSerif ? 's' : ''}${name}`;
  if (!known.has(key)) {
    // Many have no slanted letters for these scripts, and are slanted by the program.
    const find = (from: string, script: number): string | undefined => {
      const styles = (entryOf(OFFICE_LETTERS, from) ?? '').split('/').map((style) => style.split('|')[script]);
      return [(bold ? 1 : 0) + (italic ? 2 : 0), bold ? 1 : 0, 0].map((style) => styles[style]).find(Boolean);
    };
    const all = LETTERINGS.map((script, i) => [script, find(name, i) ?? find(isSerif ? 'times new roman' : 'arial', i)] as const);
    known.set(key, new Letters(Object.fromEntries(all.filter(([, data]) => data))));
  }
  return known.get(key);
}
