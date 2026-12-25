import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../model.ts';
import { loadPresets } from '../geometry/presets.ts';
import { applyAll, type Edit } from '../../document/op.ts';
import { move } from './arrange.ts';
import { endsOf, nearestSite } from './connect.ts';
import { insert, insertConnector, nameOf, setConnectorEnd, shape, table, textBox } from './insert.ts';

const presets = await loadPresets();
const box = (id: string, x: number): Shape => ({ type: 'shape', id, name: `Box ${id}`, geometry: { preset: 'rect' }, frame: { x, y: 0, width: 100, height: 50 } });
const on = (...shapes: Drawing[]) => ({ shapes });
const after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const ends = (drawing: Drawing) => endsOf(drawing.frame!).map((point) => point.map(Math.round));

test('new drawings go in front, with ids and names of their own, and are selected', () => {
  const document = on(box('1', 0), box('7', 0));
  const edit = insert(document, ['shapes'], [shape('ellipse', { x: 1, y: 2, width: 3, height: 4 }), textBox({ x: 0, y: 0, width: 50, height: 20 }, 'hi')]);
  const { shapes } = after(document, edit);
  expect(shapes.slice(2).map(({ name }) => name)).toEqual(['Oval 8', 'TextBox 9']);
  expect(new Set(shapes.map(({ id }) => id)).size).toBe(4);
  expect(edit.selection.drawings).toEqual([{ path: ['shapes', 2] }, { path: ['shapes', 3] }]);
  expect(edit.ops).toHaveLength(1);
});

test('into a group they go to the same place on the page, and it closes around them', () => {
  const document = on({ type: 'group', id: '9', frame: { x: 100, y: 0, width: 200, height: 100 }, inner: { x: 0, y: 0, width: 100, height: 50 }, children: [box('1', 0)] });
  const [group] = after(document, insert(document, ['shapes', 0, 'children'], [shape('rect', { x: 340, y: 0, width: 20, height: 20 })])).shapes;
  expect(group).toMatchObject({ frame: { x: 100, width: 260, height: 100 }, inner: { x: 0, width: 130, height: 50 }, children: [{}, { frame: { x: 120, y: 0, width: 10, height: 10 } }] });
});

test('presets have names people know', () => {
  expect([nameOf({ preset: 'rect' }), nameOf({ preset: 'flowChartDecision' }), nameOf({ preset: 'star10' }), nameOf({ custom: { paths: [] } })]).toEqual(['Rectangle', 'Flow Chart Decision', 'Star 10', 'Freeform']);
});

test('a table has room for its rows', () => {
  const { frame, table: content } = table(3, 2, { x: 0, y: 0, width: 300 });
  expect(frame!.height).toBeCloseTo(87.6);
  expect(content.columns.map(({ width }) => width)).toEqual([150, 150]);
  expect(content.rows.every(({ cells }) => cells.length === 2)).toBe(true);
});

test('a connector is glued to the sites it is drawn between, and follows', () => {
  const document = on(box('1', 0), box('2', 200));
  const edit = insertConnector(document, ['shapes'], { shape: '1', site: 3 }, { shape: '2', site: 1 }, { arrow: 'end' }, { presets });
  expect(edit.ops).toHaveLength(1);
  const made = after(document, edit);
  expect(made.shapes[2]).toMatchObject({ connector: { start: { shape: '1', site: 3 }, end: { shape: '2', site: 1 } }, line: { tail: { type: 'triangle' } } });
  expect(ends(made.shapes[2]!)).toEqual([[100, 25], [200, 25]]);
  expect(ends(after(made, move(made, { drawings: [{ path: ['shapes', 1] }] }, [50, 60], { presets })).shapes[2]!)).toEqual([[100, 25], [250, 85]]);
});

test('its end can be dragged off, and to the nearest site of another', () => {
  const document = on(box('1', 0), box('2', 200));
  const made = after(document, insertConnector(document, ['shapes'], { shape: '1', site: 3 }, { shape: '2', site: 1 }, {}, { presets }));
  const connector = { drawings: [{ path: ['shapes', 2] }] };
  const free = after(made, setConnectorEnd(made, connector, 'end', [150, 90], { presets })).shapes[2] as Shape;
  expect(ends(free)).toEqual([[100, 25], [150, 90]]);
  expect(free.connector).toEqual({ start: { shape: '1', site: 3 } });
  const site = nearestSite(made, ['shapes'], [252, 48], 5, { presets })!;
  expect(site).toMatchObject({ shape: '2', site: 2 });
  expect(ends(after(made, setConnectorEnd(made, connector, 'end', site, { presets })).shapes[2]!)).toEqual([[100, 25], [250, 50]]);
  expect(nearestSite(made, ['shapes'], [150, 300], 5, { presets })).toBeUndefined();
});
