// The layout of charts of OpenDocument, which is LibreOffice's. Loaded only for documents that have one.
import type { Rules } from '../rules.ts';
import { arrange, cartesianPlotArea, circleFor, plainPlotArea, titlePlaces } from './arrange.ts';
import { placeLabel } from './labels.ts';
import { labelsOf } from './names.ts';
import { inPixels, wholePixels } from './pixels.ts';
import { drawRound } from './round.ts';
import { scaleOf } from './scale.ts';
import { aroundPlot, MEASURES } from './units.ts';

export const LIBREOFFICE: Rules = {
  measures: MEASURES, text: { fonts: inPixels, share: (size) => (size > 0 ? wholePixels(size) / size : 1) }, arrange, cartesianPlotArea, plainPlotArea, titlePlaces, scaleOf, labelsOf, placeLabel, circleFor, drawRound, aroundCube: aroundPlot, slant: (angle) => angle,
};
