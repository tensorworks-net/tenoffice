import { expect, test } from 'vitest';
import { fromBase64 } from '../../core/base64.ts';
import { Pictures } from './pictures.ts';

test('distinct pictures of equal size and their repeated copies keep the correct image IDs', () => {
  const gif = fromBase64('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==');
  const pictures = new Pictures(), color = (red: number): string | undefined => {
    const data = gif.slice();
    data[13] = red;
    return pictures.picture(data);
  };
  const first = color(1);
  expect(color(1)).toBe(first);
  const second = color(2), third = color(3);
  expect([color(3), color(2), color(1)]).toEqual([third, second, first]);
  expect(Object.values(pictures.media).map(({ data }) => data[13])).toEqual([1, 2, 3]);
});
