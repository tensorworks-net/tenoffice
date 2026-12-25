import { expect, test } from 'vitest';
import { formatAt, formatOver, internFormat, mergeFormat, resolveFormat, styleFormat } from './format.ts';
import { gridOf } from './grid.ts';
import type { CellFormat, NamedStyle } from './model.ts';

const styles: Record<string, NamedStyle> = {
  Normal: { format: { font: { font: { latin: 'Calibri' }, size: 11, scheme: 'minor', family: 2 } } },
  Percent: { format: { number: '0%', font: { size: 99 } }, applies: ['number'] },
  Title: { format: { font: { font: { latin: 'Cambria' }, size: 18, bold: true } } },
};

test('formats with the same content are one object, and share their parts', () => {
  const a = internFormat({ number: '0', font: { bold: true, size: 9 } }),
    b = internFormat({ font: { size: 9, bold: true }, number: '0' });
  expect(a).toBe(b);
  expect(internFormat({ font: { bold: true, size: 9 }, fill: undefined! }).font).toBe(a.font);
  expect(internFormat({ number: '1' })).not.toBe(internFormat({ number: '01' }));
});

test('a format lies over its style, property by property', () => {
  expect(resolveFormat({ styles }, { style: 'Title', font: { size: 20 } }).font).toEqual({
    font: { latin: 'Cambria' },
    size: 20, bold: true,
  });
});

test('a font of another name does not keep the role the old one had in the theme', () => {
  expect(mergeFormat(styles['Normal']!.format, { font: { font: { latin: 'Arial' } } }).font).toEqual({
    font: { latin: 'Arial' },
    size: 11,
  });
});

test('a style only gives what it applies', () => {
  expect(styleFormat(styles, 'Percent')).toEqual({ number: '0%', font: styles['Normal']!.format.font });
});

test('cells without a format look like their row, then their column', () => {
  const grid = gridOf({
    cells: [
      [0, 0, { value: 1 }],
      [0, 1, { format: { number: 'c' } }],
    ],
    rows: [[0, 1, { format: { number: 'r' } }]],
    columns: [[0, 5, { format: { number: 'k' } }]],
  });
  const number = (row: number, column: number) => formatAt({ styles }, { grid }, row, column).number;
  expect([number(0, 0), number(0, 1), number(0, 2), number(1, 1), number(1, 9)]).toEqual([undefined, 'c', 'r', 'k', undefined]);
});

test('what a format says over another gives the whole again', () => {
  const formats: CellFormat[] = [
    {},
    { number: '0' },
    { locked: false },
    { fill: { type: 'pattern', pattern: 'solid', color: { rgb: 'FF0000' } } },
    { font: { font: { latin: 'Arial' }, size: 10, bold: true, underline: 'single', accounting: true } },
    { font: { font: { latin: 'Arial' }, scheme: 'minor', size: 10 } },
    { borders: { left: { style: 'thin' } }, align: { wrap: true, rotation: 45 } },
  ];
  const states = (format: CellFormat) => formatOver({}, format); // without what is only a default said aloud
  for (const base of formats) for (const full of formats) {
    if (base.font?.font && !full.font?.font) continue; // a font always has a name in files
    expect(states(mergeFormat(base, formatOver(base, full)))).toEqual(states(full));
  }
  expect(formatOver({ number: '0', font: { bold: true } }, {})).toEqual({ number: 'General', font: { bold: false } });
});
