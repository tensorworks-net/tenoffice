import { expect, test } from 'vitest';
import { isParagraph, type Paragraph } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import { read as readHtml } from '../html/read.ts';
import type { WordDocument } from '../model.ts';
import { read } from './read.ts';
import { write } from './write.ts';

const lines = ({ body }: WordDocument): string[] => body.blocks.filter(isParagraph).map(({ content }: Paragraph) => content.map(({ text = '' }) => text).join(''));
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const written = async (document: WordDocument, options = {}): Promise<string> => new TextDecoder().decode(await write(document, options));

test('each line is a paragraph, whatever ends it', () => {
  expect(lines(read(utf8('a\r\nb\rc\n\nd\n')))).toEqual(['a', 'b', 'c', '', 'd']);
  expect(lines(read(utf8('')))).toEqual(['']);
});

test('the encoding is found out', () => {
  expect(lines(read(new Uint8Array([0xef, 0xbb, 0xbf, 0xc3, 0xa9])))).toEqual(['é']);
  expect(lines(read(new Uint8Array([0xff, 0xfe, 0xe9, 0])))).toEqual(['é']);
  expect(lines(read(new Uint8Array([0x63, 0x61, 0x66, 0xe9])))).toEqual(['café']);
});

test('lists have their signs and tables their columns', async () => {
  const document = readHtml('<ol><li>a<ul><li>b</ul><li>c</ol><table><tr><td>one<td>2<tr><td>x<td>three</table><p>end');
  expect(await written(document)).toBe(['1. a', '    ◦ b', '2. c', '+-----+-------+', '| one | 2     |', '+-----+-------+', '| x   | three |', '+-----+-------+', 'end', ''].join('\n'));
});

test('lines that were broken to fit are put together', () => {
  const text = 'The first paragraph of this text goes on\nin the next line.\n\n- an item\n- another\n\nThe second one is a paragraph that ends.\nShort.\n';
  expect(lines(read(utf8(text), { wrapped: true }))).toEqual(['The first paragraph of this text goes on in the next line.', '- an item', '- another', 'The second one is a paragraph that ends. Short.']);
});

test('what is lost is told', async () => {
  const messages: string[] = [];
  await write(createDocument([{ type: 'paragraph', props: { align: 'center' }, content: [] }]), { onWarning: ({ message }) => messages.push(message) });
  expect(messages).toEqual(['Fonts, colors and spacing cannot be written in this format']);
});

test('lines in Hebrew run from right to left, and so does all in them but Latin words', () => {
  const { body: { blocks } } = read(utf8('שלום (12) abc!\nplain'));
  expect(blocks.filter(isParagraph).map((block) => [block.props.rtl, block.content.map(({ text: said, props: { rtl } }) => [said, rtl])])).toEqual([[true, [['שלום (12) ', true], ['abc', undefined], ['!', true]]], [undefined, [['plain', undefined]]]]);
});
