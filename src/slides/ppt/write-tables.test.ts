import { expect, test } from 'vitest';
import type { TableFrame } from '../../core/drawing/model.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { paintingWith } from '../../core/drawing/paint/load.ts';
import { asListStyle, shapeParagraphs } from '../../core/drawing/paint/paragraphs.ts';
import { layoutTable } from '../../core/drawing/paint/table.ts';
import { painters } from '../../core/drawing/paint/testing.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { richText } from '../../core/text/text.ts';
import { tableGroup } from './write-tables.ts';

const environment: DrawingEnvironment = {
  ...paintingWith(painters, {}), fonts: fixedFonts(), theme: OFFICE_THEME, colors: { theme: OFFICE_THEME.colors },
  paragraphs: (text, { defaults, box }) => shapeParagraphs(text, { styles: [asListStyle({ size: 10 }), asListStyle(defaults)], box }, environment),
};
const table = (width: number): TableFrame => ({
  type: 'table', id: '1', frame: { x: 0, y: 0, width, height: 40 },
  table: { columns: [{ id: '1', width }], rows: ['two words', 'two words'].map((text, i) => ({ id: String(i), height: 20, cells: [{ text: richText(text) }] })) },
});

test('rows are as high as the file says where a line is only just too long, and grow where nobody saw to them', () => {
  const heightOf = (width: number): number => layoutTable(table(width), environment).rows.at(-1)!;
  let least = 100;
  while (heightOf(least - 0.25) === 40) least -= 0.25; // the narrowest column with room for both words
  const written = (width: number) => { const { frame, children } = tableGroup(table(width), environment, new Map()); return [frame!.height, ...children.slice(0, 2).map((cell) => cell.frame!.height)]; };
  expect(heightOf(least * 0.99)).toBeGreaterThan(46);
  expect(written(least * 0.99)).toEqual([40, 20, 20]);
  expect(written(least * 0.9)[0]).toBe(heightOf(least * 0.9));
});
