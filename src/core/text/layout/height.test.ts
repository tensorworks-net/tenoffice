// What makes a line higher in Word, as its own PDFs have it.
import { expect, test } from 'vitest';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import { solid } from '../../paint/scene.ts';
import { layoutParagraph, type LayoutInline, type LayoutParagraph, type TextStyle } from '../layout.ts';
import type { LineSpacing } from '../properties.ts';
import { lineBox } from './height.ts';

// At size 10 every letter is 5 wide, and a line 10 high with its baseline at 8.
const black = solid([0, 0, 0, 1]), fonts = fixedFonts();
const style: TextStyle = { font: { latin: 'Test' }, size: 10, fill: black };
const inline = (text: string, more: Partial<TextStyle> = {}): LayoutInline => ({ text, style: { ...style, ...more } });
const picture = (ascent: number): LayoutInline => ({ embed: { type: 'x' }, style, width: 20, ascent, descent: 0 });
const lines = (inlines: readonly LayoutInline[], rest: Partial<LayoutParagraph> = {}, width = 100) =>
  layoutParagraph({ inlines, mark: style, ...rest }, { fonts, width }).lines;
// Height and baseline of the first line.
const box = (inlines: readonly LayoutInline[], rest?: Partial<LayoutParagraph>): number[] => {
  const { height, baseline } = lines(inlines, rest)[0]!;
  return [height, baseline].map((value) => Math.round(value * 100) / 100);
};
const border = { style: 'single', width: 1, space: 2, paint: black };

test('emphasis marks take a quarter of the line, on the side where they are', () => { // word-run-formatting.docx RF10
  expect(box([inline('a', { emphasis: 'dot' })])).toEqual([12.5, 10.5]);
  expect(box([inline('a', { emphasis: 'underDot' })])).toEqual([12.5, 8]);
  expect(box([inline('a'), inline(' ', { emphasis: 'dot', size: 30 }), inline('b')])).toEqual([12.5, 10.5]);
});

test('an empty Word paragraph takes its mark at full height and follows its position and emphasis', () => { // RF8
  const empty = (more: Partial<TextStyle>) => box([], { mark: { ...style, ...more } });
  expect(empty({ shift: { scale: 1, raise: 6 } })).toEqual([14, 14]);
  expect(empty({ shift: { scale: 0.65, raise: 3, inFull: 0 } })).toEqual([10, 8]);
  expect(empty({ emphasis: 'dot' })).toEqual([12.5, 10.5]);
  expect(empty({ border })).toEqual([10, 8]);
  expect(box([], { mark: { ...style, emphasis: 'dot' }, compatibility: { lineHeight: 'slides' } })).toEqual([12, 9.6]);
});

test('a line spacing that adds as much as emphasis marks need only moves the text', () => { // word-stops-text.docx RF22
  const spaced = (multiple: number) => box([inline('a', { emphasis: 'dot' })], { lineSpacing: { multiple } });
  expect(spaced(1.25)).toEqual([12.5, 10.5]);
  expect(spaced(1.5)).toEqual([15, 10.5]);
  expect(box([inline('a', { emphasis: 'dot' })], { lineSpacing: { exactly: 12 } })).toEqual(box([inline('a')], { lineSpacing: { exactly: 12 } }));
});

test('a border around letters has its room on each side of them', () => { // word-run-formatting2.docx RF14 to RF17
  expect(box([inline('a', { border })])).toEqual([16, 11]);
  expect(box([inline('a'), inline('b', { border })], { lineSpacing: { multiple: 1.5 } })).toEqual([24, 11]);
  const at = (inlines: readonly LayoutInline[]) => lines(inlines)[0]!.fragments.map(({ text, x }) => [text, x]);
  expect(at([inline('a'), inline('b', { border }), inline('c')])).toEqual([['a', 0], ['b', 8], ['c', 16]]);
  expect(at([inline('a', { border }), inline('b', { border: { ...border } }), inline('c', { border: { ...border, width: 2 } })]))
    .toEqual([['a', 3], ['b', 8], ['c', 20]]); // equal borders are one box, others stand beside each other
});

test('the shadow of a border takes as much room again as its line', () => { // word-stops-text.docx RF24
  expect(box([inline('a', { border: { ...border, shadow: true } })])).toEqual([18, 12]);
});

test('text with a border has the border\'s room at both ends of every line', () => { // word-stops-text2.docx RF32
  const [first, second] = lines([inline('aaaa bbbb', { border })], {}, 30);
  expect([first, second].map((line) => line!.fragments.find(({ text }) => text?.trim())!.x)).toEqual([3, 3]);
  expect(lines([inline('aaaa bbbb', { border })], {}, 50)).toHaveLength(2); // 45 of letters, and 6
});

test('a number larger than the text makes its line higher above the baseline only', () => { // word-stops-lists.docx LI4, LI5
  const label = { text: '1', style: { ...style, size: 20 } };
  expect(box([inline('a')], { label })).toEqual([18, 16]);
  expect(box([inline('a')], { label, lineSpacing: { multiple: 2 } })).toEqual([28, 16]); // the multiple is of the text
});

test('a line with nothing but a small picture is as high as one of text', () => { // word-stops-text.docx PB8
  expect(box([picture(4)], { mark: { ...style, size: 30 } })).toEqual([10, 4]);
  expect(box([picture(30)])).toEqual([30, 30]);
});

test('a line of spaces with a final page break uses its paragraph mark for height', () => { // word-probes.docx U8a7
  const tall = { size: 28 };
  expect(box([inline('     ', tall), inline('\f', tall)])).toEqual([10, 8]);
  expect(box([inline('     ', tall), inline('\fnext', tall)])).toEqual([28, 22.4]);
  expect(box([inline('     ', tall), inline('\v', tall)])).toEqual([28, 22.4]);
});

test('of paragraphs shown as one each line is spaced as the one it ends in', () => { // word-stops-hidden2.docx HD16
  const parts = [{ start: 5, lineSpacing: { multiple: 2 } }];
  expect(lines([inline('aaa bbb ccc ddd')], { parts }, 20).map(({ height }) => height)).toEqual([10, 20, 20, 20]);
});

// Of a page that PowerPoint 2021 drew, letters of 20 points: Arial and Calibri, in parts of the size.
test('the baseline of a line on a slide is where PowerPoint has it, whatever the spacing', () => {
  const [arial, calibri] = [0.972, 0.936].map((ascent) => ({ ascent: 20 * ascent, descent: 20 * (1.2 - ascent) }));
  const at = (extent: typeof arial, lineSpacing: LineSpacing): number => lineBox(extent!, { lineSpacing, compatibility: { lineHeight: 'slides' } }).baseline / 20;
  const multiples = [[0.6, 0.541, 0.541], [0.7, 0.631, 0.631], [0.8, 0.733, 0.721], [0.9, 0.853, 0.817], [1, 0.973, 0.937], [1.1, 0.991, 0.991], [1.5, 1.351, 1.351], [2, 1.801, 1.801]] as const;
  for (const [multiple, first, second] of multiples) {
    expect(at(arial, { multiple })).toBeCloseTo(first, 2);
    expect(at(calibri, { multiple })).toBeCloseTo(second, 2);
  }
  for (const [size, first, second] of [[0.7, 0.525, 0.525], [0.9, 0.675, 0.675], [1, 0.773, 0.75], [1.1, 0.871, 0.835], [1.5, 1.129, 1.129]] as const) {
    expect(at(arial, { exactly: 20 * size })).toBeCloseTo(first, 1.7);
    expect(at(calibri, { exactly: 20 * size })).toBeCloseTo(second, 1.7);
  }
});
