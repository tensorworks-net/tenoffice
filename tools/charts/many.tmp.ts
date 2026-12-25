import { painted, series } from '../../src/core/chart/testing.ts';
const axes = [{ id: 'c', type: 'category', position: 'bottom', crosses: 'v' }, { id: 'v', type: 'value', position: 'left', crosses: 'c', majorGridlines: {}, betweenCategories: true }];
const values = { values: Array.from({ length: Number(process.argv[2]) }, (_, i) => i % 1000 + 1) };
const base = { legend: { position: 'right' }, plots: [], series: [], axes };
const wanted = process.argv[3]?.split(',');
for (const [name, plot, more, own] of [
  ['pie', { type: 'pie', varyColors: true }], ['ofPie', { type: 'ofPie', varyColors: true }], ['ofPieBar', { type: 'ofPie', second: 'bar' }, {}, { labels: { showValue: true } }],
  ['radar', { type: 'radar', radarStyle: 'marker' }], ['radarLabels', { type: 'radar', radarStyle: 'marker' }, {}, { labels: { showValue: true } }],
  ['table', { type: 'bar' }, { dataTable: { keys: true } }], ['bar3', { type: 'bar', varyColors: true }, { view3d: {} }], ['treemap', { type: 'treemap' }, {}, { labels: { showCategory: true } }],
  ['sunburst', { type: 'sunburst' }, {}, { labels: { showCategory: true } }], ['scatter', { type: 'scatter' }, {}, { labels: { showValue: true } }], ['line', { type: 'line' }, {}, { labels: { showValue: true } }],
  ['surface', { type: 'surface' }], ['waterfall', { type: 'waterfall' }, {}, { labels: { showValue: true } }], ['funnel', { type: 'funnel' }, {}, { labels: { showValue: true } }], ['map', { type: 'map' }],
] as [string, object, object?, object?][]) {
  if (wanted && !wanted.includes(name)) continue;
  const start = performance.now();
  try {
    const { scene } = painted({ ...base, ...more, plots: [{ id: '1', axes: ['c', 'v'], ...plot }], series: [series(0, 'S', undefined, values, own)] } as never);
    console.log(name, Math.round(performance.now() - start), 'ms', scene.length, 'items');
  } catch (error) { console.log(name, 'FAILED', String((error as Error).stack).split('\n').slice(0, 4).join(' | ')); }
}
