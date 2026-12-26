import { expect, test } from 'vitest';
import { applyAll } from '../../../document/op.ts';
import { type Dice, random } from '../../../edit/testing.ts';
import type { Connector, Drawing, Frame, Group, Shape } from '../../model.ts';
import { move } from '../arrange.ts';
import type { DrawingSelection } from '../places.ts';
import { moving } from './moving.ts';

interface Page { readonly shapes: readonly Drawing[] }
const FREE = { straight: false, copies: false, free: true }, OPTIONS = { list: ['shapes'], tolerance: 4 } as const;
const frameOf = (dice: Dice): Frame => ({ x: dice(300), y: dice(300) / 4, width: 10 + dice(80), height: 10 + dice(50), ...(dice(4) === 0 && { rotation: dice(360) }) });
const box = (id: string, frame: Frame): Shape => ({ type: 'shape', id, name: id, geometry: { preset: 'rect' }, frame });
const group = (id: string, frame: Frame, children: readonly Drawing[]): Group => ({ type: 'group', id, name: id, frame, inner: { x: 0, y: 0, width: frame.width * 2, height: frame.height }, children });
const line = (id: string, from: string, to: string, frame: Frame): Drawing => ({ ...box(id, frame), geometry: { preset: 'straightConnector1' }, connector: { start: { shape: from, site: 1 }, end: { shape: to, site: 3 } } satisfies Connector });

function pageOf(dice: Dice): Page {
  const shapes: Drawing[] = Array.from({ length: 6 }, (_, i) => box(`${i}`, frameOf(dice)));
  if (dice(2)) shapes.push(group('6', frameOf(dice), [box('60', frameOf(dice)), box('61', frameOf(dice))]));
  if (dice(2)) shapes.push(line('7', `${dice(3)}`, `${3 + dice(3)}`, frameOf(dice)));
  return { shapes };
}

test('what is seen while drawings are dragged is what the edit leads to, and that is what moving them does', () => {
  let alone = 0;
  for (let seed = 0; seed < 300; seed++) {
    const dice = random(seed), page = pageOf(dice), paths = page.shapes.flatMap((drawing, i) => [['shapes', i], ...(drawing.type === 'group' ? [['shapes', i, 'children', 0]] : [])]);
    const chosen = paths.filter(() => dice(2)), selection: DrawingSelection = { drawings: (chosen.length ? chosen : [paths[0]!]).filter((path) => path.length === 2 || !chosen.some((one) => one.length === 2 && one[1] === path[1])).map((path) => ({ path })) };
    const by = [dice(200) - 100, (dice(200) - 100) / 3] as const, { edit, moved } = moving(page, selection, by, FREE, OPTIONS), wanted = applyAll(page, move(page, selection, by).ops);
    expect(applyAll(page, edit.ops), `seed ${seed}`).toEqual(wanted);
    if (moved) { alone++; expect(moved, `seed ${seed}`).toEqual({ document: wanted, by }); }
  }
  expect(alone).toBeGreaterThan(50);
});

test('what they are, and what beside them they are aligned with, is found out once for a whole drag', () => {
  const page = { shapes: [box('a', { x: 0, y: 0, width: 10, height: 10 }), box('b', { x: 103, y: 50, width: 10, height: 10 })] }, selection = { drawings: [{ path: ['shapes', 0] }] };
  let made: unknown, times = 0;
  const begun = <T>(make: () => T): T => (made ??= (times++, make())) as T;
  const steps = [20, 60, 102].map((x) => moving(page, selection, [x, 0], { ...FREE, free: false }, { ...OPTIONS, snap: {}, begun }));
  expect([times, steps.map(({ moved }) => moved?.by)]).toEqual([1, [[20, 0], [60, 0], [103, 0]]]);
  expect(steps.map(({ lines }) => (lines ?? []).length > 0)).toEqual([false, false, true]);
});
