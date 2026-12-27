// PowerPoint 2021 refuses an entire presentation for a p:cxnSp with custom geometry.
// Express its route in the connector presets. The ends of a preset are the corners
// of its frame, even when its elbows reach well outside that frame.
import { pointAt, subpaths, type Point } from '../geometry/path.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import { frameInParent } from '../geometry/transform.ts';
import type { Frame, Shape } from '../model.ts';

const allowed = /^(?:line|straightConnector1|(?:bent|curved)Connector[2-5])$/;
const vertical = (a: Point, b: Point): boolean => Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]);

export function powerPointConnector(shape: Shape): Shape {
  const { geometry, frame } = shape;
  if (geometry && 'preset' in geometry && allowed.test(geometry.preset)) return shape;
  const straight = { ...shape, geometry: { preset: 'straightConnector1' } };
  if (!geometry || !frame) return straight;
  if ('preset' in geometry) return geometry.preset === 'lineInv' ? { ...straight, frame: { ...frame, flipV: !frame.flipV } } : straight;
  const [path] = resolveGeometry(geometry, frame.width, frame.height).paths;
  const [route] = subpaths(path?.path ?? []);
  if (!route || route.closed) return straight;
  const { segments } = route, count = segments.length, first = segments[0]!, last = segments.at(-1)!;
  const start = first[0]!, end = last.at(-1)!, [x, y] = start, dx = end[0] - x, dy = end[1] - y;
  const sideways = vertical(start, first[1]!), u = sideways ? 1 : 0, v = sideways ? 0 : 1;
  const curved = segments.some((segment) => segment.length > 2);
  let turns = Math.min(count, 5) - 1;
  if (curved) {
    // Impress can put two bends in one cubic. The final tangent tells them apart.
    const parallel = vertical(last.at(-2)!, end) === sideways;
    // The two cubics of curvedConnector3 meet halfway across the other axis, tangent to it.
    const half = count === 2 && Math.abs(first.at(-1)![v] - (start[v] + end[v]) / 2) < 0.02
      && Math.abs(first.at(-1)![u] - first.at(-2)![u]) < 0.02;
    turns = parallel ? (count === 1 || half ? 2 : 4) : count === 1 ? 1 : 3;
  }
  const lengths = sideways ? [dy, dx] : [dx, dy];
  // The handles are at the joins between curves, or halfway along each internal straight.
  const offsets = Array.from({ length: Math.max(0, turns - 1) }, (_, i) => {
    const axis = i % 2 ? v : u;
    const at = curved ? (i + 1) * count / turns : (i + 1.5) * count / (turns + 1);
    const index = Math.floor(at);
    return pointAt(segments[index]!, at - index)[axis] - start[axis];
  });
  // A return to the same coordinate still needs a small extent to express an offset as a fraction.
  const span = (axis: number): number => Math.max(Math.abs(lengths[axis]!), ...offsets.map((of, i) => i % 2 === axis ? Math.abs(of) / 20000 : 0));
  const width = span(0), height = span(1);
  const adjust = Object.fromEntries(offsets.map((of, i) => {
    const length = (i % 2 ? height : width) * (lengths[i % 2]! < 0 ? -1 : 1);
    return [`adj${i + 1}`, length ? Math.round(100000 * of / length) : 0];
  }));
  const local: Frame = {
    x: x + (dx - width) / 2, y: y + (dy - height) / 2, width, height,
    ...(sideways && { rotation: 270 }), ...((sideways ? dy > 0 : dx < 0) && { flipH: true }), ...((sideways ? dx < 0 : dy < 0) && { flipV: true }),
  };
  const preset = turns ? `${curved ? 'curved' : 'bent'}Connector${turns + 1}` : 'straightConnector1';
  return { ...shape, geometry: { preset, ...(offsets.length && { adjust }) }, frame: frameInParent(local, { frame, inner: { ...frame, x: 0, y: 0 } }) };
}
