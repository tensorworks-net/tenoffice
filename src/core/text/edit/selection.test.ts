import { expect, test } from 'vitest';
import { applyAll, type Op } from '../../document/op.ts';
import { sliceText } from '../delta.ts';
import { paragraph, plainText, richText } from '../text.ts';
import { mapSelection, select } from './index.ts';

const document = { body: richText(['one', 'two', 'three'].map((text) => paragraph(text))) };

// What is selected after operations.
const selected = (from: number, to: number, ...ops: Op[]): string => {
  const { anchor, focus } = mapSelection(select(['body'], from, to), ops, document);
  return plainText(sliceText(applyAll(document, ops).body, anchor.offset, focus.offset));
};

test('what is selected stays so when it is moved, and when others are', () => {
  const up: Op = { path: ['body'], move: 4, count: 4, to: 0 };
  expect(selected(4, 7, up)).toBe('two');
  expect(selected(8, 13, up)).toBe('three');
  expect(selected(0, 3, up)).toBe('one');
  expect(selected(0, 3, up, { path: ['body'], move: 0, count: 4, to: 4 })).toBe('one');
});
