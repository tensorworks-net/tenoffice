// A chart of every kind that `createChart` knows, made of a little data, to look at.
import { sourceFromCells, type SourceCell } from '../../src/core/chart/cells.ts';
import { CHART_KINDS, createChart, type ChartKind } from '../../src/core/chart/create.ts';
import type { DataValue } from '../../src/core/chart/model.ts';
import { Package } from '../../src/core/package/opc.ts';
import type { FoundChart } from './find.ts';

type Table = readonly (readonly DataValue[])[];

const SALES: Table = [
  [null, 'North', 'South', 'East', 'West'], ['Q1', 4.3, 2.4, 2, 3.1], ['Q2', 2.5, 4.4, 2, 1.6], ['Q3', 3.5, 1.8, 3, 2.7], ['Q4', 4.5, 2.8, 5, 3.9],
];
const PARTS: Table = [[null, 'Sales'], ['North', 8.2], ['South', 3.2], ['East', 1.4], ['West', 1.2], ['Abroad', 0.6]];
const POINTS: Table = [['x', 'Height', 'Width'], [0.7, 2.7, 1.2], [1.8, 3.2, 2.2], [2.6, 0.8, 1.9], [3.4, 2.1, 3.3], [4.1, 3.9, 2.4]];
const SIZED: Table = [['x', 'Height', 'Size'], [0.7, 2.7, 10], [1.8, 3.2, 4], [2.6, 0.8, 8]];
const PRICES = (open: boolean, volume: boolean): Table => [
  [null, ...(volume ? ['Volume'] : []), ...(open ? ['Open'] : []), 'High', 'Low', 'Close'],
  ...[[70, 44, 55, 11, 25], [120, 25, 57, 12, 38], [150, 38, 57, 13, 50], [135, 50, 58, 11, 35], [148, 34, 58, 25, 43]].map(([v = 0, o = 0, h = 0, l = 0, c = 0], i): DataValue[] =>
    [`1/${i + 5}`, ...(volume ? [v] : []), ...(open ? [o] : []), h, l, c]),
];
const TREE: Table = [
  [null, null, 'Sales'], ['Books', 'Novels', 32], [null, 'Poetry', 9], [null, 'History', 21], ['Music', 'Records', 14], [null, 'Scores', 6], ['Games', 'Board', 18], [null, 'Cards', 11],
];
const NUMBERS: Table = [['Minutes'], ...[12, 15, 22, 24, 27, 28, 31, 33, 33, 35, 36, 38, 41, 42, 44, 47, 52, 55, 61, 73].map((value) => [value])];
const GROUPS: Table = [[null, 'Group A', 'Group B'], ...Array.from({ length: 16 }, (_, i): DataValue[] => [i < 8 ? 'Before' : 'After', 10 + ((i * 7) % 13), 8 + ((i * 11) % 17)]), ['After', 60, 12]];
const FLOW: Table = [[null, 'Cash'], ['Start', 100], ['Sales', 40], ['Rent', -35], ['Wages', -50], ['Loan', 60], ['Tax', -15]];
const FUNNEL: Table = [[null, 'People'], ['Visits', 5000], ['Sign-ups', 3100], ['Trials', 1900], ['Orders', 800], ['Again', 350]];
const LAND: Table = [[null, 'Population'], ['France', 68], ['Spain', 48], ['Italy', 59], ['Portugal', 10]];
const HILLS: Table = [[null, ...Array.from({ length: 8 }, (_, i) => `S${i + 1}`)], ...Array.from({ length: 10 }, (_, x): DataValue[] => [x + 1, ...Array.from({ length: 8 }, (_, y) => Math.round(50 + 40 * Math.sin(x / 2) * Math.cos(y / 2.5)))])];

const OWN: Partial<Record<ChartKind, Table>> = {
  stockHighLowClose: PRICES(false, false), stockOpenHighLowClose: PRICES(true, false), stockVolumeHighLowClose: PRICES(false, true), stockVolumeOpenHighLowClose: PRICES(true, true),
  bubble: SIZED, bubble3D: SIZED, treemap: TREE, sunburst: TREE, histogram: NUMBERS, pareto: PARTS, boxWhisker: GROUPS, waterfall: FLOW, funnel: FUNNEL, map: LAND,
};
const tableFor = (kind: ChartKind): Table => OWN[kind] ?? (/^(pie|bar|doughnut)(Of|3D|$)/.test(kind) && !/^bar(3D|$)/.test(kind) ? PARTS : kind.startsWith('scatter') ? POINTS : /surface|contour/.test(kind) ? HILLS : SALES);

const letter = (column: number): string => String.fromCharCode(65 + column);

export const gallery = (): FoundChart[] => (Object.keys(CHART_KINDS) as ChartKind[]).map((kind) => {
  const cells = tableFor(kind).map((row) => row.map((value): SourceCell => ({ value })));
  const source = sourceFromCells(cells, { kind, formula: (top, left, bottom, right) => `Sheet1!$${letter(left)}$${top + 1}${bottom > top || right > left ? `:$${letter(right)}$${bottom + 1}` : ''}` });
  return { part: kind, chart: createChart(kind, source), width: 360, height: 216, theme: undefined, themePart: undefined, media: {}, source: new Package(), transparent: false };
});
