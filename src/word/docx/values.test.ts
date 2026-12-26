import { expect, test } from 'vitest';
import { halfPoints, measure, toMeasure } from './values.ts';

test('of a length in points what is over is dropped, with another unit it is rounded', () => { // word-units.docx U7, word-units2.docx V3
  expect(['240.02pt', '240.03pt', '-1.26pt', '8.46737cm', '8.46772cm', '1in'].map(measure)).toEqual([240, 240, -1.25, 240, 240.05, 72]);
  expect(['11.75pt', '11.3pt', '12pt', '23'].map(halfPoints)).toEqual([11.5, 11, 12, 11.5]);
});

test('no length is longer than Word can have it: from 32768 on it takes them for negative ones', () => {
  expect([1584, 1700, -1700].map(toMeasure)).toEqual([31680, 31680, -31680]);
});
