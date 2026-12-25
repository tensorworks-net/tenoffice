// How long charts take to paint: `node tools/charts/speed.ts [points] [kinds…]`, in milliseconds. First the chart as it
// was before, then with a value changed, which is what an edit costs.
import { CHART_KINDS, type ChartKind, createChart } from '../../src/core/chart/create.ts';
import type { ChartEnvironment } from '../../src/core/chart/paint/environment.ts';
import { paintChart } from '../../src/core/chart/paint/paint.ts';
import type { Chart, Series } from '../../src/core/chart/model.ts';
import { formatValue } from '../../src/sheets/number/index.ts';
import { fonts } from '../environment.ts';

const [count = '5000', ...given] = process.argv.slice(2), points = Number(count);
const formatNumber: ChartEnvironment['formatNumber'] = (value, format, date1904) => formatValue(value, format, { ...(date1904 && { date1904 }) }).text;
const values = (seed: number): number[] => Array.from({ length: points }, (_, i) => Math.round(1000 * (2 + Math.sin(i / 50 + seed) + Math.sin(i * 7.3 + seed) / 4)) / 10);

const changed = (chart: Chart, value: number): Chart => ({
  ...chart, series: chart.series.map((series): Series => (series.values ? { ...series, values: { ...series.values, values: series.values.values.with(3, value) } } : series)),
});
// The least of some times: whatever makes it more is something else on the machine.
const least = (paint: (i: number) => unknown): string => {
  let best = Infinity;
  for (let i = 0; i < 8; i++) {
    const before = performance.now();
    paint(i);
    best = Math.min(best, performance.now() - before);
  }
  return best.toFixed(1).padStart(10);
};

console.log(`${'again'.padStart(37)}${'changed'.padStart(10)}${'labels'.padStart(10)}`);
for (const kind of Object.keys(CHART_KINDS) as ChartKind[]) {
  if (given.length && !given.includes(kind)) continue;
  const names = Array.from({ length: points }, (_, i) => `Name ${i + 1}`);
  // Some kinds need several series: high, low and close, say.
  const chart = createChart(kind, { categories: { values: names }, series: [2, 0, 1].map((seed) => ({ name: { values: [`Series ${seed}`] }, values: { values: values(seed).map((value) => value + 100 * seed) }, sizes: { values: values(seed) } })) });
  const paint = (one: Chart) => paintChart(one, 480, 288, { fonts, formatNumber });
  const labelled: Chart = { ...chart, series: chart.series.map((series) => ({ ...series, labels: { showValue: true } })) };
  console.log(`${String(kind).padEnd(27)}${least(() => paint(chart))}${least((i) => paint(changed(chart, i)))}${least((i) => paint(changed(labelled, i)))}`);
}
