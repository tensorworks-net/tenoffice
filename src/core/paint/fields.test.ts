import { expect, test } from 'vitest';
import { type FieldPlace, withFields } from './fields.ts';
import type { GroupItem, Scene, TextItem } from './scene.ts';

const text = (x: number, y: number, text: string, more: Partial<TextItem> = {}): TextItem => ({ type: 'text', x, y, text, width: 5 * text.length, font: { family: 'Arial', size: 10 }, ...more });
const place = (x: number, y: number, width: number, more: Partial<FieldPlace> = {}): FieldPlace => ({ field: { kind: 'text', name: 'Name', bounds: { x, y, width, height: 12 } }, ...more });

test('what is in a place is put into a group with the field, in the coordinates that hold there', () => {
  const line: Scene = [text(0, 10, 'Name: '), text(30, 10, 'Ann'), text(45, 10, ', please')];
  const page: Scene = [{ type: 'group', items: line, transform: [1, 0, 0, 1, 100, 50], tag: { role: 'P' } }];
  const [{ items }] = withFields(page, [place(130, 50, 15)]) as [GroupItem];
  expect(items).toEqual([line[0], { type: 'group', items: [line[1]], field: { kind: 'text', name: 'Name', bounds: { x: 30, y: 0, width: 15, height: 12 } } }, line[2]]);
});

test('a place with nothing in it is still there, and one may be as wide as there is room', () => {
  const page = [text(0, 10, 'Name:'), text(80, 10, 'Date:'), text(40, 40, 'below')], bounds = (scene: Scene) => (scene.at(-1) as GroupItem).field!.bounds;
  expect(bounds(withFields(page, [place(30, 0, 4)]))).toMatchObject({ x: 30, width: 4 });
  expect(bounds(withFields(page, [place(30, 0, 4, { reach: 300 })]))).toMatchObject({ x: 30, width: 48 });
  expect(withFields(page, [])).toBe(page);
});
