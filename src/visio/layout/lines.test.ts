import { expect, test } from 'vitest';
import { solid, type PathData, type Stroke } from '../../core/paint/scene.ts';
import { lineWithEnds } from './lines.ts';

const stroke: Stroke = { paint: solid([0, 0, 0, 1]), width: 1 };
const both = { begin: 4, beginSize: 2, end: 4, endSize: 2 }; // each covers 5.1 points of the line

test('two ends on a single curve cut by distance even when the parameter changes speed', () => {
  const [line, first, last] = lineWithEnds([['M', 0, 0], ['Q', 0, 0, 100, 0]], stroke, both);
  expect(first).toMatchObject({ fill: stroke.paint });
  expect(last).toMatchObject({ fill: stroke.paint });
  expect(line?.type === 'path' && line.path).toEqual([
    ['M', expect.closeTo(5.1, 2), 0], ['Q', expect.closeTo(Math.sqrt(5.1 * 94.9), 2), 0, expect.closeTo(94.9, 2), 0],
  ]);
});

test('the exposed line can start and finish on different segments or be covered altogether', () => {
  const path: PathData = [['M', 0, 0], ['L', 0, 0], ['L', 4, 0], ['L', 10, 0], ['L', 16, 0], ['L', 20, 0]];
  const [line] = lineWithEnds(path, stroke, both);
  expect(line?.type === 'path' && line.path).toEqual([['M', expect.closeTo(5.1), 0], ['L', 10, 0], ['L', expect.closeTo(14.9), 0]]);
  expect(lineWithEnds(path.slice(0, 4), stroke, both)).toHaveLength(2);
  expect(lineWithEnds(path.slice(0, 2), stroke, both)).toEqual([]);
});

test('only open parts get arrows, and an undashed head does not remove dashes from the line', () => {
  const path: PathData = [['M', 0, 0], ['L', 30, 1], ['Z'], ['M', 0, 0], ['C', 10, 5, 10, 30, 20, 40]];
  const parts = lineWithEnds(path, { ...stroke, dash: [2, 1] }, { ...both, begin: 0, end: 3 });
  expect(parts).toHaveLength(2);
  expect(parts[0]).toMatchObject({ stroke: { dash: [2, 1] } });
  expect(parts[1]).toMatchObject({ stroke: { cap: 'round' } });
  expect(parts[1]?.type === 'path' && parts[1].stroke?.dash).toBeUndefined();
});
