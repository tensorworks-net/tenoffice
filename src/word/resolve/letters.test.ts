import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { paragraph, richText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import { withLetters } from './letters.ts';

const shape = (warp: string): Shape => ({ type: 'shape', id: '1', geometry: { preset: 'rect' }, body: { warp: { preset: warp } }, text: richText([paragraph('A', { style: 'Blue' })]) });
const plain = createDocument([paragraph('')]);
const document = { ...plain, styles: { ...plain.styles, Blue: { type: 'paragraph', name: 'Blue', character: { color: { rgb: '0000FF' }, font: { latin: '+mj-lt' } } } } } as typeof plain;

test('the letters of WordArt are given what the styles of the document say, wherever they stand', () => {
  const group: Drawing = { type: 'group', id: '2', inner: { x: 0, y: 0, width: 1, height: 1 }, children: [shape('textPlain')] };
  const [{ text }] = (withLetters(document, group) as typeof group).children as [Shape];
  expect(text!.blocks).toMatchObject([{ content: [{ text: 'A', props: { color: { rgb: '0000FF' }, font: { latin: document.theme.major.latin } } }] }]);
});

test('other text stays as it is, for it has its styles', () => {
  const other = shape('textNoShape');
  expect(withLetters(document, other)).toBe(other);
});
