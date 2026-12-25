// What series and points looked like that did not say, up to Excel 2003: areas have a color of the palette and a black line
// around them, as have the bands of a surface; lines and markers have one of the colors further on. When all colors were
// had, they come again with a pattern or a dash. Our model means today's looks by saying nothing, so they are spelled out.
// (Measured in charts with many series that Excel wrote in the new format.)
import type { ChartLook, DataPoint, Marker, Plot, Series } from '../../chart/model.ts';
import type { Color } from '../../color.ts';
import type { Fill, Line } from '../../drawing/model.ts';
import { DASHES, DRAWN, MARKER_SIZE, PAPER } from './looks.ts';

type Palette = (index: number) => Color | undefined; // with the window's
type Look = ChartLook & { readonly marker?: Marker };

// Both go round the palette without its last color, which only the first round of areas has.
const FIRST = 8, FIRST_AREA = 24, FIRST_LINE = 32, ROUND = 55, LAST = 63, LAST_AREA = LAST - FIRST_AREA;
const PATTERNS = ['pct50', 'pct70', 'pct25', 'pct20'], MOST_POINTS = 256, MOST_BANDS = 32;
export const isLine = ({ type, radarStyle, threeD }: Plot): boolean =>
  (type === 'line' && !threeD) || type === 'scatter' || (type === 'radar' && radarStyle !== 'filled');

const placeFrom = (first: number, index: number): number => FIRST + ((first - FIRST + index) % ROUND);
export const placeOfLine = (index: number): number => placeFrom(FIRST_LINE, index);
const BACKGROUND = 78, NEUTRAL = 79;        // the window's
const drawn = (palette: Palette): Line => ({ ...DRAWN, fill: { type: 'solid', color: palette(NEUTRAL) ?? { rgb: '000000' } } });
const colorFrom = (first: number, index: number, palette: Palette): Color => palette(placeFrom(first, index)) ?? { rgb: '000000' };

function fillOf(index: number, palette: Palette): Fill {
  if (index === LAST_AREA) return { type: 'solid', color: palette(LAST) ?? { rgb: '333333' } };
  const at = index > LAST_AREA ? index - 1 : index, preset = PATTERNS[Math.floor(at / ROUND) - 1], color = colorFrom(FIRST_AREA, at, palette);
  return preset ? { type: 'pattern', preset, foreground: color, background: palette(BACKGROUND) ?? PAPER.color } : { type: 'solid', color };
}

function lineLook(index: number, palette: Palette, hasMarker: boolean): Look {
  const fill = { type: 'solid', color: colorFrom(FIRST_LINE, index, palette) } as const, dash = DASHES[Math.floor(index / ROUND)];
  return {
    line: { fill, width: 1, ...(dash && { dash }) },
    ...(hasMarker && { marker: { symbol: 'auto', size: MARKER_SIZE, fill, line: { fill } } }),
  };
}

// What was said, over what is automatic; that can be only the size of a marker.
const over = <T extends DataPoint>(usual: Look, own: T): T & Look => ({
  ...usual, ...own, ...(own.marker?.symbol === 'auto' && { marker: { ...usual.marker, ...own.marker } }),
});

export const bandsOf = (palette: Palette): NonNullable<Plot['bands']> =>
  Object.fromEntries(Array.from({ length: MOST_BANDS }, (_, i) => [i, { fill: fillOf(i, palette), line: drawn(palette) }] as const));

// `count` is how many series the plot has, `length` how many points this one. Points that have a format of their own are
// automatic where that says nothing, whatever the series is like.
export function spellOut(
  series: Omit<Series, 'plot'>, plot: Plot, count: number, length: number, palette: Palette,
): Omit<Series, 'plot'> {
  if (plot.type === 'surface') return series;
  const isPie = plot.type === 'pie' || plot.type === 'doughnut' || plot.type === 'ofPie', drawsLine = isLine(plot);
  const looksOf = (index: number): Look =>
    (drawsLine ? lineLook(index, palette, plot.type !== 'radar') : { fill: fillOf(index, palette), line: drawn(palette) });
  const usual = looksOf(series.index), points: Record<number, DataPoint> = {};
  const varies = plot.varyColors === true && (isPie || count === 1) && !series.fill && !(drawsLine && series.line);
  for (const [at, point] of Object.entries(series.points ?? {})) {
    points[Number(at)] = over(varies ? looksOf(Number(at)) : usual, point);
  }
  // The slice for what is in the second plot comes after the others
  const all = varies ? Math.min(MOST_POINTS, length + (plot.type === 'ofPie' && length ? 1 : 0)) : 0;
  for (let i = 0; i < all; i++) points[i] ??= { ...looksOf(i), ...(series.line && { line: series.line }) };
  return { ...over(usual, series), ...(Object.keys(points).length && { points }) };
}
