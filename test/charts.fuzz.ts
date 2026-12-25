// Paints charts made at random, with numbers no sensible chart has: they have to give a scene in which everything has a
// place, soon and without an error, since files hold whatever someone once wrote into them.
//
//   ./dev long node test/charts.fuzz.ts [how many] [first seed]
import type { Axis, Chart, ChartData, DataLabels, DataValue, ErrorBars, Plot, PlotType, Series, Trendline } from '../src/core/chart/model.ts';
import { painted } from '../src/core/chart/testing.ts';
import { dice, pick, type Dice } from './dice.ts';

const [count = 5000, first = 1] = process.argv.slice(2).map(Number);
const SLOW = 1500; // milliseconds
const SIZES = [[400, 300], [60, 40], [5, 5], [900, 200]] as const;

const USUAL: readonly DataValue[] = [0, 1, 2, 3, 5, 8, 100, 12.5, -1, -7, null];
const ODD: readonly DataValue[] = [...USUAL, 1e300, -1e300, 1.7e308, -1.7e308, 1e-300, 5e-324, 45000, 1.7e12, 'text', NaN, Infinity];
const NAMES: readonly DataValue[] = ['North', 'South', 'a name that is rather long for a category', ''];
const SETTINGS = [0, 1, -1, 0.5, 2, 10, 45, 90, 100, 150, 360, 500, -5, 1000, 1e-9, 1e300];
const TYPES: readonly PlotType[] = [
  'bar', 'line', 'area', 'pie', 'doughnut', 'ofPie', 'scatter', 'bubble', 'radar', 'stock', 'surface',
  'waterfall', 'treemap', 'sunburst', 'histogram', 'paretoLine', 'boxWhisker', 'funnel', 'map',
];

function randomChart(roll: Dice): Chart {
  const values = roll(2) ? USUAL : ODD, points = pick(roll, [0, 1, 2, 3, 5, 12, 40]);
  // Each property is there once in so many times.
  const some = <K extends string, const T>(name: K, often: number, choices: readonly T[]): { readonly [name in K]?: T } =>
    (roll(often) ? {} : { [name]: pick(roll, choices) } as { [name in K]: T });
  const numbers = <K extends string>(often: number, ...names: K[]): { readonly [name in K]?: number } =>
    Object.assign({}, ...names.map((name) => some(name, often, SETTINGS))) as { [name in K]?: number };
  const data = (length: number, from: readonly DataValue[]): ChartData =>
    ({ values: Array.from({ length }, () => pick(roll, from)), ...some('format', 5, ['0.00', 'yyyy-mm-dd', '0%', '#,##0', 'General']) });

  const labels = (): DataLabels => ({
    ...some('showValue', 2, [true]), ...some('showCategory', 3, [true]), ...some('showPercent', 3, [true]), ...some('showSeries', 4, [true]),
    ...some('position', 2, ['bestFit', 'center', 'insideBase', 'insideEnd', 'left', 'outsideEnd', 'right', 'top', 'bottom']),
  });
  const trendline = (): Trendline => ({
    type: pick(roll, ['linear', 'exponential', 'logarithmic', 'polynomial', 'power', 'movingAverage']),
    ...some('order', 2, [2, 3, 6]), ...some('period', 2, [2, 5, 0]), ...numbers(4, 'forward', 'backward', 'intercept'),
    ...some('showEquation', 2, [true]), ...some('showRSquared', 2, [true]),
  });
  const errorBars = (): ErrorBars => ({
    type: pick(roll, ['both', 'plus', 'minus']), amount: pick(roll, ['fixed', 'percentage', 'deviation', 'error', 'custom']),
    ...some('direction', 2, ['x', 'y']), ...numbers(2, 'value'), plus: data(points, values), minus: data(1, values),
  });
  const axis = (id: string, crosses: string, type: Axis['type'], position: Axis['position']): Axis => ({
    id, crosses, type, position: position!, ...numbers(7, 'min', 'max', 'majorUnit', 'minorUnit', 'crossesAt', 'labelOffset', 'labelEvery', 'tickEvery'),
    ...some('logBase', 7, [10, 2, 1, 0, 1000, 1e12]), ...some('reversed', 5, [true]), ...some('hidden', 9, [true]), ...some('singleLevel', 5, [true]),
    ...some('majorGridlines', 2, [{}]), ...some('minorGridlines', 5, [{}]), ...some('minorTicks', 5, ['cross']), ...some('title', 3, [{}]),
    ...some('labels', 5, ['nextTo', 'low', 'high', 'none']), ...some('rotation', 9, SETTINGS), ...some('betweenCategories', 2, [true, false]),
    ...some('displayUnits', 9, [{ unit: 'thousands', label: {} }, { unit: 7 }]),
    ...some('baseTimeUnit', 9, ['days', 'months', 'years']), ...some('majorTimeUnit', 9, ['days', 'months', 'years']),
  });
  const plot: Plot = {
    id: '1', type: pick(roll, TYPES), axes: ['c', 'v', 's'],
    ...some('threeD', 3, [true]), ...some('grouping', 2, ['standard', 'clustered', 'stacked', 'percentStacked']), ...some('varyColors', 2, [true]),
    ...some('horizontal', 3, [true]), ...some('shape', 4, ['cylinder', 'cone', 'coneToMax', 'pyramid', 'pyramidToMax']), ...some('markers', 2, [true]),
    ...numbers(5, 'gapWidth', 'overlap', 'gapDepth', 'firstAngle', 'holeSize', 'secondSize', 'splitAt', 'bubbleScale'),
    ...some('second', 2, ['bar']), ...some('splitBy', 2, ['auto', 'position', 'value', 'percent', 'custom']), ...some('splitPoints', 2, [[0, 2, 99]]),
    ...some('radarStyle', 2, ['marker', 'filled']), ...some('wireframe', 3, [true]), ...some('negativeBubbles', 2, [true]),
    ...some('dropLines', 4, [{}]), ...some('highLowLines', 4, [{}]), ...some('upDownBars', 4, [{}]), ...some('seriesLines', 4, [{}]), ...some('labels', 3, [labels()]),
  };
  const series = Array.from({ length: pick(roll, [0, 1, 1, 2, 3, 6]) }, (_, index): Series => ({
    plot: '1', index, name: data(1, NAMES), values: data(points, values), ...numbers(5, 'explosion'),
    ...some('categories', 2, [{ ...data(pick(roll, [points, points + 3, 0]), roll(2) ? NAMES : values), ...some('levels', 3, [[data(points, NAMES).values]]) }]),
    ...some('sizes', 2, [data(points, values)]), ...some('labels', 3, [labels()]), ...some('smooth', 3, [true]),
    ...some('trendlines', 3, [[trendline()]]), ...some('errorBars', 3, [[errorBars()]]), ...some('subtotals', 4, [[0, 3]]),
    ...some('bins', 3, [{ size: pick(roll, SETTINGS) }, { count: pick(roll, SETTINGS) }, { underflow: 'auto', overflow: 'auto' }]),
  }));
  return {
    plots: [plot], series, axes: [axis('c', 'v', pick(roll, ['category', 'date', 'value']), 'bottom'), axis('v', 'c', 'value', 'left'), axis('s', 'c', 'series', 'bottom')],
    ...some('legend', 2, [{}, { position: 'left' }, { position: 'top' }, { position: 'topRight', overlay: true }]), ...some('title', 2, [{}]), ...some('dataTable', 4, [{ keys: true }]),
    ...some('view3D', 2, [{ ...numbers(2, 'rotationX', 'rotationY', 'perspective', 'height', 'depth'), ...some('rightAngles', 2, [true]) }]),
    ...some('blanks', 2, ['gap', 'zero', 'span']), ...some('style', 2, [1 + roll(48)]),
  };
}

// Where in a scene something has no place.
function lost(value: unknown, path = ''): string | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? undefined : `${path} is ${value}`;
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [name, part] of Object.entries(value)) {
    const found = name === 'source' || name === 'font' ? undefined : lost(part, `${path}.${name}`);
    if (found) return found;
  }
  return undefined;
}

const wrong: string[] = [];
for (let seed = first; seed < first + count; seed++) {
  const roll = dice(seed), chart = randomChart(roll), size = pick(roll, SIZES), start = process.cpuUsage().user, where = `seed ${seed}, ${chart.plots[0]!.type}`;
  try {
    const found = lost(painted(chart, ...size).scene);
    if (found) wrong.push(`${where}: ${found}`);
  } catch (error) {
    wrong.push(`${where}: ${error instanceof Error ? error.stack : String(error)}`);
  }
  const time = (process.cpuUsage().user - start) / 1000;
  if (time > SLOW) wrong.push(`${where}: ${time.toFixed(0)} ms`);
}
console.log(`${count} charts: ${wrong.length} wrong`);
for (const text of wrong.slice(0, 10)) console.log(text);
if (wrong.length) process.exitCode = 1;
