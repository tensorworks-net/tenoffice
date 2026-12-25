import { expect, test } from 'vitest';
import type { Chart } from '../../core/chart/model.ts';
import { paintChart } from '../../core/chart/paint/paint.ts';
import type { ChartFrame, Drawing } from '../../core/drawing/model.ts';
import type { Item, Scene } from '../../core/paint/scene.ts';
import { paintDrawings } from './drawings.ts';
import { environment, workbookOf } from './testing.ts';

const chart: Chart = { plots: [{ id: '1', type: 'pie' }], axes: [], series: [{ plot: '1', index: 0, values: { values: [1, 2] } }] };
const drawing: Drawing = { id: '1', type: 'chart', chart, frame: { x: 0, y: 0, width: 200, height: 100 } } satisfies ChartFrame;
const anchor = { x: 0, y: 0, width: 10, height: 10 }, workbook = workbookOf({ drawings: [{ anchor, drawing }] });

test('a chart that was only moved is not painted again', () => {
  const at = (x: number): Scene => paintDrawings(workbook, 0, [{ item: { anchor, drawing }, frame: { x, y: 0, width: 200, height: 100 } }], undefined, { ...environment, charts: paintChart });
  const within = (scene: Scene): readonly Item[] => { const [outer] = scene, inner = outer?.type === 'group' ? outer.items[0] : undefined; return inner?.type === 'group' ? inner.items : []; };
  expect(within(at(0)).length).toBeGreaterThan(0);
  expect(within(at(50))).toBe(within(at(0)));
});
