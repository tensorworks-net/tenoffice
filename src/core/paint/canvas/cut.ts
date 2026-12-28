// What is cut to a path, with soft edges. Chromium leaves steps there on a canvas that is in no page, and all layers are such: so what
// is cut is drawn by itself first, and then all of it goes that a filled path does not cover.
import type { Matrix, PathData, Rect } from '../scene.ts';
import { composite, createLayer } from './layer.ts';
import { type Context, matrixOf, type Painter, trace } from './painter.ts';

export function drawCut(painter: Painter, path: PathData, rule: CanvasFillRule | undefined, area: Rect, draw: (painter: Painter) => void): void {
  const { context } = painter, isSoft = cutsSoftly(context) || (isBox(path) && isUpright(matrixOf(context)));
  if (isSoft) {
    trace(context, path);
    context.clip(rule);
    return draw(painter);
  }
  const layer = createLayer(painter, area);
  if (!layer) return;
  draw({ ...painter, context: layer.context });
  layer.context.globalAlpha = 1;
  layer.context.globalCompositeOperation = 'destination-in';
  layer.context.fillStyle = '#000';
  trace(layer.context, path);
  layer.context.fill(rule);
  composite(context, layer);
}

export const isBox = (path: PathData): boolean => path.length === 5 && path[4]![0] === 'Z' && path.slice(0, 4).every((step, i) => {
  const [kind, x, y] = step, [, a, b] = path[(i + 1) % 4]!;
  return kind === (i ? 'L' : 'M') && (i % 2 ? x === a : y === b);
});
const isUpright = ([a, b, c, d]: Matrix): boolean => (b === 0 && c === 0) || (a === 0 && d === 0);

let known: boolean | undefined;
function cutsSoftly({ canvas }: Context): boolean {
  if (typeof OffscreenCanvas === 'undefined' || !(canvas instanceof OffscreenCanvas)) return true;
  if (known !== undefined) return known;
  const context = new OffscreenCanvas(2, 1).getContext('2d', { willReadFrequently: true });
  if (!context) return true;
  for (const [i, [x, y]] of ([[0, 0], [1.5, 0], [1.5, 1], [0, 1]] as const).entries()) context[i ? 'lineTo' : 'moveTo'](x, y);
  context.clip();
  context.fillRect(0, 0, 2, 1);
  const half = context.getImageData(1, 0, 1, 1).data[3]!;
  return (known = half > 0 && half < 255);
}
