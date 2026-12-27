import { expect, test } from 'vitest';
import { createWorkbook } from '../../sheets/create.ts';
import { asFormatting, fontChange } from './letters.ts';

test('letters of cells are said as those of texts', () => {
  const { character: { props } } = asFormatting({ font: { bold: true, size: 14, script: 'super' }, align: { horizontal: 'center' } });
  expect(props).toMatchObject({ bold: true, size: 14 });
});

test('fonts of the theme follow it, and others do not', () => {
  const book = createWorkbook();
  expect(fontChange({ size: 12 }, book)).toEqual({ font: { size: 12 } });
  expect(fontChange({ font: { latin: 'Arial' } }, book).font).toMatchObject({ font: { latin: 'Arial' }, scheme: null });
});
