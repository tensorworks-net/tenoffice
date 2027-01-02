import { expect, test } from 'vitest';
import { caretAfter } from './notes.ts';

test('what somebody else writes before the caret takes it along, and what they write behind it does not', () => {
  const at = (marked: string, after: string): string => {
    const place = caretAfter(marked.indexOf('|'), marked.replace('|', ''), after);
    return `${after.slice(0, place)}|${after.slice(place)}`;
  };
  expect(at('Thanks to all|', 'Good morning. Thanks to all')).toBe('Good morning. Thanks to all|');
  expect(at('Thanks| to all', 'Many Thanks to all')).toBe('Many Thanks| to all');
  expect(at('Thanks|', 'Thanks to all')).toBe('Thanks| to all');
  expect(at('Thanks|', 'Welcome\nThanks')).toBe('Welcome\nThanks|');
  expect(at('Thanks to| all', 'Thanks')).toBe('Thanks|');
});
