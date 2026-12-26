// The words of charts (§11, §20.8 to §20.67) for what the model says in others.
import type { BarShape, BuiltInUnit, ErrorBars, LabelPosition, MarkerShape, MarkerSymbol, PlotType, TimeUnit, Trendline } from '../chart/model.ts';
import { words } from './values.ts';

export const CLASSES = words<PlotType>({
  'chart:bar': 'bar', 'chart:line': 'line', 'chart:area': 'area', 'chart:circle': 'pie', 'chart:ring': 'doughnut', 'chart:scatter': 'scatter', 'chart:radar': 'radar', 'chart:filled-radar': 'radar',
  'chart:bubble': 'bubble', 'chart:stock': 'stock', 'chart:surface': 'surface', 'chart:gantt': 'bar', 'loext:ofpie': 'ofPie', 'loext:histogram': 'histogram', 'loext:funnel': 'funnel',
});
export const PIES: ReadonlySet<PlotType> = new Set<PlotType>(['pie', 'doughnut', 'ofPie']);
export const SYMBOLS = words<MarkerSymbol>({ square: 'square', diamond: 'diamond', 'arrow-up': 'triangle', circle: 'circle', star: 'star', x: 'x', plus: 'plus', 'horizontal-bar': 'dash', 'vertical-bar': 'dot' });
// Those that Office does not have, and what comes nearest to them there
export const MORE_SYMBOLS = words<MarkerShape>({
  'arrow-down': 'arrowDown', 'arrow-right': 'arrowRight', 'arrow-left': 'arrowLeft', 'bow-tie': 'bowTie', hourglass: 'hourglass', asterisk: 'asterisk', 'vertical-bar': 'verticalBar',
});
export const NEAREST: Readonly<Record<MarkerShape, MarkerSymbol>> = { arrowDown: 'triangle', arrowRight: 'triangle', arrowLeft: 'triangle', bowTie: 'diamond', hourglass: 'diamond', asterisk: 'star', verticalBar: 'dot' };
// How LibreOffice goes through them when it picks them itself
export const AUTOMATIC = ['square', 'diamond', 'arrow-down', 'arrow-up', 'arrow-right', 'arrow-left', 'bow-tie', 'hourglass', 'circle', 'star', 'x', 'plus', 'asterisk', 'horizontal-bar', 'vertical-bar'] as const;
export const SHAPES = words<BarShape>({ cuboid: 'box', cylinder: 'cylinder', cone: 'cone', pyramid: 'pyramid' });
export const POSITIONS = words<LabelPosition>({
  'avoid-overlap': 'bestFit', center: 'center', top: 'top', bottom: 'bottom', left: 'left', right: 'right', inside: 'insideEnd', outside: 'outsideEnd', 'near-origin': 'insideBase',
  'top-left': 'left', 'bottom-left': 'left', 'top-right': 'right', 'bottom-right': 'right',
});
export const TRENDS = words<Trendline['type']>({ linear: 'linear', logarithmic: 'logarithmic', 'moving-average': 'movingAverage', exponential: 'exponential', power: 'power', polynomial: 'polynomial' });
export const ERRORS = words<ErrorBars['amount']>({ 'standard-deviation': 'deviation', variance: 'deviation', percentage: 'percentage', 'error-margin': 'percentage', constant: 'fixed', 'standard-error': 'error', 'cell-range': 'custom' });

export const MOST_ROWS = 100_000, MOST_CELLS = 2 ** 21; // of a chart's own table, read and written
export const TIME_UNITS = words<TimeUnit>({ days: 'days', months: 'months', years: 'years' });
// These it has from ChartML.
export const UNITS = words<BuiltInUnit>({
  hundreds: 'hundreds', thousands: 'thousands', tenThousands: 'tenThousands', hundredThousands: 'hundredThousands', millions: 'millions', tenMillions: 'tenMillions',
  hundredMillions: 'hundredMillions', billions: 'billions', trillions: 'trillions',
});
