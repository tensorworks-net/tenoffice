import { expect, test } from 'vitest';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import { solid } from '../paint/scene.ts';
import { layoutParagraph, type LayoutInline, type LayoutParagraph, type TextStyle } from '../text/layout.ts';
import { textIn, type AccessNode } from './tree.ts';
import { textNodes, type TextOptions } from './text.ts';

const style = (more: Partial<TextStyle> = {}): TextStyle => ({ font: { latin: 'Test' }, size: 10, fill: solid([0, 0, 0, 1]), ...more });
const read = (inlines: readonly LayoutInline[], options: TextOptions = {}, width = 1000, more: Partial<LayoutParagraph> = {}): readonly AccessNode[] =>
  textNodes(layoutParagraph({ mark: style(), inlines, ...more }, { width, fonts: fixedFonts() }).lines, options);

test('runs that look the same are one piece, others are not', () => {
  expect(read([{ text: 'one ', style: style() }, { text: 'two', style: style() }, { text: ' three', style: style({ underline: { style: 'single' } }) }]).map(({ text, start }) => [text, start]))
    .toEqual([['one two', 0], [' three', 7]]);
});

test('letters of private use are bullets, and what divides a word is not said', () => {
  expect(read([{ text: 'x', style: style() }], {}, 1000, { label: { text: '\uf0b7', style: style() }, indentStart: 20, indentFirst: -20 }).map(({ text }) => text)).toEqual(['•', ' ', 'x']);
  expect(read([{ text: 'divi\u00added', style: style() }]).map(({ text }) => text).join('')).toBe('divided');
});

test('a mark goes around what it is about, cutting a piece it begins in', () => {
  const nodes = read([{ text: 'one two three', style: style() }], { marks: [{ from: 4, to: 7, node: { role: 'marked', name: 'A' } }] });
  expect(nodes.map((node) => [node.role, textIn(node)])).toEqual([['text', 'one '], ['marked', 'two'], ['text', ' three']]);
  expect(nodes[1]!.children![0]!.box).toMatchObject({ x: 20, width: 15 }); // letters are 5 points wide
});

test('marks in marks are nested, the outermost first', () => {
  const marks = [{ from: 0, to: 7, node: { role: 'marked' as const, name: 'A' } }, { from: 4, to: 7, node: { role: 'inserted' as const, name: 'B' } }];
  const [outer, rest] = read([{ text: 'one two three', style: style() }], { marks });
  expect(outer!.children!.map((node) => [node.role, textIn(node)])).toEqual([['text', 'one '], ['inserted', 'two']]);
  expect(rest!.role).toBe('text');
});

test('a link over two lines is one link', () => {
  const link = style({ link: { url: 'https://example.com' } }), nodes = read([{ text: 'one two', style: link }], {}, 25);
  expect(nodes.map(({ role, children }) => [role, children!.length])).toEqual([['link', 2]]);
});

test('text from right to left is read in its own order', () => {
  expect(textIn({ role: 'paragraph', children: read([{ text: '\u05d0\u05d1 abc \u05d2\u05d3', style: style() }], {}, 1000, { rtl: true }) })).toBe('\u05d0\u05d1 abc \u05d2\u05d3');
});

test('pieces say their language if it is another than that of the paragraph', () => {
  const nodes = read([{ text: 'one ', style: style({ language: 'en-US' }) }, { text: 'deux', style: style({ language: 'fr-FR' }) }], { language: 'en-US' });
  expect(nodes.map(({ language }) => language)).toEqual([undefined, 'fr-FR']);
});

test('objects are what the application makes of them: something, nothing, or the text shown for them', () => {
  const embed = { type: 'x' }, object = { embed, style: style(), shows: 'abc' };
  const made = (result: AccessNode | null | undefined) => read([object], { object: () => result }).map(({ role, text }) => [role, text]);
  expect([made({ role: 'math', name: 'x' }), made(null), made(undefined)]).toEqual([[['math', undefined]], [], [['text', 'abc']]]);
});
