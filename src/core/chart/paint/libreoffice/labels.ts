// Where LibreOffice puts the labels of points: above them unless they say otherwise, a millimeter away, however large the marker is.
import type { Point } from '../../../drawing/geometry/path.ts';
import type { LabelPosition } from '../../model.ts';
import { BARS } from '../bars.ts';
import { isStackedPlot } from '../data.ts';
import { placeOf, type Mark } from '../labels.ts';
import type { Kit } from '../look.ts';
import type { Label } from '../text.ts';

const OF_BARS: ReadonlySet<LabelPosition> = new Set(['center', 'insideEnd', 'insideBase', 'outsideEnd']), OF_POINTS: ReadonlySet<LabelPosition> = new Set(['left', 'right', 'bottom', 'center']);

export function placeLabel(mark: Mark, said: LabelPosition | undefined, label: Label, { auto: { measures: { besideMark } } }: Kit): Point {
  const { view: { plot: { plot } }, grows, box, point } = mark, lying = grows === 'left' || grows === 'right';
  if (BARS.has(plot.type)) return placeOf(mark, inBars(said, isStackedPlot(plot), lying), label, besideMark);
  if (plot.type === 'bubble') return placeOf(mark, said && OF_POINTS.has(said) ? said : 'top', label, besideMark);
  if (plot.type === 'area') return placeOf(said === 'center' ? mark : { grows, box: { ...box, y: point.value < 0 ? box.y + box.height : box.y, height: 0 } }, said === 'center' ? said : 'top', label, besideMark);
  return placeOf({ grows, box: { x: box.x + box.width / 2, y: box.y + box.height / 2, width: 0, height: 0 } }, said && OF_POINTS.has(said) ? said : 'top', label, besideMark);
}

// Above bars, also those that hang down, which have them at the line they hang from.
function inBars(said: LabelPosition | undefined, isStacked: boolean, lying: boolean): LabelPosition {
  if (isStacked) return said === 'insideEnd' || said === 'insideBase' ? said : 'center';
  if (said && OF_BARS.has(said)) return said;
  return said === 'bottom' ? (lying ? 'left' : 'bottom') : lying ? 'right' : 'top';
}
