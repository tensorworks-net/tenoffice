// Lines that say how long something is (`draw:measure`): a line beside what is measured, one from each end of that to
// it, and the length above it.
import type { Frame, Geometry, TextBody } from '../drawing/model.ts';
import { transformed } from './frames.ts';
import { geometryOf } from './paths.ts';
import { length, type Attributes } from './values.ts';

const MILLIMETER = 72 / 25.4;

export function readMeasure(at: Attributes, look: Attributes): { readonly frame: Frame; readonly geometry: Geometry; readonly body: TextBody; readonly isLine: true } {
  const place = (name: string): number => length(at[`svg:${name}`]) ?? 0, says = (name: string, usual: number): number => length(look[`draw:${name}`]) ?? usual * MILLIMETER;
  const [x1, y1, x2, y2] = [place('x1'), place('y1'), place('x2'), place('y2')], counterclockwise = (Math.atan2(y1 - y2, x2 - x1) * 180) / Math.PI;
  // From the left to the right, or upward, so that the words are never upside down.
  const isTurned = (counterclockwise + 45 + 360) % 360 >= 180, [fromX, fromY, toX, toY] = isTurned ? [x2, y2, x1, y1] : [x1, y1, x2, y2], angle = Math.atan2(toY - fromY, toX - fromX);
  const side = (look['draw:placing'] === 'below') === isTurned ? -1 : 1, across = Math.max(0.1, Math.hypot(x2 - x1, y2 - y1)), line = side * says('line-distance', 8);
  const begins = ['start-guide', 'end-guide'].map((name) => side * (says('guide-distance', 1) - says(name, 0))), end = line + side * says('guide-overhang', 2);
  const [left, right] = (isTurned ? begins.toReversed() : begins) as [number, number], top = Math.min(line, end, left, right), height = Math.max(0.1, Math.max(line, end, left, right) - top);
  const geometry = geometryOf([['M', 0, line], ['L', across, line], ['M', 0, left], ['L', 0, end], ['M', across, right], ['L', across, end]], `0 ${top} ${across} ${height}`, true);
  return {
    frame: transformed({ x: 0, y: top, width: across, height }, [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), fromX, fromY]),
    geometry: { custom: geometry }, body: { anchor: 'bottom', wrap: false, insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: top + height - line }, isLine: true,
  };
}
