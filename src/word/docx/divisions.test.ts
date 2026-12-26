// What web pages leave in Word's files: their boxes.
import { expect, test } from 'vitest';
import type { Paragraph } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { bodyOf, documentOf } from './testing.ts';

const line = (side: string): string => `<w:${side} w:val="single" w:sz="12" w:space="4" w:color="000000"/>`, none = (side: string): string => `<w:${side} w:val="none" w:sz="0" w:space="0" w:color="auto"/>`;
const division = (id: number, [left, right, top, bottom]: readonly number[], lines = none, inside = ''): string =>
  `<w:div w:id="${id}"><w:marLeft w:val="${left}"/><w:marRight w:val="${right}"/><w:marTop w:val="${top}"/><w:marBottom w:val="${bottom}"/><w:divBdr>${['top', 'left', 'bottom', 'right'].map(lines).join('')}</w:divBdr>${inside && `<w:divsChild>${inside}</w:divsChild>`}</w:div>`;
const p = (text: string, id?: number, props = ''): string => `<w:p><w:pPr>${props}${id === undefined ? '' : `<w:divId w:val="${id}"/>`}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
const open = (body: string, divisions: string): WordDocument =>
  documentOf(body, { webSettings: `<w:webSettings><w:divs>${divisions}</w:divs></w:webSettings>` });
const propsOf = ({ body }: WordDocument): Paragraph['props'][] => body.blocks.map((block) => (block as Paragraph).props);

test('paragraphs of a box are indented by it, and those at its ends are apart from others', () => {
  const props = propsOf(open(p('a') + p('b', 1) + p('c', 1, '<w:ind w:left="200"/>') + p('d', 1, '<w:spacing w:after="400"/>') + p('e'), division(1, [720, 360, 120, 240])));
  expect(props).toEqual([{}, { indentStart: 36, indentEnd: 18, spaceBefore: 6 }, { indentStart: 46, indentEnd: 18 }, { indentStart: 36, indentEnd: 18, spaceAfter: 20 }, {}]);
});

test('boxes in boxes add up, their distances do not', () => {
  const props = propsOf(open(p('a', 1) + p('b', 2) + p('c', 2), division(1, [720, 0, 120, 60], none, division(2, [360, 0, 40, 200]))));
  expect(props).toEqual([{ indentStart: 36, indentEnd: 0, spaceBefore: 6 }, { indentStart: 54, indentEnd: 0, spaceBefore: 2 }, { indentStart: 54, indentEnd: 0, spaceAfter: 10 }]);
});

test('one that comes again has only lines at its sides, as in Word', () => {
  const [first, second, , again] = propsOf(open(p('a', 1) + p('b', 1) + p('c') + p('d', 1), division(1, [0, 0, 0, 0], line)));
  const black = { style: 'single', width: 1.5, space: 4, color: { rgb: '000000' } };
  expect(first).toEqual({ indentStart: 0, indentEnd: 0, borderTop: black, borderStart: black, borderBottom: black, borderEnd: black });
  expect(second).toEqual(first);
  expect(again).toEqual({ indentStart: 0, indentEnd: 0, borderStart: black, borderEnd: black });
});

test('those that nobody sees stay what they are', () => {
  const document = open(p('a', 1) + p('b', 7), division(1, [0, 0, 0, 0]));
  expect(propsOf(document)).toEqual([{ extra: '<w:divId w:val="1"/>' }, { extra: '<w:divId w:val="7"/>' }]);
  expect(bodyOf(document)).toContain('<w:divId w:val="1"/>');
  expect(bodyOf(open(p('a', 1), division(1, [720, 0, 0, 0])))).not.toContain('divId');
});
