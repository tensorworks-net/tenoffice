// Where Word 2021 has 120 frames, tables and shapes that are placed by their alignment, on an odd and an even page.
import { expect, test } from 'vitest';
import { paragraph } from '../../core/text/text.ts';
import type { AnchorPosition } from '../model.ts';
import { anchoredSize, placeAnchored, placeBeside } from './anchors.ts';
import { bodiesOf, lay, wordDocument } from './testing.ts';

const MARGIN = { x: 100, y: 72, width: 412, height: 648 };
const PAGE = { page: { x: 0, y: 0, width: 612, height: 792 }, margin: MARGIN, column: MARGIN, paragraph: { ...MARGIN, height: 0 }, headers: { headerDistance: 36, footerDistance: 15 } };
type Align = NonNullable<AnchorPosition['align']>;

test('at a side of the page shapes stand at the edge of the paper, frames and tables beside the text as far as they fit there', () => {
  const at = (align: Align, mirrored = false, width = 60) => {
    const positions = { x: { relativeTo: 'page', align } } as const, size = { width, height: 20 }, on = { ...PAGE, mirrored };
    return [placeAnchored(positions, size, on).x, placeBeside(positions, size, on, { left: 10, right: 5 }).x];
  };
  expect([at('left'), at('right'), at('center')]).toEqual([[0, 35], [552, 522], [276, 276]]);
  expect([at('inside'), at('outside')]).toEqual([[0, 35], [552, 522]]);
  expect([at('inside', true), at('outside', true)]).toEqual([[552, 522], [0, 35]]);
  expect([at('left', false, 450), at('right', false, 450)]).toEqual([[0, 0], [162, 162]]);
});

test('of heights the inside is the top and on even pages the bottom, on the page half as far from its edge as the header or the footer', () => {
  const at = (relativeTo: AnchorPosition['relativeTo'], mirrored = false) => (['inside', 'outside'] as const)
    .map((align) => placeAnchored({ y: { relativeTo, align } }, { width: 60, height: 20 }, { ...PAGE, mirrored }).y);
  expect([at('page'), at('page', true)]).toEqual([[18, 764.5], [764.5, 18]]);
  expect([at('margin'), at('margin', true)]).toEqual([[72, 700], [700, 72]]);
  expect([at('topMargin'), at('topMargin', true)]).toEqual([[0, 52], [52, 0]]);
  expect([at('insideMargin'), at('insideMargin', true)]).toEqual([[0, 52], [772, 720]]);
  expect([at('outsideMargin'), at('outsideMargin', true)]).toEqual([[720, 772], [52, 0]]);
});

test('an even page has its inside at the right also in a document whose margins are not mirrored', () => {
  const frame = { width: 20, x: { relativeTo: 'margin', align: 'inside' }, y: { relativeTo: 'margin', offset: 50 }, wrap: 'around' } as const;
  const pages = bodiesOf(lay(wordDocument([paragraph('in', { frame }), paragraph('a'), paragraph('in', { frame, pageBreakBefore: true }), paragraph('b')])));
  expect(pages.map((page) => page.find((line) => line.endsWith('in')))).toEqual(['10,60 in', '90,60 in']);
});

test('the margin that sizes a shape can differ from the one that positions it', () => { // tdf133861
  const bounds = (relativeTo: 'insideMargin' | 'outsideMargin', mirrored: boolean) => {
    const at = { ...PAGE, margin: { x: 100, y: 72, width: 442, height: 624 }, mirrored };
    const anchor = { x: { relativeTo }, y: { relativeTo }, wrap: 'none', width: { relativeTo, percent: 1 }, height: { relativeTo, percent: 0.5 } } as const;
    return placeAnchored(anchor, anchoredSize(anchor, { width: 12, height: 8 }, at), at);
  };
  expect(bounds('insideMargin', false)).toEqual({ x: 0, y: 0, width: 70, height: 36 });
  expect(bounds('outsideMargin', false)).toEqual({ x: 542, y: 696, width: 100, height: 36 });
  expect(bounds('insideMargin', true)).toEqual({ x: 542, y: 696, width: 100, height: 48 });
  expect(bounds('outsideMargin', true)).toEqual({ x: 0, y: 0, width: 70, height: 48 });
});
