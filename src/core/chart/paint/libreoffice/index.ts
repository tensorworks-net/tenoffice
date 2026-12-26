// The layout of charts of OpenDocument, which is LibreOffice's. Loaded only for documents that have one.
import type { LabelPosition } from '../../model.ts';
import { isPercent, type SeriesView } from '../data.ts';
import type { Rules } from '../rules.ts';
import { arrange, cartesianPlotArea, circleFor, plainPlotArea, titlePlaces } from './arrange.ts';
import { labelsOf } from './names.ts';
import { drawRound } from './round.ts';
import { scaleOf } from './scale.ts';
import { MEASURES } from './units.ts';

// Labels are above their points, also those of bars that hang down: these have them at the line they hang from.
const usualPosition = ({ plot: { plot } }: SeriesView): LabelPosition => {
  if (plot.type !== 'bar') return 'top';
  return plot.grouping === 'stacked' || isPercent(plot) ? 'center' : plot.horizontal ? 'right' : 'top';
};

export const LIBREOFFICE: Rules = {
  measures: MEASURES, ownLines: true, arrange, cartesianPlotArea, plainPlotArea, titlePlaces, scaleOf, labelsOf, usualPosition, circleFor, drawRound,
};
