import { expect, test } from 'vitest';
import { embedded, paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { Anchor, InlineDrawing, Table } from '../model.ts';
import { drawingsOn } from './hits.ts';
import { lay, wordDocument } from './testing.ts';

const own = (anchor: Partial<Anchor>): InlineDrawing => ({
  type: 'drawing', drawing: { type: 'shape', id: '1', name: '', frame: { x: 0, y: 0, width: 20, height: 10 } } as never,
  anchor: { x: { relativeTo: 'page', offset: 70 }, y: { relativeTo: 'page', offset: 5 }, wrap: 'none', inCell: false, ...anchor },
});
const table = (...cells: Block[][]): Table => ({
  type: 'table', block: true, props: { layout: 'fixed' }, columns: cells.map(() => 40),
  rows: [{ props: {}, cells: cells.map((blocks) => ({ props: {}, content: richText(blocks) })) }],
}) as never;
// Where the drawings of a document are on the first page.
const places = (block: Block, mode: string): string[] => {
  const layout = lay(wordDocument([paragraph('a'), block, paragraph('')], { settings: { compatibility: { compatibilityMode: mode } } }));
  return [...drawingsOn(layout, 0)].map(({ matrix }) => matrix.slice(4).map((value) => Math.round(value)).join());
};

test('a drawing in a cell can be placed on the page, in documents of before Word 2013', () => {
  const second = (anchor: Partial<Anchor>): Table => table([paragraph('x')], [paragraph([embedded(own(anchor)), run('y')])]);
  expect(places(second({}), '14')).toEqual(['70,5']);
  expect(places(second({ inCell: true }), '15')).toEqual(places(second({}), '15'));
  expect(places(second({ inCell: true }), '14')).not.toEqual(['70,5']);
});

test('a drawing at the bottom of a cell waits for the height of its row', () => {
  const at = (y: Anchor['y'], valign = 'top'): string[] => {
    const floating = embedded(own({ x: { relativeTo: 'column', offset: 0 }, y, inCell: true })), three = [paragraph('x'), paragraph('x'), paragraph('x')];
    const made = table(three, [paragraph([floating, run('y')])]), [high, low] = made.rows[0]!.cells;
    return places({ ...made, rows: [{ props: {}, cells: [high, { ...low, props: { verticalAlign: valign } }] }] } as never, '15');
  };
  const y = (one: string[]): string => one[0]!.split(',')[1]!;
  expect(y(at({ relativeTo: 'page', align: 'bottom' }))).toBe('40'); // of a row from 20 to 50, itself 10 high
  expect(y(at({ relativeTo: 'margin', align: 'center' }, 'bottom'))).toBe('30');
  expect(y(at({ relativeTo: 'page', percent: 0.5 }))).toBe('35');
  expect(y(at({ relativeTo: 'page', offset: 2 }))).toBe('22');
});

test('also one in a table within a cell, and only in the direction that goes by the page', () => {
  const inner = table([paragraph([embedded(own({ y: { relativeTo: 'paragraph', offset: 3 } })), run('y')])]);
  expect(places(table([paragraph('x')], [paragraph('b'), inner, paragraph('')]), '12')).toEqual(['70,33']);
});
