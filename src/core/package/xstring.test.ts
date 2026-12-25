import { expect, test } from 'vitest';
import { escapeCharacters, unescapeCharacters } from './xstring.ts';

test('characters that XML cannot hold, and text that looks like them', () => {
  expect(unescapeCharacters('a_x000d__x000A_b_c')).toBe('a\r\nb_c');
  for (const text of ['a\r\nb', 'say _x0041_', '\0', 'plain_text']) expect(unescapeCharacters(escapeCharacters(text))).toBe(text);
});
