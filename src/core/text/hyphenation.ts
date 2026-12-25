// Where words may be divided, by Liang's method: patterns of letters with a number between each two, of which the largest
// decides, and an odd one allows a hyphen. It is what TeX and most programs since use, so there are patterns for some
// eighty languages. None come with the library: whoever wants hyphens hands in the patterns of the languages they need,
// as TeX (hyph-*.tex) or LibreOffice (hyph_*.dic) have them. core/fonts/web.ts loads them from a server as they are needed.
//
//   const hyphenate = hyphenation({ en: { patterns: await (await fetch('hyph-en-us.pat.txt')).text() } });
//   layoutParagraph({ ...paragraph, hyphenate }, options);
import { entryOf } from '../entries.ts';

export interface HyphenationPatterns {
  readonly patterns: string;               // as in the files, with white space between: '.ach4 a5bal 1ba'
  readonly exceptions?: string;            // whole words with their hyphens: 'as-so-ciate ta-ble'
  readonly left?: number;                  // letters that stay at least before a hyphen; default 2, or what the file says
  readonly right?: number;                 // and after it; default 3, or what the file says
}

export type Hyphenate = (word: string, language?: string) => readonly number[];

// Shorter words LibreOffice leaves whole, unless a document says otherwise. Word divides "БЫ-ЛО".
export const LEAST_WORD = 5;

const NONE: readonly number[] = [];

// Dictionaries by language: 'sr-Latn-RS' is looked up as that, then as 'sr-Latn', then as 'sr'. One that is a function is asked
// for when a word in that language comes up, until it has an answer.
export function hyphenation(dictionaries: Readonly<Record<string, HyphenationPatterns | (() => HyphenationPatterns | undefined)>>): Hyphenate {
  const names = new Map(Object.keys(dictionaries).map((name) => [name.toLowerCase(), name]));
  const ready = new Map<string, (word: string) => readonly number[]>();
  return (word, language = 'en') => {
    let key = language.toLowerCase();
    while (key && !names.has(key)) key = key.slice(0, Math.max(0, key.lastIndexOf('-')));
    const name = names.get(key);
    if (name === undefined) return NONE;
    let divide = ready.get(name);
    if (!divide) {
      const dictionary = entryOf(dictionaries, name)!, patterns = typeof dictionary === 'function' ? dictionary() : dictionary;
      if (!patterns) return NONE;
      ready.set(name, (divide = hyphenator(patterns)));
    }
    return divide(word);
  };
}

// The places in a word, in letters from its start, where a hyphen may go.
export function hyphenator(dictionary: HyphenationPatterns): (word: string) => readonly number[] {
  const { patterns, exceptions, left, right, longest } = read(dictionary);
  const known = new Map<string, readonly number[]>();

  const divide = (word: string): readonly number[] => {
    const lower = word.toLowerCase();
    if (lower.length !== word.length) return NONE;           // places would not be the same
    const whole = exceptions.get(lower);
    if (whole) return whole;
    const text = `.${lower.replaceAll('’', "'")}.`, values = new Uint8Array(text.length + 1);
    for (let start = 0; start < text.length; start++) {
      for (let end = start + 1; end <= Math.min(text.length, start + longest); end++) {
        const found = patterns.get(text.slice(start, end));
        if (found) for (let i = 0; i < found.length; i++) if (found[i]! > values[start + i]!) values[start + i] = found[i]!;
      }
    }
    const places: number[] = [];
    for (let i = left; i <= lower.length - right; i++) if (values[i + 1]! & 1 && !isMark(lower, i)) places.push(i);
    return places;
  };

  return (word) => {
    let places = known.get(word);
    if (!places) {
      if (known.size > 20_000) known.clear();
      known.set(word, (places = divide(word)));
    }
    return places;
  };
}

const isMark = (text: string, at: number): boolean => { const code = text.charCodeAt(at); return (code >= 0x300 && code < 0x370)
  || (code >= 0xdc00 && code < 0xe000); };

interface Dictionary {
  readonly patterns: ReadonlyMap<string, Uint8Array>;
  readonly exceptions: ReadonlyMap<string, readonly number[]>;
  readonly left: number;
  readonly right: number;
  readonly longest: number;
}

// Reads what TeX and LibreOffice files have in common. The first lines of the latter say how words may be divided; lines
// with a / also change letters where they divide (Schiffahrt → Schiff-fahrt), which layout cannot do, so they are left out.
function read({ patterns: source, exceptions: words = '', left, right }: HyphenationPatterns): Dictionary {
  const patterns = new Map<string, Uint8Array>(), exceptions = new Map<string, readonly number[]>();
  let longest = 0, leftMin: number | undefined, rightMin: number | undefined, skipNext: 'left' | 'right' | 'other' | undefined;
  const [, leftSaid, rightSaid] = /^%\s+typesetting:\s*%\s+left:\s*(\d+)\s*%\s+right:\s*(\d+)/m.exec(source) ?? [];
  if (leftSaid) [leftMin, rightMin] = [Number(leftSaid), Number(rightSaid)];
  for (const line of source.split(/\r?\n/)) {
    for (const word of line.replace(/%.*/, '').split(/\s+/)) {
      if (!word) continue;
      if (skipNext) { if (skipNext === 'left') leftMin = Number(word); else if (skipNext === 'right') rightMin = Number(word);
        skipNext = undefined; continue; }
      if (/^[A-Z]{4,}$/.test(word)) { skipNext = word === 'LEFTHYPHENMIN' ? 'left' : word === 'RIGHTHYPHENMIN' ? 'right'
        : word.endsWith('MIN') || word === 'NOHYPHEN' ? 'other' : undefined; continue; }
      if (/[\\{}/=]|^(UTF|ISO|KOI|microsoft)/.test(word)) continue;
      if (word.includes('-')) { addException(exceptions, word); continue; }
      const letters = word.replace(/\d/g, ''), values = new Uint8Array(letters.length + 1);
      let at = 0;
      for (const char of word) if (char >= '0' && char <= '9') values[at] = Number(char); else at += char.length;
      patterns.set(letters, values);
      longest = Math.max(longest, letters.length);
    }
  }
  for (const word of words.split(/\s+/)) if (word) addException(exceptions, word);
  return { patterns, exceptions, longest, left: left ?? leftMin ?? 2, right: right ?? rightMin ?? 3 };
}

function addException(exceptions: Map<string, readonly number[]>, word: string): void {
  const places: number[] = [];
  let at = 0;
  for (const char of word) if (char === '-') places.push(at); else at += char.length;
  exceptions.set(word.replaceAll('-', '').toLowerCase(), places);
}
