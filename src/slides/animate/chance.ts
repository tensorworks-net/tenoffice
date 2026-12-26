// What is left to chance: a number from 0 up to 1 that is like any other, but the same again for the same words. So a
// moment looks the same however often and in however many windows it is painted, and the next show is another one.
export function chance(...words: readonly (string | number)[]): number {
  let hash = 0x811c9dc5;
  for (const letter of words.join('|')) hash = Math.imul(hash ^ letter.codePointAt(0)!, 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b); // words that differ by one letter are to be nothing like each other
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32;
}
