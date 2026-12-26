import { expect, test } from 'vitest';
import type { AnchorPosition, InlineDrawing } from '../model.ts';
import { readAnchor, readRaise, writeAnchor, type Area } from './anchors.ts';

const MARGINS = { 'fo:margin-top': '1pt', 'fo:margin-right': '2pt', 'fo:margin-bottom': '3pt', 'fo:margin-left': '4pt' };
const at = (relation: string, position: string, flows: boolean, area?: Area): AnchorPosition & { readonly inCell?: boolean } => {
  const { y, inCell } = readAnchor({ 'text:anchor-type': 'paragraph' }, { ...MARGINS, 'style:vertical-pos': position, 'style:vertical-rel': relation, 'style:flow-with-text': String(flows) }, { x: 0, y: 5 }, true, { area, height: 20 }).anchor!;
  return { ...y, ...(inCell !== undefined && { inCell }) };
};

// LibreOffice 26.8 has them at these places.
test('what stays with its text is placed in the area of that text and not on the page', () => {
  expect(at('page', 'top', true)).toEqual({ relativeTo: 'margin', align: 'top' });
  expect(at('page', 'top', false)).toEqual({ relativeTo: 'page', align: 'top', inCell: false });
  expect(at('paragraph', 'top', true)).toEqual({ relativeTo: 'paragraph', align: 'top' });
});

test('in a header or footer that is all of its height', () => {
  const header = { top: 30, height: 60 }, place = (position: string): AnchorPosition => at('page-content', position, true, header);
  expect(['top', 'middle', 'bottom', 'from-top'].map(place)).toEqual([31, 50, 67, 35].map((offset) => ({ relativeTo: 'page', offset, inCell: false })));
  expect(at('page-content', 'top', false, header)).toEqual({ relativeTo: 'margin', align: 'top', inCell: false });
});

test('Word aligns drawings without their margins, and has none in a line', () => {
  const drawing = { anchor: { x: { relativeTo: 'margin', align: 'right' }, y: { relativeTo: 'paragraph', offset: 0 }, wrap: 'square' }, margin: { top: 1, right: 2, bottom: 3, left: 4 } } as const satisfies Pick<InlineDrawing, 'anchor' | 'margin'>;
  const sides = (given: Pick<InlineDrawing, 'anchor' | 'margin'>, fromOdf: boolean) => Object.keys(MARGINS).map((name) => writeAnchor(given, 0, { fromOdf }).style[name]);
  expect(sides(drawing, true)).toEqual(['1pt', '2pt', '3pt', '4pt']);
  expect(sides(drawing, false)).toEqual(['1pt', '0pt', '3pt', '4pt']);
  expect(sides({ margin: drawing.margin }, false)).toEqual(['0pt', '0pt', '0pt', '0pt']);
});

test('a drawing in the line stands on it, unless it goes by the height of the letters', () => {
  const raise = (relation: string, position: string) => readRaise({ 'style:vertical-pos': position, 'style:vertical-rel': relation }, 0, { height: 40, size: 10 });
  expect(['baseline', 'paragraph', 'line'].map((relation) => raise(relation, 'top'))).toEqual([undefined, undefined, -31]);
});
