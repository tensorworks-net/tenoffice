import { expect, test } from 'vitest';
import { applyAll } from '../../document/op.ts';
import { paragraph, run, type Paragraph, type RichText } from '../text.ts';
import { PLAIN } from './context.ts';
import { applyLook, copyLook, similarText } from './painter.ts';
import { caret, select } from './selection.ts';

const text: RichText = { blocks: [paragraph([run('ab', { bold: true, size: 20 }), run('cd')], { align: 'center' }), paragraph([run('one two', { italic: true, link: { url: 'u' } })], { indentStart: 5 })] };
const painted = (from: ReturnType<typeof select>, to: ReturnType<typeof select>) => (applyAll(text, applyLook(text, to, PLAIN, copyLook(text, from, PLAIN)!).ops) as RichText).blocks[1] as Paragraph;

test('a part of a paragraph gives the look of its letters, and leaves links', () => {
  const { content, props } = painted(select([], 0, 1), select([], 5, 8));
  expect(content.map(({ text, props }) => [text, props])).toEqual([['one', { bold: true, size: 20, link: { url: 'u' } }], [' two', { italic: true, link: { url: 'u' } }]]);
  expect(props).toEqual({ indentStart: 5 });
});

test('a caret takes the look of the paragraph too, and gives it', () => {
  const { content, props } = painted(caret([], 1), caret([], 6));
  expect(content.map(({ text, props }) => [text, props.bold])).toEqual([['one', true], [' two', undefined]]);
  expect(props).toEqual({ align: 'center' });
});

test('what a style brings is taken away by saying so', () => {
  const styled = { ...PLAIN, character: (_document: unknown, _path: unknown, { props }: Paragraph, own: object) => ({ ...(props.indentStart && { bold: true, underline: 'single' as const, size: 9 }), ...own }) };
  const after = applyAll(text, applyLook(text, select([], 5, 8), styled, copyLook(text, select([], 2, 3), styled)!).ops) as RichText;
  expect((after.blocks[1] as Paragraph).content[0]!.props).toEqual({ bold: false, underline: 'none', link: { url: 'u' } });
});

test('text that looks alike', () => {
  const all: RichText = { blocks: [paragraph([run('a', { bold: true }), run('b')]), paragraph([run('c', { bold: true, language: 'de' })]), paragraph([run('d', { bold: true })], { align: 'end' })] };
  expect(similarText(all, select([], 0, 1))).toEqual([{ path: [], from: 0, to: 1 }, { path: [], from: 3, to: 4 }]);
});
