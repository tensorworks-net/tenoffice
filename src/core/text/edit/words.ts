// What is looked for as a search engine does: any of some words, each also as the beginning of a longer one, and with accents
// or without.

const LETTER = '[\\p{L}\\p{N}\\p{M}]', WORD = new RegExp(`${LETTER}+`, 'gu'), MARKS = /\p{M}/gu;
const bare = (text: string): string => text.normalize('NFKD').replace(MARKS, '');

// As a regular expression, which is looked for with `i` and `u`. '' if there is no word. One letter is only itself, or it
// would be in half of all words.
export function anyWordOf(text: string): string {
  const words = [...new Set((text.match(WORD) ?? []).map((word) => bare(word).toLowerCase()))].filter(Boolean);
  return words.length ? `(?<!${LETTER})(?:${words.map((word) => [...word].map(letterOf).join('') + ([...word].length > 1 ? `${LETTER}*` : `(?!${LETTER})`)).join('|')})` : '';
}
const letterOf = (letter: string): string => `[${letter}${(accented().get(letter) ?? []).join('')}]\\p{M}*`;

// The letters with accents of Latin, Greek and Cyrillic, by those that they are without them.
let known: Map<string, string[]> | undefined;
function accented(): Map<string, string[]> {
  if (known) return known;
  known = new Map();
  for (const [from, to] of [[0xc0, 0x24f], [0x386, 0x3ce], [0x400, 0x4f9], [0x1e00, 0x1fff]] as const) {
    for (let code = from; code <= to; code++) {
      const letter = String.fromCharCode(code), base = bare(letter).toLowerCase(), all = known.get(base);
      if (base === letter || base.length !== 1) continue;
      if (all) all.push(letter);
      else known.set(base, [letter]);
    }
  }
  return known;
}
