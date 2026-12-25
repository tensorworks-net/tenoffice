import { expect, test } from 'vitest';
import { presetStyle, presetStyleNames } from './presets.ts';

test('all built-in styles are there', () => {
  const names = presetStyleNames();
  expect(names.filter((name) => name.startsWith('Table'))).toHaveLength(60);
  expect(names.filter((name) => name.startsWith('Pivot'))).toHaveLength(84);
  for (const name of names) expect(Object.keys(presetStyle(name)!.parts).length, name).toBeGreaterThan(3);
});

test('styles of a family differ in their accent', () => {
  expect(presetStyle('TableStyleMedium2')!.parts['headerRow']!.format).toEqual({
    font: { bold: true, color: { theme: 'lt1' } }, fill: { type: 'pattern', pattern: 'solid', color: { theme: 'accent1' } },
  });
  expect(presetStyle('TableStyleMedium7')!.parts['firstRowStripe']!.format).toEqual({
    fill: { type: 'pattern', pattern: 'solid', color: { theme: 'accent6', changes: [['tintShade', 0.8]] } },
  });
  expect(presetStyle('TableStyleMedium1')!.parts['wholeTable']!.format!.borders).toMatchObject({ left: { style: 'thin', color: { theme: 'dk1' } }, insideHorizontal: { style: 'thin' } });
  expect(presetStyle('TableStyleNone')).toBeUndefined();
});

test('the usual pivot style has its header where it belongs', () => {
  expect(presetStyle('PivotStyleLight16')!.parts['headerRow']!.format).toMatchObject({
    font: { bold: true }, fill: { color: { theme: 'accent1', changes: [['tintShade', 0.8]] } }, borders: { bottom: { style: 'thin' } },
  });
});
