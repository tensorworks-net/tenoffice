import { expect, test } from 'vitest';
import { shape, textBox } from '../../../core/drawing/edit/insert.ts';
import { loadPresets } from '../../../core/drawing/geometry/presets.ts';
import type { Drawing } from '../../../core/drawing/model.ts';
import { painters } from '../../../core/drawing/paint/testing.ts';
import { fixedFonts } from '../../../core/fonts/fixed-fonts.ts';
import type { FontFace, Fonts } from '../../../core/fonts/fonts.ts';
import { createPresentation } from '../../create.ts';
import type { SlideEnvironment } from '../../layout/index.ts';
import { Person } from '../testing.ts';
import { merging } from './index.ts';

// Every letter is a square.
const face = { measures: { unitsPerEm: 1000 }, outline: () => [['M', 0, 0], ['L', 500, 0], ['L', 500, 500], ['L', 0, 500], ['Z']] } as unknown as FontFace;
const fonts: Fonts = { ...fixedFonts(), shape: (text) => [{ face, glyphs: [...text].map((letter, i) => ({ glyph: 1, advance: 500, x: 0, y: 0, cluster: i, code: letter.codePointAt(0)! })) }] as never };
const environment: SlideEnvironment = { ...painters, fonts, presets: await loadPresets() };
const blank = createPresentation(), fill = { type: 'solid', color: { rgb: 'FF0000' } } as const;
const with2 = (one: Drawing, other: Drawing): Person => {
  const me = new Person({ ...blank, slides: [{ ...blank.slides[0]!, shapes: [one, other] }] }, environment);
  me.editor.selection = { drawings: [{ path: ['slides', 0, 'shapes', 0] }, { path: ['slides', 0, 'shapes', 1] }] };
  return me;
};
const box = (id: string, x: number): Drawing => ({ ...shape('rect', { x, y: 100, width: 200, height: 100 }, { fill }), id });

test('two shapes become one, which is selected', () => {
  const me = with2(box('2', 100), box('3', 200));
  me.done(merging('union', environment)(me.document, me.selection));
  expect(me.document.slides[0]!.shapes).toMatchObject([{ id: '2', frame: { x: 100, y: 100, width: 300, height: 100 } }]);
  expect(me.selected).toBe('0');
});

test('letters are cut out of what is behind them', () => {
  const me = with2(box('2', 100), { ...textBox({ x: 120, y: 120, width: 160, height: 40 }, 'ab'), id: '3' });
  me.done(merging('subtract', environment)(me.document, me.selection));
  const [only, ...more] = me.document.slides[0]!.shapes, geometry = only?.type === 'shape' ? only.geometry : undefined;
  expect(more).toEqual([]);
  expect(geometry && 'custom' in geometry && geometry.custom.paths.flatMap(({ commands }) => commands).filter(([command]) => command === 'moveTo').length).toBeGreaterThan(1);
});
