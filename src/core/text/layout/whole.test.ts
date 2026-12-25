import { expect, test } from 'vitest';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import { solid } from '../../paint/scene.ts';
import { caretAt, layoutParagraph, offsetAt, paintLines, type TextStyle } from '../layout.ts';

// At size 10 every letter is 5 wide and a line 10 high, 8 of it above the baseline.
const fonts = fixedFonts(), style: TextStyle = { font: { latin: 'Test' }, size: 10, fill: solid([0, 0, 0, 1]) };
const layOut = (together: TextStyle['together'], vertical?: 'eastAsian', width = 100) =>
  layoutParagraph({ inlines: [{ text: 'ab ', style }, { text: 'uvwxy', style: { ...style, ...(together && { together }) } }, { text: 'cd', style }], mark: style }, { fonts, width, ...(vertical && { vertical }) });
const texts = (layout: ReturnType<typeof layOut>): unknown[] => paintLines(layout, 0, 0).flatMap((item): unknown[] => (item.type === 'text' ? [[item.text, item.x, item.y, item.width, item.font.size]]
  : item.type === 'group' ? [[item.transform, ...item.items.map((inner) => (inner.type === 'text' ? [inner.text, inner.x, inner.y, inner.width] : []))]] : []));

test('two lines of half the size take the room of the longer one', () => {
  const layout = layOut({ lines: true }), { baseline, height } = layout.lines[0]!;
  expect(height).toBe(10);
  expect(texts(layout)).toEqual([['ab ', 0, baseline, 15, 10], ['uvw', 15, baseline - 4, 7.5, 5], ['xy', 15, baseline + 1, 5, 5], ['cd', 22.5, baseline, 10, 10]]);
});
test('words are not parted by them, if there are several, and East Asian letters are', () => {
  const lines = (text: string) => texts(layoutParagraph({ inlines: [{ text, style: { ...style, together: { lines: true } } }], mark: style }, { fonts, width: 100 })).map((item) => (item as string[])[0]);
  expect(lines('two lines in one')).toEqual(['two lines ', 'in one']);
  expect(lines('\u5168\u90e8\u306e\u6587')).toEqual(['\u5168\u90e8', '\u306e\u6587']);
});
test('with brackets as high as the line around them', () => {
  const layout = layOut({ lines: true, brackets: '()' }), { baseline } = layout.lines[0]!;
  expect(texts(layout).slice(1, 5)).toEqual([['(', 15, baseline, 5, 10], ['uvw', 20, baseline - 4, 7.5, 5], ['xy', 20, baseline + 1, 5, 5], [')', 27.5, baseline, 5, 10]]);
});
test('they are not parted at the end of a line, and the caret goes through them', () => {
  const layout = layOut({ lines: true }, undefined, 20);
  expect(layout.lines.map(({ start, end }) => [start, end])).toEqual([[0, 3], [3, 10]]);
  expect(caretAt(layout, 4, fonts).x).toBeCloseTo(1.5);
  expect(offsetAt(layout, 7.4, 15, fonts).offset).toBe(8);
});
test('letters beside each other in a line that runs down take the place of one, and stand upright', () => {
  const [, beside, after] = texts(layOut({ upright: true }, 'eastAsian'));
  expect(beside).toEqual([[0, -1, 1, 0, 20, 5], ['uvwxy', -12.5, 3, 25]]);
  expect(after).toEqual(['cd', 25, 8, 10, 10]);
  expect(texts(layOut({ upright: true, squeezed: true }, 'eastAsian'))[1]).toMatchObject([[0, -1, 1, 0, 20, 5], ['uvwxy', -5, 3, 10]]);
});
test('in other lines they are letters like any others', () => expect(texts(layOut({ upright: true }))).toEqual(texts(layOut(undefined))));
