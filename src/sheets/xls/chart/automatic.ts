// What series and points looked like that did not say, up to Excel 2003: areas have a color of the palette and a thin black
// line around them, lines and markers one of the colors further on. Our model means today's looks by that, so they are
// spelled out.
import type { ChartLook, DataPoint, Marker, Plot, Series } from '../../../core/chart/model.ts';
import type { Color } from '../../../core/color.ts';
import { parseRanges } from '../../refs.ts';
import { THIN } from './looks.ts';

const FIRST_AREA = 24, FIRST_LINE = 32, FIRST = 8, COLORS = 56, MOST = 256, MARKER_SIZE = 5;
const ROUND: ReadonlySet<Plot['type']> = new Set(['pie', 'doughnut', 'ofPie']), LINES: ReadonlySet<Plot['type']> = new Set(['line', 'scatter', 'radar']);

export function spellOut(series: Omit<Series, 'plot'>, plot: Plot, count: number, palette: (index: number) => Color | undefined): Omit<Series, 'plot'> {
  if (plot.type === 'surface') return series;
  const isLine = LINES.has(plot.type) && plot.radarStyle !== 'filled', color = (index: number): Color => palette(((((isLine ? FIRST_LINE : FIRST_AREA) + index - FIRST) % COLORS) + FIRST)) ?? { rgb: '000000' };
  const looksOf = (index: number): ChartLook & { readonly marker?: Marker } => {
    const fill = { type: 'solid', color: color(index) } as const;
    return isLine ? { line: { fill, width: 1 }, ...(plot.type !== 'radar' && { marker: { symbol: 'auto', size: MARKER_SIZE, fill, line: { fill } } }) } : { fill, line: THIN };
  };
  const usual = looksOf(series.index), varies = plot.varyColors === true && (ROUND.has(plot.type) || count === 1);
  if (!varies || series.fill || (isLine && series.line)) return { ...usual, ...series };
  const points: Record<number, DataPoint> = { ...series.points };
  for (let i = 0; i < Math.min(MOST, lengthOf(series)); i++) points[i] = { ...looksOf(i), ...(series.line && { line: series.line }), ...points[i] };
  return { ...usual, ...series, points };
}

function lengthOf({ values }: Pick<Series, 'values'>): number {
  if (!values?.formula || values.values.length) return values?.values.length ?? 0;
  const ranges = parseRanges(values.formula.split(',').map((part) => part.replace(/^.*!/, '').replaceAll('$', '')).join(' '));
  return ranges.reduce((sum, { top, bottom, left, right }) => sum + (bottom - top + 1) * (right - left + 1), 0);
}
