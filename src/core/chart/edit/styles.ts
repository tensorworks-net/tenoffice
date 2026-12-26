// The galleries: colors, styles and layouts for all of a chart at once. They write the looks out, as new charts have them.
import type { Edit, Path } from '../../document/op.ts';
import type { Color } from '../../color.ts';
import { Draft } from '../../drawing/edit/draft.ts';
import { addMedia } from '../../drawing/edit/media.ts';
import type { Fill, Line } from '../../drawing/model.ts';
import { entryOf } from '../../entries.ts';
import { thereIs } from '../../error.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { writeColorSheet } from '../chartml/color-sheet.ts';
import { createChart, gray, solid, WHITE, type ChartKind } from '../create.ts';
import type { Axis, Chart, ChartLook, DataPoint, Plot, Series, StyleSheet, TextLook } from '../model.ts';
import { isNewer } from '../paint/newer.ts';
import { valueScale } from '../scale.ts';
import { CHART_COLORS, colorOf, colorRule } from './colors.ts';
import { onChart, type ChartSelection } from './context.ts';
import { sourceOf } from '../table.ts';
import { pathOf } from './elements.ts';
import { automaticColor, dropFromPoints, lettered, paintSeries, setLetters } from './format.ts';
import { kindOf } from './kind.ts';
import { canTabulate, type Elements, type LabelChange } from './parts.ts';
import { countOf, isLined, isVaried, paintPoints, plotOf } from './points.ts';

// ---- colors ----

// A color for every series, or for every point where these are colored one by one. The newer kinds of charts color themselves
// by a rule that is beside them; for surfaces it is the bands between two lines of the grid that have colors.
export function setColors(document: unknown, selection: ChartSelection, palette: string | readonly Color[]): Edit<ChartSelection> {
  const listed = typeof palette === 'string' ? thereIs(entryOf(CHART_COLORS, palette), `palette '${palette}'`) : palette.length ? (index: number): Color => palette[index % palette.length]! : undefined;
  return onChart(document, selection, (draft, at, chart) => {
    if (!listed) return;
    if (chart.plots.some(isNewer)) return setRule(draft, at, chart, colorRule(palette)!);
    for (const [i, series] of chart.series.entries()) {
      const plot = plotOf(chart, series), path = [...at, 'series', i];
      if (!plot || plot.type === 'surface') continue;
      if (isVaried(chart, plot)) paintPoints(draft, path, series, plot, listed);
      else paintSeries(draft, path, series, plot, listed(i, chart.series.length));
    }
    for (const [i, plot] of chart.plots.entries()) {
      if (plot.type !== 'surface') continue;
      const count = bandsIn(chart, plot), bands = Array.from({ length: Math.max(count, MOST_BANDS) }, (_, band): readonly [number, ChartLook] => {
        const own = plot.bands?.[band], fill = solid(listed(Math.min(band, count - 1), count));
        return [band, plot.wireframe ? { ...own, line: { ...own?.line, fill } } : { ...own, fill }];
      });
      draft.turn([...at, 'plots', i, 'bands'], Object.fromEntries(bands));
    }
  });
}

function setRule(draft: Draft<unknown>, at: Path, { series, parts, styleSheet }: Chart, rule: Pick<StyleSheet, 'colors' | 'variations' | 'method'>): void {
  draft.turn([...at, 'styleSheet'], { looks: styleSheet?.looks ?? {}, ...rule });
  draft.turn([...at, 'parts'], { ...parts, colors: addMedia(draft, writeColorSheet(rule)) });
  for (const [i, { fill }] of series.entries()) { // what has a color of its own takes part again
    if (fill) draft.set([...at, 'series', i, 'fill'], undefined);
    dropFromPoints(draft, [...at, 'series', i, 'points'], { fill: null });
  }
}

// About as many as there will be: that depends on the room for the numbers along the axis, too.
const MOST_BANDS = 15, USUAL_LINES = 12;
function bandsIn({ series, axes }: Chart, plot: Plot): number {
  let min = Infinity, max = -Infinity;
  for (const { values } of series) for (const value of values?.values ?? []) if (typeof value === 'number') { min = Math.min(min, value); max = Math.max(max, value); }
  const axis = axes.find(({ id }) => id === plot.axes?.[1]);
  return axis && min <= max ? Math.max(valueScale(axis, { min, max }, { tight: true, fits: (ticks) => ticks.length <= USUAL_LINES }).ticks.length - 1, 1) : 1;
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
  readonly down?: Color;                            // of the bars between two lines where the first is higher; the others are white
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
  dark: { area: { fill: solid({ theme: 'tx1', changes: [['lumMod', 0.75], ['lumOff', 0.25]] }), line: NONE }, ink: light, title: { bold: true }, down: { theme: 'tx1' } },
  night: {
    area: { fill: down({ theme: 'tx1', changes: [['lumMod', 0.65], ['lumOff', 0.35]] }, { theme: 'tx1', changes: [['lumMod', 0.85], ['lumOff', 0.15]] }), line: NONE }, ink: light, title: { size: 16, bold: true }, line: { width: 3 }, down: { theme: 'tx1' },
    fill: (color) => ({ fill: down(varied(color, ['lumMod', 0.6], ['lumOff', 0.4]), color), line: NONE }),
  },
};

// Gives all parts the looks of a style; the colors of the series stay, and so does what is shown at all.
export function setStyle(document: unknown, selection: ChartSelection, name: string): Edit<ChartSelection> {
  const style = thereIs(entryOf(CHART_STYLES, name), `style '${name}'`);
  return onChart(document, selection, (draft, at, chart) => {
    const { area, plotArea, ink, title = {}, letters = {}, gridlines, fill, line, gapWidth, down = gray(0.65) } = style, isModern = chart.plots.some(isNewer);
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
      if (!isModern) dress(draft, [...at, 'series', i], chart, series, plot, area, fill, line);
      else if (plot.type === 'boxWhisker') draft.patch([...at, 'series', i, 'line'], thin(ink(0.65))); // the box, and all that is drawn in it and beside it
      for (const j of (series.errorBars ?? []).keys()) draft.patch([...at, 'series', i, 'errorBars', j, 'line'], thin(ink(0.65)));
    }
    for (const [i, plot] of chart.plots.entries()) {
      const own = [...at, 'plots', i];
      if (gapWidth !== undefined && plot.type === 'bar' && !plot.threeD) draft.set([...own, 'gapWidth'], gapWidth);
      for (const key of ['dropLines', 'highLowLines', 'seriesLines'] as const) if (plot[key]) draft.patch([...own, key, 'line'], thin(ink(0.65)));
      for (const [key, color] of [['up', { theme: 'bg1' }], ['down', down]] as const) if (plot.upDownBars) draft.patch([...own, 'upDownBars', key], { fill: solid(color), line: thin(ink(0.65)) });
    }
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
    const kind: ChartKind | undefined = kindOf(chart), made = kind && createChart(kind, sourceOf(chart), { title: '' }), plain = { fill: undefined, line: undefined, effects: undefined };
    for (const [i, series] of chart.series.entries()) {
      const fresh = made?.series[i];
      draft.patch([...at, 'series', i], { ...plain, marker: undefined, ...(fresh && { fill: fresh.fill, line: fresh.line, marker: fresh.marker }) });
      if (series.points) draft.set([...at, 'series', i, 'points'], fresh?.points);
    }
    for (const path of lettered(chart)) draft.patch([...at, ...path], { ...(path[0] !== 'axes' || path.length > 2 ? plain : { fill: undefined, effects: undefined }), paragraph: undefined, body: undefined });
    for (const path of [['title'], ['legend'], ['plotArea'], ...chart.axes.map((_, i) => ['axes', i, 'title'])]) if (draft.get([...at, ...path, 'layout'])) draft.set([...at, ...path, 'layout'], undefined);
    draft.add(setStyle(draft.document, { path: selection.path }, 'plain').ops);
  });
}

const LOOKS = ['fill', 'line', 'effects', 'marker', 'font', 'paragraph', 'body'] as const;

// The same for the selected part alone; without one, for all.
export function resetPart(document: unknown, selection: ChartSelection): Edit<ChartSelection> {
  const { element, path } = selection;
  if (!element || element.element === 'shape') return element ? { ops: [], selection } : resetLooks(document, selection);
  const fresh = new Draft(document);
  fresh.add(resetLooks(document, { path }).ops);
  return onChart(document, selection, (draft, at, chart) => {
    const own = pathOf(chart, element), now = own && draft.get<object>([...at, ...own]), next: Readonly<Record<string, unknown>> = (own && fresh.get<object>([...at, ...own]) as Readonly<Record<string, unknown>> | undefined) ?? {};
    if (!own || !now) return;
    draft.patch([...at, ...own], Object.fromEntries(LOOKS.filter((key) => key in now || key in next).map((key) => [key, next[key]])));
    if (element.element === 'series' && element.point === undefined) draft.set([...at, ...own, 'points'], (next as Partial<Series>).points);
    if ('font' in now) setLetters(draft, [...at, ...own], { font: (next as TextLook).font ?? null });
  });
}

// ---- layouts ----

const ON_AXES: Readonly<Record<string, Elements>> = {
  standard: { title: true, axisTitles: false, axes: true, majorGridlines: true, legend: 'bottom', labels: false, dataTable: false },
  legendRight: { title: true, axisTitles: false, axes: true, majorGridlines: true, legend: 'right', labels: false, dataTable: false },
  labeled: { title: true, axisTitles: false, axes: true, majorGridlines: false, legend: 'top', labels: true, dataTable: false },
  explained: { title: true, axisTitles: true, axes: true, majorGridlines: true, legend: 'right', labels: false, dataTable: false },
  tabulated: { title: true, axisTitles: false, axes: true, majorGridlines: true, legend: false, labels: false, dataTable: true },
  complete: { title: true, axisTitles: true, axes: true, majorGridlines: true, minorGridlines: true, legend: 'bottom', labels: true, dataTable: false },
  ruled: { title: false, axisTitles: true, axes: true, majorGridlines: true, minorGridlines: true, crossGridlines: true, legend: 'right', labels: false, dataTable: false },
  small: { title: false, axisTitles: false, axes: true, majorGridlines: true, legend: false, labels: false, dataTable: false },
};
const show = (...what: readonly ('showValue' | 'showCategory' | 'showPercent')[]): LabelChange => ({ showValue: false, showCategory: false, showPercent: false, ...Object.fromEntries(what.map((key) => [key, true])) });
const WITHOUT_AXES: Readonly<Record<string, Elements>> = {
  standard: { title: true, legend: 'bottom', labels: false }, legendRight: { title: true, legend: 'right', labels: false },
  named: { title: true, legend: false, labels: show('showCategory', 'showPercent') }, shares: { title: true, legend: 'top', labels: show('showPercent') },
  sharesRight: { title: true, legend: 'right', labels: show('showPercent') }, values: { title: true, legend: false, labels: show('showCategory', 'showValue') }, small: { title: false, legend: 'bottom', labels: false },
};
const IN_AREAS: Readonly<Record<string, Elements>> = {
  standard: { title: true, legend: 'top', labels: show('showCategory') }, named: { title: true, legend: false, labels: show('showCategory') }, values: { title: true, legend: false, labels: show('showCategory', 'showValue') }, small: { title: false, legend: false, labels: show('showCategory') },
};

// The gallery of layouts for a chart like this, for `setElements`: slices have no axes to have titles, but shares to show.
export function quickLayouts({ plots: [plot] }: Pick<Chart, 'plots'>): Readonly<Record<string, Elements>> {
  if (plot && canTabulate(plot)) return ON_AXES;
  if (plot?.axes) return Object.fromEntries(Object.entries(ON_AXES).filter(([, { dataTable, axisTitles }]) => !dataTable && !(axisTitles && plot.type === 'radar')));
  return plot?.type === 'treemap' || plot?.type === 'sunburst' || plot?.type === 'map' ? IN_AREAS : WITHOUT_AXES;
}
