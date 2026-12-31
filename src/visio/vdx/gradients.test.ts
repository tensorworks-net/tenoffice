import { expect, it } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Scene } from '../../core/paint/scene.ts';
import { read, write } from '../files.ts';
import { fillOf } from '../layout/fills.ts';
import { paintPage } from '../layout/paint.ts';
import type { VisioDocument } from '../model.ts';
import { cellsOf, drawingOf, PLACED, shapeOf, viewIn } from '../testing.ts';

const stop = (at: number, color: string, clear = 0) => ({ cells: cellsOf({ GradientStopPosition: at, GradientStopColor: color, GradientStopColorTrans: clear }) });
const start = stop(0, '#112233', 0.25), end = stop(1, '#DDDDDD');

it('keeps page-aligned linear shading upright inside a turned and flipped group', async () => {
  const members = [0, Math.PI / 2, -Math.PI / 2].map((Angle, i) => shapeOf(String(2 + i), {
    ...PLACED, Angle, FillGradientEnabled: 1, FillGradientDir: 0, RotateGradientWithShape: 0,
  }, { sections: { FillGradient: { rows: { 0: start, 1: end } } } }));
  const doc = drawingOf([shapeOf('1', { ...PLACED, Angle: Math.PI / 2, FlipX: 1 }, { type: 'group', shapes: members })]);
  const warnings: string[] = [], back = await read(await write(doc, 'vdx', { onWarning: ({ message }) => warnings.push(message) }));
  expect(warnings).toEqual([]);
  // In the first member's coordinates the positive local y axis (down)
  // points right on the page after the reflection and quarter turn.
  expect(members.map(({ id }) => viewIn(back, id).number('FillPattern'))).toEqual([28, 27, 25]);
});

it('a line gradient on its own turns with the outline even when RotateGradientWithShape is off, and keeps opacity in VDX', async () => {
  const outline = { rows: { 1: { type: 'MoveTo', cells: cellsOf({ X: 0, Y: 0 }) }, 2: { type: 'LineTo', cells: cellsOf({ X: 2, Y: 1 }) } } };
  const rows = { 0: stop(0, '#ff0000'), 1: stop(0.5, '#00ff00', 1), 2: stop(1, '#0000ff') };
  const doc = drawingOf([shapeOf('1', { ...PLACED, Angle: Math.PI / 2, LineColorTrans: 1, LineGradientEnabled: 1, RotateGradientWithShape: 0 }, { sections: { LineGradient: { rows }, Geometry1: outline } })]);
  const painted = (drawing: VisioDocument) => {
    const flatten = (items: Scene): Scene => items.flatMap((item) => item.type === 'group' ? flatten(item.items) : [item]);
    const item = flatten(paintPage(drawing, drawing.pages[0]!, { fonts: fixedFonts() })).find((item) => item.type === 'path');
    return item?.stroke?.paint;
  };
  for (const one of [doc, await read(await write(doc))]) {
    const paint = painted(one);
    expect(paint?.type).toBe('linear');
    if (paint?.type === 'linear') {
      expect(paint.from[0]).toBeCloseTo(-0.36);
      expect(paint.to[0]).toBeCloseTo(144.36);
      expect(paint.from[1]).toBeCloseTo(paint.to[1]);
    }
  }
  const warnings: string[] = [], old = await read(await write(doc, 'vdx', { onWarning: ({ message }) => warnings.push(message) }));
  expect(warnings).toEqual(['VDX approximates gradient lines with a single color']);
  expect(painted(old)).toMatchObject({ type: 'solid', color: [128, 0, 128, 0.5] });
});

it('warns once for stops and angles outside the VDX shadings', async () => {
  const doc = drawingOf([0, 1].map((i) => shapeOf(String(i + 1), {
    ...PLACED, FillGradientEnabled: 1, FillGradientAngle: i ? Math.PI / 6 : 0,
  }, { sections: { FillGradient: { rows: { 0: i ? start : stop(0.01, '#010101'), 1: end } } } })));
  const warnings: string[] = [];
  await write(doc, 'vdx', { onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toEqual(['VDX approximates gradient fills with two-color shadings']);
});

it('keeps the gradient focus in the VDX corner and centre shadings', async () => {
  const places = [[1, 39], [2, 38], [3, 40], [6, 37], [7, 36], [8, 34], [9, 33], [10, 35], [11, 32], [12, 31]] as const;
  const doc = drawingOf(places.map(([direction]) => shapeOf(String(direction), { ...PLACED, FillPattern: 1, FillGradientEnabled: 1, RotateGradientWithShape: 1, FillGradientDir: direction }, {
    sections: { FillGradient: { rows: { 0: start, 1: end } } },
  })));
  const warnings: string[] = [];
  const back = await read(await write(doc, 'vdx', { onWarning: ({ message }) => warnings.push(message) }));
  expect(warnings).toEqual(['VDX approximates radial gradients with elliptical shadings']);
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
  const warnings: string[] = [], back = await read(await write(doc, 'vdx', { onWarning: ({ message }) => warnings.push(message) }));
  // The stops are the same, but Visio mixes the colors between them another way.
  expect(warnings).toEqual(['VDX approximates gradient fills with two-color shadings']);
  for (const id of ['1', '2', '3', '4']) {
    const view = viewIn(back, id), fill = fillOf(view), before = fillOf(viewIn(doc, id));
    expect(view.number('FillPattern')).toBe(Number(id) % 2 ? 26 : 29);
    expect(fill?.type === 'gradient' && fill.stops).toEqual(before?.type === 'gradient' && before.stops);
  }
});
