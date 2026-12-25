// How much there is to read, as word processors count it: between spaces, and every character of Chinese and Japanese.
export interface TextCount {
  readonly words: number;
  readonly characters: number;             // without spaces
  readonly withSpaces: number;
}

const WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;

export function countText(line: string): TextCount {
  const count = (text: string): number => { let sum = 0; for (const _ of text) sum++; return sum; };
  return { words: line.match(WORDS)?.length ?? 0, characters: count(line.replace(/\s/g, '')), withSpaces: count(line.replace(/[\n\v\f\x0e]/g, '')) };
}
