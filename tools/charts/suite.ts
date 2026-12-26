// The charts by which our layout of OpenDocument's is held against LibreOffice's: each rule of paint/libreoffice in a few sizes.
import { writeView } from '../../src/core/odf/chart-view.ts';
import type { Probe, ProbeSeries } from './probes.ts';

type Named = readonly [name: string, probe: Probe];
const SIZES = [[16, 9], [10, 6], [8, 12], [24, 14]] as const, LETTERS = [10, 16];
const everywhere = (name: string, probe: Probe): Named[] => SIZES.flatMap(([width, height]) => LETTERS.map((size): Named => [`${name} ${width}x${height} ${size}pt`, { ...probe, width, height, size }]));
const labelled = (position?: string, more: ProbeSeries['look'] = {}): ProbeSeries['look'] => ({ 'chart:data-label-number': 'value', ...(position && { 'chart:label-position': position }), ...more });

const TWO: Probe = { kind: 'bar', categories: ['May', 'June'], series: [{ name: 'Sales', values: [3, 7] }, { name: 'Costs per head', values: [5, 2] }] };
const NAMES = {
  short: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], long: ['Northern Europe', 'Southern Europe', 'Western Asia', 'Central America', 'Eastern Africa'], months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  many: Array.from({ length: 60 }, (_, i) => `Item ${i + 1}`),
};
const RANGES: readonly (readonly number[])[] = [[3, 7], [0.02, 0.031], [980, 1000], [-4, 9], [-33, -31], [1200, 45_000], [5, 5], [0, 0], [10, 20], [19.9, 40]];
const legend = (position: string, count: number): Probe => ({ ...TWO, series: Array.from({ length: count }, (_, i) => ({ values: [i + 1, i + 3] })), legend: { 'chart:legend-position': position, 'style:legend-expansion': position === 'top' || position === 'bottom' ? 'wide' : 'high' } });

const seen = (rotationX: number, rotationY: number, rightAngles: boolean, pie = false): string => Object.entries(writeView({ rotationX, rotationY, rightAngles }, pie)).map(([name, value]) => ` ${name}="${value}"`).join('');
const BOX: Probe = { scene: seen(15, 20, true), ...TWO, categories: ['aa', 'bb'], plot: { 'chart:three-dimensional': 'true' } }, SLICES: Probe = { kind: 'circle', series: [{ values: [3, 5, 2], look: labelled('outside') }], plot: BOX.plot!, scene: seen(35, 0, false, true) };
const DEEP: Readonly<Record<string, Probe>> = {
  bar: BOX, 'bar turned': { ...BOX, scene: seen(15, 20, false), plot: { ...BOX.plot, 'chart:right-angled-axes': 'false' } }, deep: { ...BOX, plot: { ...BOX.plot, 'chart:deep': 'true' }, z: {} }, lying: { ...BOX, plot: { ...BOX.plot, 'chart:vertical': 'true' } },
  lines: { ...BOX, kind: 'line', plot: { ...BOX.plot, 'chart:deep': 'true' }, z: {} }, pie: SLICES,
};

export const SUITE: readonly Named[] = [
  ...everywhere('bare', TWO), ...everywhere('lying', { ...TWO, plot: { 'chart:vertical': 'true' } }),
  ...everywhere('titles', { ...TWO, title: 'A title', xTitle: 'Month', yTitle: 'Tons' }), ...everywhere('subtitle', { ...TWO, title: 'A title', subtitle: 'and what is below it' }),
  ...['end', 'start', 'top', 'bottom'].flatMap((position) => [1, 4, 12].flatMap((count) => everywhere(`legend ${position} ${count}`, legend(position, count)))),
  ...RANGES.flatMap((values) => (['bar', 'line', 'scatter'] as const).map((kind): Named => [`scale ${kind} ${values.join('..')}`, { kind, series: [{ values }] }])),
  ...([['stacked', { 'chart:stacked': 'true' }], ['percent', { 'chart:percentage': 'true' }]] as const).map(([name, plot]): Named => [`scale ${name}`, { ...TWO, plot }]),
  ...([['max', { 'chart:maximum': 9 }], ['min', { 'chart:minimum': 1 }], ['step', { 'chart:interval-major': 3 }], ['log', { 'chart:logarithmic': 'true' }], ['reversed', { 'chart:reverse-direction': 'true' }], ['at the end', { 'chart:axis-position': 'end' }]] as const)
    .map(([name, y]): Named => [`axis ${name}`, { ...TWO, y }]),
  ...Object.entries(NAMES).flatMap(([name, categories]) => ([['', {}], [' in lines', { 'text:line-break': 'true' }], [' over each other', { 'chart:text-overlap': 'true' }], [' upright', { 'style:rotation-angle': 90 }], [' slanted', { 'style:rotation-angle': 30 }], [' staggered', { 'chart:label-arrangement': 'stagger-even' }]] as const)
    .flatMap(([how, x]) => everywhere(`names ${name}${how}`, { kind: 'bar', categories, x, series: [{ values: categories.map((_, i) => i + 1) }] }))),
  ...Object.entries(NAMES).flatMap(([name, categories]) => everywhere(`names ${name} lying`, { kind: 'bar', plot: { 'chart:vertical': 'true' }, categories, x: { 'text:line-break': 'true' }, series: [{ values: categories.map((_, i) => i + 1) }] })),
  ...(['bar', 'line', 'area', 'scatter', 'bubble'] as const).flatMap((kind) => [undefined, 'top', 'bottom', 'left', 'right', 'center', 'inside', 'outside', 'near-origin', 'avoid-overlap'].map((position): Named =>
    [`labels ${kind} ${position ?? 'as usual'}`, { kind, series: [{ values: [11, kind === 'bubble' ? 22 : -22, 33], ...(kind === 'bubble' && { sizes: [2, 5, 9] }), look: labelled(position) }] }])),
  ...[undefined, 'center', 'inside', 'near-origin', 'outside'].map((position): Named => [`labels stacked ${position ?? 'as usual'}`, { kind: 'bar', plot: { 'chart:stacked': 'true' }, series: [{ values: [11, 22, 33], look: labelled(position) }, { values: [5, 9, 3], look: labelled(position) }] }]),
  ...['center', 'inside', 'outside', 'avoid-overlap'].flatMap((position) => [[1, 2, 3], [123_456, 234_567, 345_678], [10, 1, 1, 1, 10]].flatMap((values, i) => everywhere(`pie ${position} ${i + 1}`, { kind: 'circle', series: [{ values, look: labelled(position) }] }))),
  ...everywhere('pie', { kind: 'circle', categories: ['one', 'two', 'three'], series: [{ values: [1, 2, 3] }], legend: { 'chart:legend-position': 'end' }, title: 'A pie' }), ...everywhere('ring', { kind: 'ring', series: [{ values: [1, 2, 3], look: labelled() }, { values: [3, 2, 3], look: labelled() }] }),
  ...['radar', 'filled-radar'].flatMap((kind) => everywhere(kind, { kind, categories: ['speed', 'force', 'reliability', 'price', 'looks'], series: [{ values: [3, 5, 2, 4, 1] }] })),
  ...Object.entries(DEEP).flatMap(([name, probe]) => everywhere(`3-D ${name}`, probe)),
  ...everywhere('two axes', { kind: 'bar', y2: {}, series: [{ values: [1, 2] }, { values: [100, 250], secondary: true }] }),
  ...everywhere('stock', { kind: 'stock', categories: ['Mon', 'Tue', 'Wed'], series: [{ values: [10, 11, 9] }, { values: [14, 15, 13] }, { values: [12, 14, 10] }] }),
];
