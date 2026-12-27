import { expect, test } from 'vitest';
import { piecesOf, wordAt } from './written.ts';

const color = [1, 2, 3, 1] as const;

test('cuts a formula where something begins or ends', () => {
  const pieces = piecesOf({ text: '=A1+B2', from: 0, to: 0, places: [{ at: 1, end: 3, color }, { at: 4, end: 6, color }] as never });
  expect(pieces.map(({ text, color: own }) => [text, own])).toEqual([['=', undefined], ['A1', 'rgb(1 2 3)'], ['+', undefined], ['B2', 'rgb(1 2 3)']]);
});

test('says what is selected, also across the parts of a formula', () => {
  const pieces = piecesOf({ text: 'one two', from: 2, to: 5 });
  expect(pieces.map(({ text, isSelected }) => [text, isSelected])).toEqual([['on', false], ['e t', true], ['wo', false]]);
  expect(piecesOf({ text: '', from: 0, to: 0 })).toEqual([]);
});

test('finds the word around a place', () => {
  expect(wordAt('=SUM(B2:C3)', 2)).toEqual([1, 4]);
  expect(wordAt('one två', 5)).toEqual([4, 7]);
});
