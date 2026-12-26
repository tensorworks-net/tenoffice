import { expect, test } from 'vitest';
import { applyAll } from '../../document/op.ts';
import { isParagraph, paragraph, richText, run, type RichText } from '../text.ts';
import { PLAIN } from './context.ts';
import { linkAt, setLink } from './links.ts';
import { caret, select, type TextSelection } from './selection.ts';

const a = { url: 'https://a' }, b = { anchor: 'b' };
const document: RichText = { blocks: [paragraph([run('one '), run('t', { link: a, bold: true }), run('wo', { link: a }), run(' three')])] };
const links = (selection: TextSelection, link: typeof a | typeof b | null, text?: string) =>
  applyAll(document, setLink(document, selection, PLAIN, link, text).ops).blocks.map((block) => isParagraph(block) && block.content.map((piece) => [piece.text, piece.props.link]));

test('a link is all the text that has it', () => {
  expect([4, 5, 7].map((offset) => linkAt(document, caret([], offset)))).toEqual(Array(3).fill({ path: [], from: 4, to: 7, link: a }));
  expect([linkAt(document, caret([], 2)), linkAt(document, select([], 1, 6))]).toEqual([undefined, undefined]);
});

test('for what is selected, for the one the caret is in, or a new one', () => {
  expect(links(caret([], 5), b)).toEqual([[['one ', undefined], ['t', b], ['wo', b], [' three', undefined]]]);
  expect(links(caret([], 5), null)).toEqual([[['one ', undefined], ['t', undefined], ['wo three', undefined]]]);
  expect(links(select([], 0, 3), b)).toEqual([[['one', b], [' ', undefined], ['t', a], ['wo', a], [' three', undefined]]]);
  expect(links(caret([], 0), a)).toEqual([[['https://a', a], ['one ', undefined], ['t', a], ['wo', a], [' three', undefined]]]);
  expect(links(caret([], 0), a, 'x')![0]).toHaveLength(5);
  expect(setLink(richText('x'), caret([], 0), PLAIN, null).ops).toEqual([]);
});
