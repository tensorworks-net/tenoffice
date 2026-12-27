import { expect, test } from 'vitest';
import { addBar, addItem, mended, moveBar, moveItem, removeBar, removeItem, setBar, type Toolbars } from './toolbars.ts';

const BARS: Toolbars = [{ id: 'text', label: 'Text', items: ['bold', 'italic', 'color'] }, { id: 'insert', label: 'Insert', items: ['picture', 'table'] }, { id: 'in-table', label: 'Table', when: 'table', items: ['merge'] }];
const itemsOf = (bars: Toolbars): Record<string, readonly string[]> => Object.fromEntries(bars.map(({ id, items }) => [id, items]));

test('buttons go from place to place', () => {
  expect(itemsOf(moveItem(BARS, { bar: 'text', at: 0 }, { bar: 'text', at: 3 }))['text']).toEqual(['italic', 'color', 'bold']);
  expect(itemsOf(moveItem(BARS, { bar: 'text', at: 2 }, { bar: 'text', at: 0 }))['text']).toEqual(['color', 'bold', 'italic']);
  expect(itemsOf(moveItem(BARS, { bar: 'text', at: 1 }, { bar: 'insert', at: 1 }))).toMatchObject({ text: ['bold', 'color'], insert: ['picture', 'italic', 'table'] });
  const both = addItem(BARS, 'insert', 'bold');
  expect(moveItem(both, { bar: 'text', at: 0 }, { bar: 'insert', at: 0 })).toBe(both); // it is there already
  expect(itemsOf(removeItem(BARS, 'insert', 0))['insert']).toEqual(['table']);
  expect(itemsOf(addItem(BARS, 'text', 'bold'))['text']).toHaveLength(3);
});

test('toolbars are added before those that come and go, moved, hidden and removed', () => {
  const { bars, id } = addBar(BARS, 'Mine');
  expect(bars.map((bar) => bar.id)).toEqual(['text', 'insert', id, 'in-table']);
  expect(addBar(bars, 'Another').id).not.toBe(id);
  expect(moveBar(bars, id, 0)[0]).toMatchObject({ label: 'Mine', own: true });
  expect(setBar(bars, 'text', { hidden: true })[0]).toMatchObject({ hidden: true, items: BARS[0]!.items });
  expect(removeBar(bars, id)).toEqual(BARS);
});

test('what was kept goes with an application that has changed since', () => {
  const has = (id: string): boolean => id !== 'gone';
  const kept = JSON.parse(JSON.stringify([{ id: 'insert', label: 'Insert', items: ['gone', 'table'] }, { id: 'in-table', label: 'Table', items: [] }, { id: 'own-1', label: 'Mine', items: ['bold'], own: true }])) as unknown;
  expect(mended(kept, BARS, has)).toEqual([
    { id: 'insert', label: 'Insert', items: ['table'] }, { id: 'in-table', label: 'Table', items: [], when: 'table' }, { id: 'own-1', label: 'Mine', items: ['bold'], own: true }, BARS[0],
  ]);
  for (const nonsense of [undefined, null, 'bars', {}]) expect(mended(nonsense, BARS, has)).toBe(BARS);
  expect(mended([null, 3, { id: 7 }], BARS, has)).toEqual(BARS);
});
