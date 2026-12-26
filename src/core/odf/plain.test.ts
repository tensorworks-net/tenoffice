import { expect, test } from 'vitest';
import type { CharacterProps } from '../text/properties.ts';
import { beyond, takenBack } from './plain.ts';

test('what is so already is left out, but for a style', () => {
  expect(beyond({ size: 12, bold: true, style: 'A' }, { size: 12, bold: false, style: 'A' })).toEqual({ bold: true, style: 'A' });
});

test('of fonts those stay that are another one for their script', () => {
  const below: CharacterProps = { font: { latin: 'Arial', complex: 'Arial' } };
  expect(beyond({ font: { latin: 'Arial', complex: 'David' } }, below)).toEqual({ font: { complex: 'David' } });
  expect(beyond({ font: { latin: 'Arial', complex: 'Arial' }, size: 9 }, below)).toEqual({ size: 9 });
});

test('what is said below is taken back where it is not usual', () => {
  expect(takenBack({ bold: true, size: 12 }, { bold: false, size: 12, italic: false })).toEqual({ bold: false });
});
