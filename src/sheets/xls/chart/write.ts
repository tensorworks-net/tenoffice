// A chart as a stream of records of its own (MS-XLS 2.1.7.20.1): the opposite of read.ts.
import { withSizes } from '../../../core/chart/bubble-sizes.ts';
import type { Axis, Chart, ChartTitle, DataValue, Plot, Series, Trendline, Wall } from '../../../core/chart/model.ts';
import { automatic } from '../../../core/chart/paint/automatic.ts';
import type { Frame } from '../../../core/drawing/model.ts';
import { errorCode, isErrorName } from '../../../core/ole/biff/values.ts';
import { RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';
import { writeLong } from '../../../core/ole/biff/text.ts';
import type { DrawingTarget } from '../write/drawings.ts';
import { future } from '../write/styles.ts';
import { withBlocks } from '../../../core/ole/chart/blocks.ts';
import { PARTS } from '../../../core/ole/chart/looks.ts';
import type { PlotSpace } from '../../../core/ole/chart/moves.ts';
import { DELETED } from '../../../core/ole/chart/titles.ts';
import { C, CATEGORY_AXIS, POINTS, SERIES_AXIS, TITLE, VALUE_AXIS } from '../../../core/ole/chart/records.ts';
import { writeAxis, writeAxisTitle, type AxisTarget } from './write-axes.ts';
import { over, spelled, writeFrame, writeLayout, writeNode } from './write-looks.ts';
import { writeOwnText } from './write-newer.ts';
import { writePlot } from './write-plots.ts';
import { writeExtras, writeSeries, type PlacedSeries } from './write-series.ts';
import { chartFont, isRound, writeLabel, writeLegend, writePlace, writeText } from './write-titles.ts';

const USUAL_SIZE = 10, WHOLE = 0xffff, MOST_GROUPS = 9;

// From the units to the values; what is around them, and the shapes that are drawn on the chart, are the caller's.
export function writeChart(
  drawing: DrawingTarget, chart: Chart, { width, height }: Pick<Frame, 'width' | 'height'>, sheet: number,
  { x, y, pad } = { x: 0, y: 0, pad: 0 },
): void {
  const { records, styles, palette, links, workbook: { theme, media }, art } = drawing, looks = automatic(chart.style, theme);
  const { size: _, ...normal } = styles.normal;
  const groups = groupsOf(chart), plots = groups.flat(), placed = seriesOf(chart, plots);
  const { area, plotArea, title, blanks = 'zero', visibleOnly = true, dataTable, legend } = chart;
  const layout = plotArea?.layout;
  const isPlaced = layout?.x !== undefined && layout.y !== undefined && layout.width !== undefined && layout.height !== undefined;
  const room = { x: 0.1, y: 0.1, width: 0.8, height: 0.8, ...(isPlaced && layout) };
  const inner = {
    width: room.rightEdge ? room.width - room.x : room.width, height: room.bottomEdge ? room.height - room.y : room.height,
  };
  const space: PlotSpace = {
    ...inner, kind: plots.some(isRound) ? 'pie' : plots.some(({ type }) => type === 'radar') ? 'radar'
      : plots.some(({ horizontal }) => horizontal) ? 'lying' : 'upright',
  };
  const usual: AxisTarget = {
    size: { width, height }, space, records, styles, palette, theme, media, pictures: art.pictures, automatic: looks,
    font: { ...normal, size: USUAL_SIZE },
    reference: (data) => {
      const { formula } = data ?? {};
      return formula ? links.formula(formula.includes(',') ? `(${formula})` : formula, sheet, { as: 'R' })?.tokens : undefined;
    },
  };
  const target: AxisTarget = { ...usual, font: chartFont(usual, looks.fonts.all, chart.font) };

  const own = chart.font ? { font: chart.font } : {};
  const all: ValuesOf[] = placed.map(({ series }) => series); // and what they have of their own, as series
  records.value(C.Units, 0);
  const start = records.out.length;
  writeNode(records, C.Chart, (out) => {
    for (const value of [x, y, width + pad, height + pad]) out.u32(Math.round(value * 65_536));
  }, () => {
    records.record(RECORD.Scl, (out) => out.u16(1).u16(1));
    records.record(C.PlotGrowth, (out) => out.u32(0x10000).u32(0x10000));
    writeFrame(target, over(spelled(looks.area), area), area);
    for (const one of placed) writeSeries(target, one, placed.filter(({ plot }) => plot === one.plot).length, legend);
    const trends: (readonly [at: number, line: Trendline])[] = [];
    for (const { series, at } of placed) {
      const { trendlines = [] } = series, first = all.length;
      all.push(...writeExtras(target, series, at, first, legend, placed.length + trends.length));
      trends.push(...trendlines.map((line, i) => [first + i, line] as const));
    }
    records.record(C.ShtProps,
      (out) => out.u16((visibleOnly ? 2 : 0) | 4 | (isPlaced ? 0x18 : 0)).u8(['gap', 'zero', 'span'].indexOf(blanks)).u8(0));
    for (const id of [2, 3]) {
      records.value(C.DefaultText, id);
      writeText(target, { look: own, font: target.font });
    }
    records.value(C.AxesUsed, groups.length);
    let next = 0;
    groups.forEach((group, i) => {
      writeNode(records, C.AxisParent, (out) => out.u16(i).zeros(16), () => {
        writePlace(target, [room.x * PARTS, room.y * PARTS, inner.width * PARTS, inner.height * PARTS]);
        writeAxes(i ? { ...target, space: { ...space, isFar: true } } : target, chart, group[0]!);
        if (i === 0) {
          records.record(C.PlotArea);
          writeFrame(target, over(spelled(looks.plotArea), plotArea), plotArea);
        }
        for (const plot of group) writePlot(target, plot, next, chart, next++ === 0);
      });
    });
    if (layout) future(records, C.CrtLayout12A, (out) => writeLayout(out.u32(1).u16(layout.inner ? 1 : 0).zeros(8), layout));
    if (dataTable) {
      const { horizontalBorder, verticalBorder, outline, keys, font, line } = dataTable;
      writeNode(records, C.Dat,
        (out) => out.u16((horizontalBorder ? 1 : 0) | (verticalBorder ? 2 : 0) | (outline ? 4 : 0) | (keys ? 8 : 0)),
        () => writeLegend(target, { ...(font && { font }), ...(line && { line }) }, true));
    }
    const shown = title ?? automaticTitle(chart);
    if (shown) {
      writeText(target, {
        look: shown,
        font: chartFont(target, looks.fonts.title, chart.font?.size ? { size: chart.font.size * 1.2 } : undefined, shown.font),
        link: [TITLE],
      });
    } else if (chart.noAutoTitle) writeText(target, { look: {}, font: chartFont(target, looks.fonts.title), flags: DELETED, link: [TITLE] });
    for (const { series, plot, at } of placed) {
      const labels = series.labels ?? plot.labels;
      if (!labels) continue;
      const { points = {}, leaderLines: _, range: __, ...all } = labels;
      if (Object.keys(all).length) writeLabel(target, plot, all, [POINTS, at, WHOLE]);
      for (const [point, label] of Object.entries(points)) writeLabel(target, plot, label, [POINTS, at, Number(point)], all);
    }
    for (const [at, { label, showEquation, showRSquared }] of trends) {
      if (label || showEquation || showRSquared) {
        writeText(target, { look: label ?? {}, font: chartFont(target, label?.font), format: label?.format, link: [POINTS, at, WHOLE] });
      }
    }
    writeOwnText(target, undefined, own, target.font);
  });
  const whole = records.out.done.slice(start);
  records.out.length = start;
  records.out.bytes(withBlocks(whole));
  writeValues(records, all);
}

// A chart with one series is titled with its name, unless it says otherwise.
function automaticTitle({ noAutoTitle, series }: Chart): ChartTitle | undefined {
  const name = series.length === 1 && !noAutoTitle ? series[0]!.name : undefined;
  return name && { source: name };
}

// ---- plots on their axes ----

// There can be two groups of plots, each with axes of its own. The line of a Pareto chart has no values for this format,
// and stands on the categories of the bars: Excel does not open a file with it.
function groupsOf({ plots }: Chart): Plot[][] {
  const groups = new Map<string, Plot[]>();
  for (const plot of plots.filter(({ type }) => type !== 'paretoLine').slice(0, MOST_GROUPS)) {
    const key = plot.axes?.join() ?? '', last = [...groups.keys()].at(-1);
    const found = groups.get(key) ?? (groups.size === 2 ? groups.get(last!)! : undefined);
    if (found) found.push(plot);
    else groups.set(key, [plot]);
  }
  return groups.size ? [...groups.values()] : [[{ id: '', type: 'bar' }]];
}

function seriesOf({ series }: Chart, plots: readonly Plot[]): PlacedSeries[] {
  const shown = series.filter(({ hidden, plot }) => !hidden && plots.some(({ id }) => id === plot));
  return shown.map((one, at) => {
    const group = plots.findIndex(({ id }) => id === one.plot);
    return { series: plots[group]!.type === 'bubble' ? withSizes(one) : one, plot: plots[group]!, group, at };
  });
}

const WHAT = [CATEGORY_AXIS, VALUE_AXIS, SERIES_AXIS] as const;

function writeAxes(target: AxisTarget, { axes, sideWall, backWall, floor }: Chart, plot: Plot): void {
  if (isRound(plot) || !axes.length) return;
  const own = (plot.axes ?? []).flatMap((id) => axes.find((one) => one.id === id) ?? []);
  const isScatter = plot.type === 'scatter' || plot.type === 'bubble';
  const values = isScatter ? own[1] : own.find(({ type }) => type === 'value');
  const across = isScatter ? own[0] : own.find(({ type }) => type === 'category' || type === 'date');
  const depth = own.find(({ type }) => type === 'series');
  // Both are always there, also those that are not shown
  const list: readonly (Axis | undefined)[] = [
    across ?? { id: '', type: isScatter ? 'value' : 'category', hidden: true }, values ?? { id: '', type: 'value', hidden: true },
    plot.threeD || plot.type === 'surface' ? depth : undefined,
  ];
  const others = [values, across, undefined];
  const walls: readonly (Wall | undefined)[] = plot.threeD || plot.type === 'surface' ? [backWall ?? sideWall, floor] : [];
  list.forEach((axis, kind) => { if (axis) writeAxis(target, axis, kind, others[kind], walls[kind]); });
  list.forEach((axis, kind) => {
    if (axis?.title) {                     // which is there even if the axis is not
      writeAxisTitle(target, axis.title, WHAT[kind]!, axis.position === 'left' || axis.position === 'right');
    }
  });
}

// ---- the values it was drawn from ----

type ValuesOf = Partial<Pick<Series, 'values' | 'categories' | 'sizes'>>;

function writeValues(records: RecordWriter, all: readonly ValuesOf[]): void {
  const most = Math.max(0,
    ...all.map(({ values, categories }) => Math.max(values?.values.length ?? 0, categories?.values.length ?? 0)));
  records.record(RECORD.Dimensions, (out) => out.u32(0).u32(most).u16(0).u16(all.length).u16(0));
  (['values', 'categories', 'sizes'] as const).forEach((what, i) => {
    records.value(C.SIIndex, i + 1);
    all.forEach((series, at) => {
      series[what]?.values.forEach((value, row) => { if (row < 0x10000) writeValue(records, value, row, at); });
    });
  });
}

function writeValue(records: RecordWriter, value: DataValue, row: number, column: number): void {
  const error = typeof value === 'string' && isErrorName(value) ? errorCode(value) : undefined;
  const type = value === null ? RECORD.Blank : typeof value === 'number' ? RECORD.Number : error === undefined ? RECORD.Label
    : RECORD.BoolErr;
  records.record(type, (out) => {
    out.u16(row).u16(column).u16(0);
    if (typeof value === 'number') out.f64(value);
    else if (error !== undefined) out.u8(error).u8(1);
    else if (value !== null) writeLong(out, value.slice(0, 255));
  });
}
