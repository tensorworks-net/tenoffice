import { expect, test } from 'vitest';
import { colorFrom } from './colors.ts';
import { fits } from './search.ts';

const ALL = [{ label: 'Margins', group: 'Page' }, { label: 'Bookmark', group: 'References' }, { label: 'Table', group: 'Insert' }, { label: 'Table settings', group: 'Table' }, { label: 'Page color', group: 'Page', words: 'background' }];
const found = (typed: string): string[] => ALL.map((one) => [one.label, fits(one, typed)] as const).filter(([, how]) => how > 0).sort(([, a], [, b]) => b - a).map(([label]) => label);

test('commands are found by their names first, then by what they are like', () => {
  expect(found('mar')).toEqual(['Margins', 'Bookmark']);
  expect(found('table')[0]).toBe('Table');
  expect(found('background')).toEqual(['Page color']);
  expect(found('page margins')).toEqual(['Margins']);
  expect(found('nothing')).toEqual([]);
});

test('colors as they are typed', () => {
  expect(colorFrom('#ff8800')).toEqual({ rgb: 'FF8800' });
  expect(colorFrom('f80')).toEqual({ rgb: 'FF8800' });
  expect(colorFrom('chair')).toBeUndefined();
});
