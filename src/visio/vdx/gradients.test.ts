import { expect, it } from 'vitest';
import { read, write } from '../files.ts';
import { fillOf } from '../layout/fills.ts';
import { cellsOf, drawingOf, PLACED, shapeOf, viewIn } from '../testing.ts';

const stop = (at: number, color: string, clear = 0) => ({ cells: cellsOf({ GradientStopPosition: at, GradientStopColor: color, GradientStopColorTrans: clear }) });
const start = stop(0, '#112233', 0.25), end = stop(1, '#DDDDDD');

it('keeps the gradient focus in the VDX corner and centre shadings', async () => {
  const places = [[1, 39], [2, 38], [3, 40], [6, 37], [7, 36], [8, 34], [9, 33], [10, 35], [11, 32], [12, 31]] as const;
  const doc = drawingOf(places.map(([direction]) => shapeOf(String(direction), { ...PLACED, FillPattern: 1, FillGradientEnabled: 1, RotateGradientWithShape: 1, FillGradientDir: direction }, {
    sections: { FillGradient: { rows: { 0: start, 1: end } } },
  })));
  const back = await read(await write(doc, 'vdx'));
  for (const [direction, pattern] of places) {
    const id = String(direction), view = viewIn(back, id);
    expect(view.number('FillPattern')).toBe(pattern);
    expect(fillOf(view)).toEqual(fillOf(viewIn(doc, id)));
  }
});

it('uses both colors for a mirrored gradient, including a different opacity in the middle', async () => {
  const doc = drawingOf([0, 1, 2, 3].map((turn) => shapeOf(String(turn + 1), { ...PLACED, FillPattern: 1, FillGradientEnabled: 1, FillGradientAngle: turn * Math.PI / 2 }, {
    sections: { FillGradient: { rows: { 0: start, 1: stop(0.5, '#884422', 0.5), 2: stop(1, '#112233', 0.25) } } },
  })));
  const back = await read(await write(doc, 'vdx'));
  for (const id of ['1', '2', '3', '4']) {
    const view = viewIn(back, id), fill = fillOf(view), before = fillOf(viewIn(doc, id));
    expect(view.number('FillPattern')).toBe(Number(id) % 2 ? 26 : 29);
    expect(fill?.type === 'gradient' && fill.stops).toEqual(before?.type === 'gradient' && before.stops);
  }
});
