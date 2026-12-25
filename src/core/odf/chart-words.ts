// The words of charts (§11, §20.8 to §20.67) for what the model says in others.
import type { BarShape, ErrorBars, LabelPosition, MarkerSymbol, PlotType, Trendline } from '../chart/model.ts';
import { words } from './values.ts';

export const CLASSES = words<PlotType>({
  'chart:bar': 'bar', 'chart:line': 'line', 'chart:area': 'area', 'chart:circle': 'pie', 'chart:ring': 'doughnut', 'chart:scatter': 'scatter', 'chart:radar': 'radar', 'chart:filled-radar': 'radar',
  'chart:bubble': 'bubble', 'chart:stock': 'stock', 'chart:surface': 'surface', 'chart:gantt': 'bar', 'loext:ofpie': 'ofPie', 'loext:histogram': 'histogram', 'loext:funnel': 'funnel',
});
export const SYMBOLS = words<MarkerSymbol>({
  square: 'square', diamond: 'diamond', 'arrow-up': 'triangle', circle: 'circle', star: 'star', x: 'x', plus: 'plus', asterisk: 'star', 'horizontal-bar': 'dash', 'vertical-bar': 'dot', 'arrow-down': 'triangle',
  'arrow-right': 'triangle', 'arrow-left': 'triangle', 'bow-tie': 'diamond', hourglass: 'diamond',
});
// How LibreOffice goes through them when it picks them itself
export const AUTOMATIC: readonly MarkerSymbol[] = ['square', 'diamond', 'triangle', 'triangle', 'triangle', 'triangle', 'diamond', 'diamond', 'circle', 'star', 'x', 'plus', 'star', 'dash', 'dot'];
export const SHAPES = words<BarShape>({ cuboid: 'box', cylinder: 'cylinder', cone: 'cone', pyramid: 'pyramid' });
export const POSITIONS = words<LabelPosition>({
  'avoid-overlap': 'bestFit', center: 'center', top: 'top', bottom: 'bottom', left: 'left', right: 'right', inside: 'insideEnd', outside: 'outsideEnd', 'near-origin': 'insideBase',
  'top-left': 'left', 'bottom-left': 'left', 'top-right': 'right', 'bottom-right': 'right',
});
export const TRENDS = words<Trendline['type']>({ linear: 'linear', logarithmic: 'logarithmic', 'moving-average': 'movingAverage', exponential: 'exponential', power: 'power', polynomial: 'polynomial' });
export const ERRORS = words<ErrorBars['amount']>({ 'standard-deviation': 'deviation', variance: 'deviation', percentage: 'percentage', 'error-margin': 'percentage', constant: 'fixed', 'standard-error': 'error', 'cell-range': 'custom' });
