import { expect, it } from 'vitest';
import { placeOf } from '../formula/parse.ts';
import { drawingOf, shapeOf, viewIn } from '../testing.ts';
import { containersOf, itemsOf, membersOf, relationsIn } from './relations.ts';

it('resolves named rows in their own section with numeric keys and the first explicit name taking priority', () => {
  const row = (name: string, value: number) => ({ name, cells: { X: { value } } });
  const ports = (x: number) => ({ rows: { 0: row('Main', x), 1: row('Main', 9), 2: row('0', 8), 3: row('Row_2', 7) } });
  const view = viewIn(drawingOf([shapeOf('1', {}, { sections: { Connection: ports(1), Controls: ports(2) } })]), '1');
  const at = (key: string, section = 'Connection') => view.number(placeOf('X', section, key));
  expect([at('Main'), at('0'), at('Row_2'), at('Row_3'), at('Main', 'Controls')]).toEqual([1, 1, 7, 8, 2]);
});

it('resolves named memberships separately on every page using the same cell', () => {
  const formula = 'SUM(DEPENDSON(4,Box!SheetRef()))', member = shapeOf('2', { Relationships: [0, formula] });
  const inside = (id: string) => containersOf(viewIn(drawingOf([shapeOf(id, {}, { name: 'Box' }), member]), '2')).map((view) => view.id);
  expect(relationsIn(member.cells['Relationships']).get(4)).toEqual([]);
  expect(inside('1')).toEqual(['1']);
  expect(inside('3')).toEqual(['3']);
});

it('keeps list order, then member order, then remaining shapes without duplicates', () => {
  const container = shapeOf('1', { Relationships: [0, 'SUM(DEPENDSON(2,Sheet.4!SheetRef(),Sheet.3!SheetRef()),DEPENDSON(1,Sheet.3!SheetRef(),Sheet.5!SheetRef()))'] });
  const member = (id: string, list = false) => shapeOf(id, { Relationships: [0, 'SUM(DEPENDSON(4,Sheet.1!SheetRef(),Sheet.1!SheetRef())' + (list ? ',DEPENDSON(5,Sheet.1!SheetRef())' : '') + ')'] });
  const other = shapeOf('6', { Relationships: [0, 'SUM(DEPENDSON(4,Pages[Other]!Sheet.1!SheetRef(),Sheet.1!Name()))'] });
  const view = viewIn(drawingOf([container, member('2'), member('3', true), member('4', true), member('5'), other]), '1');
  expect(itemsOf(view).map((one) => one.id)).toEqual(['4', '3']);
  expect(membersOf(view).map((one) => one.id)).toEqual(['4', '3', '5', '2']);
});
