// The characters of mathematics: which letters Unicode has for bold, script, double-struck… (U+1D400 and on), and what
// a character is to those next to it: an operator between two things, a relation, a bracket…
import { entryOf } from '../entries.ts';
import type { LetterScript, LetterStyle } from './model.ts';

// ---- letters ----

export interface LetterLook {
  readonly style: LetterStyle;
  readonly script: LetterScript;
}

// The alphabets in the order of the block, by script and style.
const LATIN = ['roman bold', 'roman italic', 'roman boldItalic', 'script plain', 'script bold', 'fraktur plain', 'doubleStruck plain', 'fraktur bold',
  'sansSerif plain', 'sansSerif bold', 'sansSerif italic', 'sansSerif boldItalic', 'monospace plain'];
const GREEK = ['roman bold', 'roman italic', 'roman boldItalic', 'sansSerif bold', 'sansSerif boldItalic'];
const DIGITS = ['roman bold', 'doubleStruck plain', 'sansSerif plain', 'sansSerif bold', 'monospace plain'];
const LATIN_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const GREEK_LETTERS = 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡϴΣΤΥΦΧΨΩ∇αβγδεζηθικλμνξοπρςστυφχψω∂ϵϑϰϕϱϖ';

// Letters that Unicode had before the block was made.
const ELSEWHERE: Readonly<Record<string, string>> = {
  'roman italic': 'hℎ', 'script plain': 'BℬEℰFℱHℋIℐLℒMℳRℛeℯgℊoℴ', 'fraktur plain': 'CℭHℌIℑRℜZℨ', 'doubleStruck plain': 'CℂHℍNℕPℙQℚRℝZℤ',
};

interface Letters {
  readonly forms: ReadonlyMap<string, ReadonlyMap<string, string>>; // by look, then by letter
  readonly plain: ReadonlyMap<string, { readonly letter: string; readonly look: LetterLook }>;
}

function makeLetters(): Letters {
  const forms = new Map<string, Map<string, string>>(), plain = new Map<string, { letter: string; look: LetterLook }>();
  const add = (key: string, letter: string, form: string): void => {
    const list = forms.get(key) ?? new Map<string, string>(), [script, style] = key.split(' ') as [LetterScript, LetterStyle];
    forms.set(key, list.set(letter, form));
    plain.set(form, { letter, look: { script, style } });
  };
  const alphabets = (first: number, letters: string, keys: readonly string[]): void => keys.forEach((key, which) => {
    const elsewhere = Array.from(entryOf(ELSEWHERE, key) ?? '');
    Array.from(letters).forEach((letter, i) => {
      const at = elsewhere.indexOf(letter);
      add(key, letter, at >= 0 && at % 2 === 0 ? elsewhere[at + 1]! : String.fromCodePoint(first + which * Array.from(letters).length + i));
    });
  });
  alphabets(0x1d400, LATIN_LETTERS, LATIN);
  alphabets(0x1d6a8, GREEK_LETTERS, GREEK);
  alphabets(0x1d7ce, '0123456789', DIGITS);
  add('roman italic', 'ı', '𝚤');
  add('roman italic', 'ȷ', '𝚥');
  return { forms, plain };
}
let made: Letters | undefined;
const letters = (): Letters => (made ??= makeLetters());

// The nearest there is, for the scripts do not have every style.
const NEAREST: Readonly<Record<LetterStyle, readonly LetterStyle[]>> = {
  plain: ['plain'], bold: ['bold', 'plain'], italic: ['italic', 'plain'], boldItalic: ['boldItalic', 'bold', 'italic', 'plain'],
};

// A character as it looks in a formula. Letters are italic if nothing else is said.
export function styledLetter(letter: string, style: LetterStyle = 'italic', script: LetterScript = 'roman'): string {
  for (const near of NEAREST[style]) {
    const form = letters().forms.get(`${script} ${near}`)?.get(letter);
    if (form) return form;
  }
  return letter;
}

// Which letter a character of the block shows, and how; nothing for others.
export const plainLetter = (character: string): { readonly letter: string; readonly look: LetterLook } | undefined => letters().plain.get(character);

export const plainLetters = (text: string): string => Array.from(text, (character) => plainLetter(character)?.letter ?? character).join('');

// Whether a character has a bold form of its own, so that the font need not be bold.
export const hasLetterForms = (character: string): boolean => letters().forms.get('roman bold')!.has(character);

// What the keys of a keyboard stand for in a formula.
export const TYPED: Readonly<Record<string, string>> = { '-': '−', '*': '∗', "'": '′' };

// Accents that stand by themselves, which some programs write, as the marks that go over a letter.
const MARKS: Readonly<Record<string, string>> = {
  '^': '\u0302', 'ˆ': '\u0302', '~': '\u0303', '˜': '\u0303', '¯': '\u0305', '‾': '\u0305', 'ˉ': '\u0305', '˙': '\u0307', '¨': '\u0308', 'ˇ': '\u030c', '´': '\u0301', '`': '\u0300', '˘': '\u0306', '˚': '\u030a',
  '→': '\u20d7', '←': '\u20d6', '↔': '\u20e1',
};
export const markOf = (accent: string): string => entryOf(MARKS, accent) ?? accent;

// ---- what characters are to each other ----

export type CharacterClass = 'ordinary' | 'operator' | 'binary' | 'relation' | 'open' | 'close' | 'punctuation' | 'inner' | 'space';

// Ranges of code points in hexadecimal; the later ones win.
const CLASSES: readonly (readonly [CharacterClass, string])[] = [
  ['relation', '3a 3c-3e 2190-21ff 2208-220d 221d 2223-2226 2234-2237 2239-228b 228f-2292 22a2-22a3 22a6-22b8 22c8 22cd 22d0-22d1 22d5-22ed 22f2-22ff'
    + ' 2322-2323 27c2 27da-27df 27f0-27ff 2900-297f 29ce-29d5 29df-29e1 29e3-29e6 2a66-2ae1 2ae4-2af0 2af2-2af3 2af7-2afa 2b00-2b11 2b30-2b4c'],
  ['binary', '2a 2b 2d b1 b7 d7 f7 2020-2021 2022 2040 2044 2212-2214 2216-2219 2227-222a 2238 2240 228c-228e 2293-22a1 22ba-22bd 22c4-22c7 22c9-22cc'
    + ' 22ce-22cf 22d2-22d4 2305-2306 233d 25b3 25b7 25c1 25cb 25eb 27d1 27d5-27d7 27e0-27e3 2982 29b5-29cd 29d6-29d7 29e2 29eb 29f5-29f7 29fa-29fb'
    + ' 2a1d-2a65 2adc 2adf 2ae2 2af4-2af6 2afb-2afd'],
  ['ordinary', '21b0-21b3 21b9 21e0-21e9 2220-2222 221a-221c 22be-22bf'],
  ['operator', '220f-2211 222b-2233 22c0-22c3 2a00-2a1c 2afc 2aff 2140'],
  ['open', '28 5b 7b 2308 230a 2329 2768 276a 276c 276e 2770 2772 2774 27e6 27e8 27ea 27ec 27ee 2983 2985 2987 2989 298b 298d 298f 2991 2993 2995 2997 29d8 29da 29fc'],
  ['close', '29 5d 7d 2309 230b 232a 2769 276b 276d 276f 2771 2773 2775 27e7 27e9 27eb 27ed 27ef 2984 2986 2988 298a 298c 298e 2990 2992 2994 2996 2998 29d9 29db 29fd'],
  ['punctuation', '2c 2e 3b 60c 61b'],
  ['inner', '2026 22ee-22f1'],
  ['space', '9 b 20 a0 2000-200b 202f 205f-2064 3000'],
];
let classes: ReadonlyMap<number, CharacterClass> | undefined;
function makeClasses(): ReadonlyMap<number, CharacterClass> {
  const map = new Map<number, CharacterClass>();
  for (const [kind, ranges] of CLASSES) {
    for (const range of ranges.split(' ')) {
      const [from = 0, to = from] = range.split('-').map((code) => parseInt(code, 16));
      for (let code = from; code <= to; code++) map.set(code, kind);
    }
  }
  return map;
}

export const classOf = (character: string): CharacterClass => (classes ??= makeClasses()).get(character.codePointAt(0) ?? 0) ?? 'ordinary';

// Integrals, whose limits stand beside them.
export const isIntegral = (character: string): boolean => /^[\u222b-\u2233\u2a0b-\u2a1c]$/.test(character);

// How wide spaces are, in ems, where the font need not be asked.
export const SPACES: Readonly<Record<string, number>> = {
  '\u2000': 0.5, '\u2001': 1, '\u2002': 0.5, '\u2003': 1, '\u2004': 6 / 18, '\u2005': 5 / 18, '\u2006': 2 / 18, '\u2009': 3 / 18, '\u200a': 1 / 18, '\u200b': 0,
  '\u202f': 3 / 18, '\u205f': 4 / 18, '\u2061': 0, '\u2062': 0, '\u2063': 0, '\u2064': 0, '\t': 1,
};

// Brackets, each with the one that closes it.
export const BRACKETS: Readonly<Record<string, string>> = {
  '(': ')', '[': ']', '{': '}', '⌈': '⌉', '⌊': '⌋', '⟦': '⟧', '⟨': '⟩', '⟪': '⟫', '⟬': '⟭', '⟮': '⟯', '|': '|', '‖': '‖', '⦃': '⦄', '⦅': '⦆',
};
