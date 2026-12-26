// The boxes of drawings that are turned, and how far they reach beyond them. How far their effects do is in paint/reach.ts.
import { transformRect } from '../../paint/bounds.ts';
import { rotation, type Rect } from '../../paint/scene.ts';
import type { Frame } from '../model.ts';
import { isSideways } from './transform.ts';

export interface Reach {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export const DEFAULT_LINE_WIDTH = 0.75;    // of lines that do not say it; half of it is outside of the box, all of it around a picture

export const turnedBox = ({ width, height, rotation: degrees }: Frame): Rect =>
  (degrees ? transformRect(rotation(degrees, width / 2, height / 2), { x: 0, y: 0, width, height }) : { x: 0, y: 0, width, height });

// One that lies on its side is as wide as it was high.
export const lyingBox = ({ width, height, rotation: degrees }: Frame): Rect =>
  (isSideways(degrees) ? { x: (width - height) / 2, y: (height - width) / 2, width: height, height: width } : { x: 0, y: 0, width, height });

// How far it is seen beyond its box as that was before it was turned, for who puts it there: less than nothing where it is
// narrower now. `reach` is what the file says; without that a turned one needs the box around it.
export function reachFrom(frame: Frame, reach: Reach | undefined): Reach | undefined {
  if (!frame.rotation) return reach;
  const { x, y, height } = turnedBox(frame), lying = lyingBox(frame);
  if (!reach) return { top: -y, right: -x, bottom: -y, left: -x };
  const { top, right, bottom, left } = reach, missing = (from: Rect): number => Math.abs(from.height + top + bottom - height);
  if (missing(lying) > missing(frame)) return reach; // from Word 2007
  return { top: top - lying.y, right: right - lying.x, bottom: bottom - lying.y, left: left - lying.x };
}
