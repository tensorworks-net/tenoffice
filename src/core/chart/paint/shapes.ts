// The shapes that were drawn on a chart.
import { isSideways } from '../../drawing/geometry/transform.ts';
import type { Frame } from '../../drawing/model.ts';
import { paintDrawing, withOwnText } from '../../drawing/paint/drawing.ts';
import type { Item } from '../../paint/scene.ts';
import type { ChartShape } from '../model.ts';
import { tagged, type Kit } from './look.ts';

export function drawShapes(kit: Kit): Item[] {
  const { chart: { shapes = [] } } = kit, environment = shapes.length ? withOwnText(kit.environment) : kit.environment;
  return shapes.flatMap((shape, i) => tagged(paintDrawing(shape.drawing, environment, frameOf(shape, kit)), { element: 'shape', shape: i }));
}

export function frameOf({ from, to, size, drawing }: ChartShape, { width, height }: Pick<Kit, 'width' | 'height'>): Frame {
  const { rotation, flipH, flipV } = drawing.frame ?? {}, turn = { ...(rotation && { rotation }), ...(flipH && { flipH }), ...(flipV && { flipV }) };
  const x = from[0] * width, y = from[1] * height, wide = size?.[0] ?? Math.max(0, (to ?? from)[0] * width - x), high = size?.[1] ?? Math.max(0, (to ?? from)[1] * height - y);
  if (size || !isSideways(rotation)) return { x, y, width: wide, height: high, ...turn };
  return { x: x + (wide - high) / 2, y: y + (high - wide) / 2, width: high, height: wide, ...turn };
}
