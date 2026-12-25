import { expect, test } from 'vitest';
import { classOf, hasLetterForms, isIntegral, plainLetter, plainLetters, styledLetter } from './characters.ts';

test('letters of an alphabet, also those that Unicode had before it had the others', () => {
  expect([styledLetter('x'), styledLetter('h'), styledLetter('B', 'plain', 'script'), styledLetter('R', 'plain', 'doubleStruck'), styledLetter('π', 'boldItalic'), styledLetter('7', 'bold')])
    .toEqual(['𝑥', 'ℎ', 'ℬ', 'ℝ', '𝝅', '𝟕']);
});
test('the nearest there is: digits do not lean, and signs have no forms', () => {
  expect([styledLetter('7'), styledLetter('7', 'boldItalic'), styledLetter('+', 'bold')]).toEqual(['7', '𝟕', '+']);
  expect([hasLetterForms('x'), hasLetterForms('+')]).toEqual([true, false]);
});
test('which letter such a character shows', () => {
  expect(plainLetter('ℎ')).toEqual({ letter: 'h', look: expect.objectContaining({ style: 'italic' }) });
  expect(plainLetter('h')).toBeUndefined();
  expect(plainLetters('𝐟(𝑥)=ℵ')).toBe('f(x)=ℵ');
});
test('what characters are to each other', () => {
  expect(['x', '+', '=', '(', ']', ',', '∑', '…', ' ', '→', '∞', '𝑥'].map(classOf))
    .toEqual(['ordinary', 'binary', 'relation', 'open', 'close', 'punctuation', 'operator', 'inner', 'space', 'relation', 'ordinary', 'ordinary']);
  expect(['∫', '∮', '∑'].map(isIntegral)).toEqual([true, true, false]);
});
