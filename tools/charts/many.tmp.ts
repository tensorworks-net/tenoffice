import { painted, series } from '../../src/core/chart/testing.ts';
const axes = [{ id: 'c', type: 'category', position: 'bottom', crosses: 'v' }, { id: 'v', type: 'value', position: 'left', crosses: 'c', majorGridlines: {}, betweenCategories: true }];
const values = { values: Array.from({ length: Number(process.argv[2]) }, (_, i) => i % 1000) };
const all = (plot: object, list: object[], more = {}) => ({ plots: [{ id: '1', axes: ['c', 'v'], ...plot }], series: list, axes, ...more }) as never;
for (const [name, plot, more] of [
  ...['bar', 'line', 'area', 'pie', 'doughnut', 'ofPie', 'scatter', 'bubble', 'radar', 'stock', 'waterfall', 'treemap', 'sunburst', 'funnel'].map((type) => [type, { type }]),
  ...['bar', 'line', 'area', 'pie'].map((type) => [type + '3', { type }, { view3d: {} }]),
] as [string, object, object?][]) {
  if (process.argv[3] && !process.argv[3].split(',').includes(name)) continue;
  const start = performance.now();
  try {
    const { scene } = painted(all(plot, [0, 1].map((i) => series(i, 'S' + i, undefined, values, { labels: { showValue: true }, ...(!/3|pie|dough|ofPie|tree|sun|map|fun|radar|surf|water|pareto/.test(name) && { errorBars: [{ direction: 'y', kind: 'fixed', value: 5 }] }), ...(name === 'bubble' && { sizes: values }) })), more));
    console.log(name, Math.round(performance.now() - start), 'ms', scene.length, 'items');
  } catch (error) { console.log(name, 'FAILED', String((error as Error).stack).split('\n').slice(0, 3).join(' | ')); }
}
