// Texts out of files, however long, are looked through in a time in proportion to their length. `/ +$/` is not: with
// many spaces in the middle it begins anew at each of them. `/(?<! ) +$/` begins once. What two repeated parts can share
// among themselves is as bad, and what goes on to the end for something that never comes: `[^\]]{0,255}` gives up.
import { expect, test } from 'vitest';
import { patternsOf, slowPatterns } from '../tools/fuzz/patterns.ts';

// Where no text is long.
const SHORT: Readonly<Record<string, string>> = {
  'src/core/fonts/substitutes.ts': 'names of fonts, of 200 letters at most',
  'src/sheets/formula/functions/text.ts': 'digits of a number that we have written',
  'src/core/text/edit/rules.ts': 'the last 1000 letters before the caret',
  'src/word/edit/clipboard/exchange.ts': 'the beginning and the end of what is pasted',
  'src/word/fields/pictures.ts': 'digits of a number that we have written',
  'src/visio/formula/format.ts': 'pictures of 255 letters at most, and digits of a number that we have written',
};

test('no regular expression takes a time that grows with the square of the text', { timeout: 60_000 }, () => {
  const patterns = patternsOf((path) => !Object.hasOwn(SHORT, path));
  expect(slowPatterns(patterns, false).map(({ text, places, attack: { before, again } }) => `${places.join(' ')} ${text} for ${JSON.stringify(before + again)} again and again`)).toEqual([]);
});
