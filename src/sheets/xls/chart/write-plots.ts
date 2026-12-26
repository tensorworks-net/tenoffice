// Plots as records (chart groups), the opposite of `PLOTS` in read.ts. The kinds of charts that came after this format are
// bars, or slices of a pie, which show the same numbers.
import type { Chart, ChartLook, DataLabels, Plot } from '../../../core/chart/model.ts';
import { PLOT_LOOKS } from '../../../core/ole/chart/newer.ts';
import { C } from '../../../core/ole/chart/records.ts';
import { SPLITS } from '../../../core/ole/chart/read.ts';
import type { AxisTarget } from './write-axes.ts';
import { over, PROPERTY_OF, spelled, writeArea, writeLine, writeNewer, writeNode } from './write-looks.ts';
import { writeOwnLook } from './write-newer.ts';
import { writeLegend } from './write-titles.ts';

const stacked = ({ grouping }: Plot): number => (grouping === 'percentStacked' ? 3 : grouping === 'stacked' ? 1 : 0);
const limited = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, Math.round(value)));

const WIDEST = 100;                        // perspective that the records have a place for

type WritePlot = (target: AxisTarget, plot: Plot, chart: Chart) => void;
const writeBar: WritePlot = ({ records }, plot) => {
  const {
    overlap = plot.grouping === 'stacked' || plot.grouping === 'percentStacked' ? 100 : 0, gapWidth = 150, horizontal,
  } = plot;
  records.record(C.Bar,
    (out) => out.u16(limited(-overlap, -100, 100) & 0xffff).u16(limited(gapWidth, 0, 500)).u16((horizontal ? 1 : 0)
      | (stacked(plot) << 1)));
};
const writePie: WritePlot = ({ records }, plot, chart) => {
  const { type, firstAngle = 0, holeSize = 50 } = plot, labels = labelsOf(plot, chart);
  const hasLeaders = !labels.length || labels.some(({ leaderLines }) => leaderLines);
  records.record(C.Pie,
    (out) => out.u16(limited(firstAngle, 0, 360)).u16(type === 'doughnut' ? limited(holeSize, 10, 90) : 0).u16(hasLeaders ? 2 : 0));
};
const labelsOf = (plot: Plot, { series }: Chart): readonly DataLabels[] =>
  [...series.filter((one) => one.plot === plot.id), plot].flatMap(({ labels }) => labels ?? []);
const writeLines: WritePlot = ({ records }, plot) => records.record(C.Line, (out) => out.u16(stacked(plot)));

const WRITERS: Readonly<Partial<Record<Plot['type'], WritePlot>>> = {
  bar: writeBar, pie: writePie, doughnut: writePie, treemap: writePie, sunburst: writePie, line: writeLines, stock: writeLines,
  paretoLine: writeLines,
  area: ({ records }, plot) => records.record(C.Area, (out) => out.u16(stacked(plot))),
  ofPie: ({ records }, { id, second = 'pie', splitBy = 'auto', splitAt = 0, splitPoints = [], secondSize = 75, gapWidth = 100 }, { series }) => {
    const split = SPLITS.indexOf(splitBy as (typeof SPLITS)[number]), at = limited(splitAt, 0, 32767);
    records.record(C.BopPop, (out) => {
      out.u8(second === 'bar' ? 2 : 1).u8(splitBy === 'auto' ? 1 : 0).u16(Math.max(0, split)).u16(splitBy === 'position' ? at : 0)
        .u16(splitBy === 'percent' ? at : 0).u16(limited(secondSize, 5, 200));
      out.u16(limited(gapWidth, 0, 500)).f64(splitBy === 'value' ? splitAt : 0).u16(0);
    });
    if (splitBy !== 'custom') return;
    // One bit for each point and for the slice of the others, which is the lowest of the last byte
    const points = series.map((one) => (one.plot === id ? one.values?.values.length ?? 0 : 0));
    const count = Math.max(0, ...splitPoints.map((point) => point + 1), ...points) + 1, bits = new Uint8Array((count + 7) >> 3);
    bits[bits.length - 1] = 1;
    for (const point of splitPoints) bits[bits.length - 1 - ((count - 1 - point) >> 3)]! |= 1 << ((count - 1 - point) & 7);
    records.record(C.BopPopCustom, (out) => out.u16(count).bytes(bits));
  },
  scatter: ({ records }) => records.record(C.Scatter, (out) => out.u16(100).u16(1).u16(0)),
  bubble: ({ records }, { bubbleScale = 100, sizeRepresents, negativeBubbles }) =>
    records.record(C.Scatter,
      (out) => out.u16(limited(bubbleScale, 0, 300)).u16(sizeRepresents === 'width' ? 2 : 1).u16(1 | (negativeBubbles ? 2 : 0))),
  radar: ({ records }, { radarStyle, axes = [] }, chart) =>
    records.record(radarStyle === 'filled' ? C.RadarArea : C.Radar,
      (out) => out.u16(chart.axes.some(({ id, type, labels }) => axes.includes(id) && type === 'category' && labels === 'none') ? 0 : 1).u16(0)),
  surface: ({ records }, { wireframe }) => records.record(C.Surf, (out) => out.u16(wireframe ? 0 : 1)),
};

// The lines from the labels to the slices look the same in all series, and are only written if they have a look.
const leadersOf = (plot: Plot, chart: Chart): ChartLook | undefined =>
  labelsOf(plot, chart).flatMap(({ leaderLines }) => leaderLines || []).find((look) => Object.keys(look).length);

export function writePlot(target: AxisTarget, plot: Plot, number: number, chart: Chart, withLegend: boolean): void {
  const { records, automatic } = target;
  const { type, varyColors, threeD, grouping, gapDepth = 150, dropLines, highLowLines, seriesLines, upDownBars } = plot;
  const isPie = type === 'pie' || type === 'ofPie', isThick = threeD || type === 'surface';
  const isSideBySide = type === 'bar' && (grouping ?? 'clustered') === 'clustered';
  writeNode(records, C.ChartFormat, (out) => out.zeros(16).u16(varyColors ? 1 : 0).u16(number), (start) => {
    (WRITERS[type] ?? writeBar)(target, plot, chart);
    records.record(C.CrtLink, (out) => out.zeros(10));
    if (isThick) {
      const { rotationX = 15, rotationY = isPie ? 0 : 20, perspective = 30, rightAngles, height, depth = 100 } = chart.view ?? {};
      records.record(C.Chart3d, (out) => {
        out.u16(limited(rotationY, 0, 360)).u16(limited(rotationX, -90, 90) & 0xffff).u16(limited(perspective, 0, WIDEST))
          .u16(limited(height ?? 100, 5, 500)).u16(limited(depth, 1, 2000)).u16(limited(gapDepth, 0, 500));
        out.u16(isPie ? 0 : (rightAngles ? 0 : 1) | (isSideBySide ? 2 : 0) | (height === undefined ? 4 : 0) | 0x10);
      });
    }
    if (withLegend && chart.legend) writeLegend(target, chart.legend);
    if (upDownBars) {
      const { gapWidth = 150, up, down } = upDownBars;
      for (const [look, usual] of [[up, automatic.upBars], [down, automatic.downBars]] as const) {
        writeNode(records, C.DropBar, (out) => out.u16(limited(gapWidth, 0, 500)), (bar) => {
          const all = over(spelled(usual), look);
          writeLine(target, all.line);
          writeArea(target, all.fill)();
          writeOwnLook(target, bar, look);
        });
      }
    }
    const lines = { dropLines, highLowLines, seriesLines, leaderLines: isPie ? leadersOf(plot, chart) : undefined };
    Object.values(lines).forEach((look: ChartLook | undefined, i) => {
      if (!look) return;
      records.record(C.CrtLine, (out) => out.u16(i));
      writeLine(target, over(spelled(automatic.lines), look).line);
    });
    for (const [name, look] of Object.entries(lines)) {
      if (look) writeOwnLook(target, start, look, PLOT_LOOKS[name as keyof typeof lines]);
    }
    // The one above does not count where it is automatic
    const { perspective = 0, height } = chart.view ?? {};
    if (isThick) {
      writeNewer(records, PROPERTY_OF.view, {
        perspective: perspective > WIDEST ? perspective : undefined, automaticHeight: !isPie && height === undefined ? 100 : undefined,
      });
    }
  });
}
