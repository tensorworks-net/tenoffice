// The galleries: colors, styles and layouts for all of a chart at once. They write the looks out, as new charts have them.
import type { Edit, Path } from '../../document/op.ts';
import type { Color } from '../../color.ts';
import type { Draft } from '../../drawing/edit/draft.ts';
import type { Fill, Line } from '../../drawing/model.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { createChart, gray, solid, WHITE, type ChartKind } from '../create.ts';
import type { Axis, Chart, ChartLook, DataPoint, Plot, Series } from '../model.ts';
import { isNewer } from '../paint/newer.ts';
import { CHART_COLORS, colorOf, recolored } from './colors.ts';
import { onChart, type ChartSelection } from './context.ts';
import { sourceOf } from '../table.ts';
import { automaticColor, isLined, paintSeries, setLetters } from './format.ts';
import { kindOf } from './kind.ts';
import type { Elements } from './parts.ts';

const isVaried = (chart: Chart, plot: Plot | undefined): boolean => Boolean(plot?.varyColors) && (!plot!.axes || chart.series.filter((one) => one.plot === plot!.id).length === 1);
const plotOf = (chart: Chart, { plot }: Series): Plot | undefined => chart.plots.find(({ id }) => id === plot);
const countOf = ({ values }: Series): number => values?.values.length ?? 0;

// ---- colors ----

// A color for every series, or for every point where these are colored one by one.
export function setColors(document: unknown, selection: ChartSelection, palette: string | readonly Color[]): Edit<ChartSelection> {
  const listed = typeof palette === 'string' ? CHART_COLORS[palette] : palette.length ? (index: number): Color => palette[index % palette.length]! : undefined;
  return onChart(document, selection, (draft, at, chart) => {
    if (!listed) return;
    for (const [i, series] of chart.series.entries()) {
      const plot = plotOf(chart, series), path = [...at, 'series', i];
      if (!plot) continue;
      if (!isVaried(chart, plot)) { paintSeries(draft, path, series, plot, listed(i, chart.series.length)); continue; }
      const count = countOf(series), points: Record<number, DataPoint> = { ...series.points };
      for (let point = 0; point < count; point++) {
        const own = points[point], old = own && colorOf(own), color = listed(point, count);
        points[point] = old ? recolored(own, old, color) : { ...own, fill: solid(color) };
      }
      draft.turn([...path, 'points'], points);
    }
  });
}

// ---- styles ----

export interface ChartStyle {
  readonly area: ChartLook;
  readonly plotArea?: ChartLook;                    // absent: the background shows
  readonly ink: (part: number) => Color;            // of letters and lines; 0.65 is that of most letters, 0.15 that of gridlines
  readonly title?: CharacterProps;
  readonly letters?: CharacterProps;
  readonly gridlines?: Partial<Line> | false;       // false: none
  readonly fill?: (color: Color) => ChartLook;      // of bars, areas and slices
  readonly line?: Partial<Line>;                    // of series that are lines
  readonly gapWidth?: number;
}

const varied = (color: Color, ...changes: NonNullable<Color['changes']>): Color => ({ ...color, changes: [...(color.changes ?? []), ...changes] });
const NONE: Line = { fill: { type: 'none' } }, light = (part: number): Color => (part > 0.6 ? { theme: 'bg1', changes: [['lumMod', 0.95]] } : { theme: 'bg1', changes: [['alpha', part / 1.5]] });
const down = (from: Color, to: Color): Fill => ({ type: 'gradient', stops: [{ at: 0, color: from }, { at: 1, color: to }], angle: 90 });
const thin = (color: Color): Line => ({ width: 0.75, fill: solid(color) });

export const CHART_STYLES: Readonly<Record<string, ChartStyle>> = {
  plain: { area: { fill: WHITE, line: thin(gray(0.15)) }, ink: gray },
  bare: { area: { fill: { type: 'none' }, line: NONE }, ink: gray, gridlines: false, letters: { size: 10 } },
  gray: { area: { fill: solid({ theme: 'bg1', changes: [['lumMod', 0.95]] }), line: NONE }, ink: gray, gridlines: { fill: WHITE, width: 1 } },
  panel: { area: { fill: WHITE, line: thin(gray(0.15)) }, plotArea: { fill: solid({ theme: 'bg1', changes: [['lumMod', 0.95]] }), line: NONE }, ink: gray, gridlines: { fill: WHITE, width: 1 }, title: { bold: true } },
  dashed: { area: { fill: WHITE, line: NONE }, ink: gray, gridlines: { dash: 'dash' }, title: { size: 16, bold: true, caps: 'all' }, line: { width: 3 } },
  outlined: {
    area: { fill: WHITE, line: thin(gray(0.15)) }, ink: gray, gapWidth: 100, line: { width: 1.5 },
    fill: (color) => ({ fill: solid(varied(color, ['alpha', 0.25])), line: { width: 1.5, fill: solid(color) } }),
  },
  gradient: {
    area: { fill: down({ theme: 'bg1' }, { theme: 'bg1', changes: [['lumMod', 0.9]] }), line: NONE }, ink: gray, title: { size: 16, bold: true },
    fill: (color) => ({ fill: down(varied(color, ['lumMod', 0.7], ['lumOff', 0.3]), color), line: NONE }),
  },
  shadow: {
    area: { fill: WHITE, line: thin(gray(0.15)) }, ink: gray, title: { size: 16, bold: true },
    fill: (color) => ({ fill: solid(color), line: NONE, effects: { outerShadow: { color: { rgb: '000000', changes: [['alpha', 0.4]] }, blur: 4, distance: 2, direction: 90 } } }),
  },
  dark: { area: { fill: solid({ theme: 'tx1', changes: [['lumMod', 0.75], ['lumOff', 0.25]] }), line: NONE }, ink: light, title: { bold: true } },
  night: {
    area: { fill: down({ theme: 'tx1', changes: [['lumMod', 0.65], ['lumOff', 0.35]] }, { theme: 'tx1', changes: [['lumMod', 0.85], ['lumOff', 0.15]] }), line: NONE }, ink: light, title: { size: 16, bold: true }, line: { width: 3 },
    fill: (color) => ({ fill: down(varied(color, ['lumMod', 0.6], ['lumOff', 0.4]), color), line: NONE }),
  },
};

// Gives all parts the looks of a style; the colors of the series stay, and so does what is shown at all.
export function setStyle(document: unknown, selection: ChartSelection, name: string): Edit<ChartSelection> {
  const style = CHART_STYLES[name];
  return onChart(document, selection, (draft, at, chart) => {
    if (!style) return;
    const { area, plotArea, ink, title = {}, letters = {}, gridlines, fill, line, gapWidth } = style, isModern = chart.plots.some(isNewer);
    const look = (path: Path, values: ChartLook): void => { if (draft.get([...at, ...path]) || path.length === 1) draft.patch([...at, ...path], { fill: undefined, line: undefined, effects: undefined, ...values }); };
    const write = (path: Path, own: CharacterProps): void => { if (draft.get([...at, ...path])) setLetters(draft, [...at, ...path], { font: { size: 9, bold: false, caps: null, ...own } }); };
    const usual: CharacterProps = { color: ink(0.65), ...letters };
    look(['area'], area);
    look(['plotArea'], plotArea ?? { fill: { type: 'none' }, line: NONE });
    write(['title'], { size: 14, color: ink(0.65), ...title });
    write(['legend'], usual);
    write(['dataTable'], usual);
    if (chart.dataTable) draft.set([...at, 'dataTable', 'line'], thin(ink(0.15)));
    for (const [i, axis] of chart.axes.entries()) {
      write(['axes', i], usual);
      write(['axes', i, 'title'], { ...usual, size: 10 });
      write(['axes', i, 'displayUnits', 'label'], { ...usual, size: 10 });
      if (!isModern) draft.set([...at, 'axes', i, 'line'], isAlongValues(axis, chart) ? NONE : thin(ink(0.15)));
      for (const [key, part] of [['majorGridlines', 0.15], ['minorGridlines', 0.05]] as const) {
        if (axis[key]) draft.set([...at, 'axes', i, key], gridlines === false ? undefined : { line: { cap: 'flat', join: 'round', ...thin(ink(part)), ...gridlines } });
      }
    }
    for (const [i, series] of chart.series.entries()) {
      const plot = plotOf(chart, series);
      if (!plot) continue;
      if (series.labels) write(['series', i, 'labels'], { ...usual, color: ink(0.75) });
      for (const key of Object.keys(series.labels?.points ?? {})) if (draft.get([...at, 'series', i, 'labels', 'points', key, 'font'])) write(['series', i, 'labels', 'points', key], { ...usual, color: ink(0.75) });
      dress(draft, [...at, 'series', i], chart, series, plot, area, fill, line);
    }
    for (const [i, plot] of chart.plots.entries()) if (gapWidth !== undefined && plot.type === 'bar' && !plot.threeD) draft.set([...at, 'plots', i, 'gapWidth'], gapWidth);
  });
}
const isAlongValues = ({ id, type }: Axis, { plots }: Chart): boolean => type === 'value' && !plots.some((plot) => (plot.type === 'scatter' || plot.type === 'bubble') && plot.axes?.includes(id));

function dress(draft: Draft<unknown>, path: Path, chart: Chart, series: Series, plot: Plot, area: ChartLook, fill: ChartStyle['fill'] = (color) => ({ fill: solid(color), line: NONE }), line: Partial<Line> = { width: plot.type === 'scatter' ? 1.5 : 2.25 }): void {
  if (isLined(plot)) { if (series.line?.fill?.type !== 'none') { const color = colorOf(series) ?? automaticColor(series); draft.patch([...path, 'line'], { cap: 'round', join: 'round', fill: solid(color), ...line }); } return; }
  if (plot.type === 'surface') return;
  const own = (color: Color): ChartLook => ({ effects: undefined, ...fill(color) }) as ChartLook;
  if (!isVaried(chart, plot)) { draft.patch(path, own(colorOf(series) ?? automaticColor(series))); return; }
  const points: Record<number, DataPoint> = { ...series.points };
  for (let i = 0; i < countOf(series); i++) {
    const { effects: _, ...old } = points[i] ?? {}, next = fill(colorOf(old) ?? automaticColor(series, i));
    points[i] = { ...old, ...next, ...(!next.line || next.line === NONE ? { line: { width: 1.5, fill: area.fill?.type === 'solid' ? area.fill : { type: 'none' } } as const } : {}) };
  }
  draft.turn([...path, 'points'], points);
}

// Everything looks as in a new chart again, what was moved goes back, and what is shown stays.
export function resetLooks(document: unknown, selection: ChartSelection): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const kind: ChartKind | undefined = kindOf(chart), made = kind && createChart(kind, sourceOf(chart), { title: '' });
    for (const [i, series] of chart.series.entries()) {
      const fresh = made?.series[i], plain = { fill: undefined, line: undefined, effects: undefined, marker: undefined };
      draft.patch([...at, 'series', i], { ...plain, ...(fresh && { fill: fresh.fill, line: fresh.line, marker: fresh.marker }) });
      if (series.points) draft.set([...at, 'series', i, 'points'], fresh?.points);
    }
    for (const path of [['title'], ['legend'], ['plotArea'], ...chart.axes.map((_, i) => ['axes', i, 'title'])]) if (draft.get([...at, ...path, 'layout'])) draft.set([...at, ...path, 'layout'], undefined);
    draft.add(...setStyle(draft.document, { path: selection.path }, 'plain').ops);
  });
}

// ---- layouts ----

// For `setElements`.
export const QUICK_LAYOUTS: Readonly<Record<string, Elements>> = {
  standard: { title: true, axisTitles: false, axes: true, majorGridlines: true, legend: 'bottom', labels: false, dataTable: false },
  legendRight: { title: true, axisTitles: false, axes: true, majorGridlines: true, legend: 'right', labels: false, dataTable: false },
  labeled: { title: true, axisTitles: false, axes: true, majorGridlines: false, legend: 'top', labels: true, dataTable: false },
  explained: { title: true, axisTitles: true, axes: true, majorGridlines: true, legend: 'right', labels: false, dataTable: false },
  tabulated: { title: true, axisTitles: false, axes: true, majorGridlines: true, legend: false, labels: false, dataTable: true },
  complete: { title: true, axisTitles: true, axes: true, majorGridlines: true, minorGridlines: true, legend: 'bottom', labels: true, dataTable: false },
  ruled: { title: false, axisTitles: true, axes: true, majorGridlines: true, minorGridlines: true, crossGridlines: true, legend: 'right', labels: false, dataTable: false },
  small: { title: false, axisTitles: false, axes: true, majorGridlines: true, legend: false, labels: false, dataTable: false },
};
