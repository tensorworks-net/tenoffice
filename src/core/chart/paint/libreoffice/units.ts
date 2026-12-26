// What LibreOffice arranges charts by: hundredths of a millimeter, two percent of the page around everything, and lines that are
// whole pixels high. All of it is measured from what it draws (tools/charts/probes.ts).
import type { Rect } from '../../../paint/scene.ts';
import type { CharacterProps } from '../../../text/properties.ts';
import type { Point } from '../../../drawing/geometry/path.ts';
import type { Kit } from '../look.ts';
import { lineHeight, styleOf, type Label } from '../text.ts';
import type { Measures } from '../measures.ts';

export const mm = (hundredths: number): number => (hundredths * 72) / 2540;

export const aroundPlot = ({ width, height }: Pick<Kit, 'width' | 'height'>): { readonly x: number; readonly y: number } => ({ x: width * 0.02, y: height * 0.02 });

export const inset = ({ x, y, width, height }: Rect, left: number, top = left, right = left, bottom = top): Rect =>
  ({ x: x + left, y: y + top, width: Math.max(width - left - right, 1), height: Math.max(height - top - bottom, 1) });

const PIXEL = 0.75;
export const lineOf = (font: CharacterProps, { environment }: Kit): number => Math.round(lineHeight(font, environment) / PIXEL) * PIXEL;
export const letterSize = (font: CharacterProps, { environment }: Kit): number => styleOf(font, environment).size;

const STRAIGHT = 5; // degrees

// Where a label goes that is beside a point, in a direction in degrees from the top: with the corner that is nearest there, or in a
// straight direction with the middle of a side. `inwards` is the same from the other side.
export function besidePoint([x, y]: Point, degrees: number, { width, height }: Pick<Label, 'width' | 'height'>, inwards = false): Point {
  const angle = ((degrees % 360) + 360) % 360, near = (to: number): boolean => Math.abs(angle - to) <= STRAIGHT || angle >= 360 + to - STRAIGHT;
  const across = near(0) || near(180) ? 0.5 : (angle < 180) === inwards ? 1 : 0, down = near(90) || near(270) ? 0.5 : (angle > 90 && angle < 270) === inwards ? 1 : 0;
  return [x - across * width, y - down * height];
}

const PADDING = mm(128);

// Those that the shared parts go by.
export const MEASURES: Measures = {
  titleTop: 0, titlePadding: [PADDING, PADDING, PADDING], titleWidth: 0.8, belowTitle: 0, majorTick: mm(150), minorTick: mm(100), margin: mm(100), slack: 0, labelEdge: 0, labelPadding: 0, besideAxis: 0.6, belowAxis: 0.6,
  legendMargin: 0, legendRight: 0, legendWidth: 0.98, rowGap: 0, keyLead: 0, key: 0.54, keyGap: 0.2, markersInKeys: 'even', betweenEntries: 0, inset: false, besideMark: mm(100),
};
