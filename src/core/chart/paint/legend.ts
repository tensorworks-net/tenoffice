// The legend: a key and a name for every series, or for every point where these have colors of their own.
import type { ShapeLook } from '../../drawing/model.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { rectPath, type Item, type Rect, type Scene } from '../../paint/scene.ts';
import type { Legend, PlotType } from '../model.ts';
import { categoryText, isStackedPlot, nameOf, type PlotView, type SeriesView } from './data.ts';
import { rangeOf } from '../scale.ts';
import type { ChartElement } from './elements.ts';
import { combine, draw, segment, tagged, together, type Kit } from './look.ts';
import { topLooks } from './hierarchy.ts';
import { stepOf, STEP_COLORS, STEPS } from './newer.ts';
import { groupsOf } from './regions.ts';
import { drawMarker, fillLook, isVaried, lineLook, markerOf } from './series-look.ts';
import { fontOf, layoutLabel, lineHeight, textWidth, type Label } from './text.ts';
import { bandsOf } from './surface.ts';
import { trendlineName } from './trend.ts';

export interface LegendEntryView {
  readonly text: string;
  readonly key: (box: Rect) => readonly Item[]; // draws into the box
  readonly keyShape: 'square' | 'line' | 'marker';
  readonly plot?: string;                  // that it lists something of; none for trendlines
}

// In which plots are drawn and listed: what covers most is behind.
const ORDER: Readonly<Partial<Record<PlotType, number>>> = { area: 0, surface: 0, bar: 1, histogram: 1, waterfall: 1, line: 2, stock: 2, paretoLine: 2, scatter: 3, bubble: 3 };
export const inOrder = (plots: readonly PlotView[]): PlotView[] => plots.toSorted((a, b) => (ORDER[a.plot.type] ?? 1) - (ORDER[b.plot.type] ?? 1));

const LINES: ReadonlySet<PlotType> = new Set<PlotType>(['line', 'scatter', 'radar', 'stock', 'paretoLine']);

function seriesKey(view: SeriesView, point: number | undefined, kit: Kit): Pick<LegendEntryView, 'key' | 'keyShape'> {
  const { plot } = view.plot;
  if (!LINES.has(plot.type) || plot.threeD || (plot.type === 'radar' && plot.radarStyle === 'filled')) {
    return { keyShape: 'square', key: (box) => draw(kit, rectPath(box), withoutEffects(fillLook(view, point, kit)), { box }) };
  }
  const line = lineLook(view, point, kit), marker = markerOf(view, point, kit), lineSeen = line.line?.fill?.type !== 'none';
  return {
    keyShape: lineSeen ? 'line' : 'marker',
    key: (box) => {
      const y = box.y + box.height / 2;
      return [
        ...(lineSeen ? draw(kit, segment(box.x, y, box.x + box.width, y), line, { fill: false }) : []),
        ...(marker ? drawMarker(kit, marker, box.x + box.width / 2, y) : []),
      ];
    },
  };
}

const withoutEffects = ({ fill, line, style }: ShapeLook): ShapeLook => ({
  ...(fill && { fill }), ...(line && { line }), ...(style && { style: { ...(style.fill && { fill: style.fill }), ...(style.line && { line: style.line }) } }),
});

const filled = (text: string, look: ShapeLook, kit: Kit): LegendEntryView => ({ text, keyShape: 'square', key: (box) => draw(kit, rectPath(box), withoutEffects(look), { box }) });
const lined = (text: string, look: ShapeLook, kit: Kit): LegendEntryView => ({ text, keyShape: 'line', key: ({ x, y, width, height }) => draw(kit, segment(x, y + height / 2, x + width, y + height / 2), look, { fill: false }) });

const branchEntries = ({ series: [view] }: PlotView, kit: Kit): LegendEntryView[] => (view ? topLooks(view, kit).map(({ name, look }) => filled(name, look, kit)) : []);

// Plots that do not list their series.
const LISTED: Readonly<Partial<Record<PlotType, (plot: PlotView, kit: Kit) => readonly LegendEntryView[]>>> = {
  surface: (plot, kit) => bandsOf(plot, kit).map(({ name, look, line }) => (plot.plot.wireframe ? lined(name, line, kit) : filled(name, look, kit))),
  waterfall: ({ series: [view] }, kit) => STEPS.map((name, i) => { // as the first of their kind look
    const point = view?.points.find(({ index }) => stepOf(view.series, index) === i);
    return filled(name, view && point ? fillLook(view, point.index, kit) : kit.auto.filled(i, STEP_COLORS), kit);
  }),
  treemap: branchEntries,
  sunburst: branchEntries,
  map: ({ series: [view] }, kit) => (view ? groupsOf(view.series) : []).map((name, i, all) => filled(name, kit.auto.filled(i, all.length), kit)),
  paretoLine: () => [],
};

// All entries, in the order they are counted in.
export function legendEntries(plots: readonly PlotView[], kit: Kit): LegendEntryView[] {
  const entries: LegendEntryView[] = [], lines: LegendEntryView[] = [];
  for (const plot of inOrder(plots)) {
    const { id } = plot.plot, listed = LISTED[plot.plot.type]?.(plot, kit);
    if (listed) entries.push(...listed.map((entry) => ({ ...entry, plot: id })));
    else if (isVaried(plot)) {
      const [view] = plot.series;
      for (let i = 0; view && i < plot.categories.count; i++) entries.push({ text: categoryText(plot.categories, i, undefined, kit.environment, kit.chart.date1904), plot: id, ...seriesKey(view, i, kit) });
    } else {
      for (const view of plot.series) {
        entries.push({ text: nameOf(view.series), plot: id, ...seriesKey(view, undefined, kit) });
        for (const line of view.series.trendlines ?? []) lines.push(lined(trendlineName(line, nameOf(view.series)), combine(kit.auto.lines, line), kit));
      }
    }
  }
  return [...entries, ...lines];
}

// Listed from top to bottom, series that pile up are shown the way they do.
const isUpsideDown = ({ plot, categoryAxis }: PlotView): boolean => plot.type === 'surface' || (plot.type === 'bar' && plot.horizontal ? !isStackedPlot(plot) && !categoryAxis?.reversed : isStackedPlot(plot));

function asTheyLie(entries: readonly Entry[], plots: readonly PlotView[]): readonly Entry[] {
  const turned = new Set<string | undefined>(plots.filter(isUpsideDown).map(({ plot }) => plot.id));
  if (!turned.size) return entries;
  return [...new Set(entries.map(({ view }) => view.plot))].flatMap((plot) => {
    const own = entries.filter(({ view }) => view.plot === plot);
    return turned.has(plot) ? own.toReversed() : own;
  });
}

export interface LegendBox {
  readonly width: number;
  readonly height: number;
  paint(box: Rect): Scene;
}

const PADDING = 6, LEAST_PADDING = 1.5;    // the latter where a legend's own size leaves no more
const LINE_KEY = 2.2;                      // as a multiple of the size of the letters
const NEARLY = 1.3;                        // a word that is too long by less sticks out rather than being broken
const APART = 0.66;                        // of a line's height, between entries

interface Entry {
  readonly label: Label;
  readonly view: LegendEntryView;
  readonly place: number;
  readonly size: number;                   // of its letters
}

const largest = (numbers: readonly number[]): number => rangeOf(numbers)?.max ?? 0;

// `most` is the room there is. A legend with a size of its own is laid out to fill it.
export function layoutLegend(legend: Legend, plots: readonly PlotView[], all: readonly LegendEntryView[], most: { readonly width: number; readonly height: number }, fixed: boolean, kit: Kit): LegendBox | undefined {
  const { key: square, keyGap, betweenEntries: between } = kit.auto.measures, base = fontOf(kit.font, kit.auto.fonts.legend, legend.font), beside = legend.position !== 'top' && legend.position !== 'bottom';
  const shown = all.map((view, place) => ({ view, place })).filter(({ place }) => !legend.entries?.[place]?.hidden);
  if (!shown.length) return undefined;
  const shapes = new Set(shown.map(({ view }) => view.keyShape)), size = base.size ?? 10;
  const keyWidth = size * (shapes.has('line') ? LINE_KEY : shapes.has('marker') ? 0.9 : square), gap = shapes.has('line') ? 1 : size * keyGap;
  const texts = shown.map(({ view, place }) => ({ view, place, font: fontOf(base, legend.entries?.[place]?.font) }));
  const longest = (split: (text: string) => string[]): number =>
    largest(texts.flatMap(({ view, font }) => split(view.text).map((part) => textWidth(part, font, kit.environment))));
  const free = most.width - keyWidth - gap, padding = fixed ? Math.min(Math.max((free - longest((text) => [text])) / 2, LEAST_PADDING), PADDING) : PADDING;
  const room = Math.max(free - 2 * padding, size), word = longest((text) => text.split(/\s+/)), widest = word > room && word < room * NEARLY ? word : room;
  const listed = texts.map(({ view, place, font }): Entry => ({ view, place, label: layoutLabel(view.text, font, kit.environment, { width: widest, align: 'left' }), size: font.size ?? size }));
  const entries = beside ? asTheyLie(listed, plots) : listed;

  const line = lineHeight(base, kit.environment), entryWidth = (entry: Entry): number => keyWidth + gap + entry.label.width;
  const cell = largest(entries.map(entryWidth)), tallest = Math.max(line, largest(entries.map(({ label }) => label.height)));
  const inner = { width: most.width - 2 * padding, height: most.height };
  const inOneRow = entries.reduce((sum, entry) => sum + entryWidth(entry) + between, -between);
  const single = !beside && inOneRow <= inner.width;
  const across = Math.max(1, Math.floor((inner.width + between) / (cell + between)));
  // Beside the plot they are in one column, unless a wide box was drawn for them; below it in as few rows as will do.
  const columns = single ? entries.length : beside ? (fixed ? Math.min(across, Math.ceil(entries.length / Math.max(1, Math.floor(inner.height / tallest)))) : 1) : Math.min(across, entries.length);
  const rows = Math.ceil(entries.length / columns), usual = tallest + APART * line;
  const pitch = Math.max(fixed && beside ? Math.min(inner.height / rows, usual * 1.6) : Math.min(usual, inner.height / rows), tallest);
  const kept = pitch * rows > inner.height + 0.5 ? entries.slice(0, Math.max(1, Math.floor(inner.height / pitch)) * columns) : entries;
  const total = { width: 2 * padding + (single ? inOneRow : columns * (cell + between) - between), height: Math.ceil(kept.length / columns) * pitch };

  return {
    ...total,
    paint: (box) => {
      const left = box.x + padding + Math.max(0, (box.width - total.width) / 2), top = box.y + (box.height - total.height) / 2;
      let x = left;
      const items = kept.flatMap((entry, i): Item[] => {
        if (!single) x = left + (i % columns) * (cell + between);
        const middle = top + (Math.floor(i / columns) + 0.5) * pitch, high = entry.size * square;
        const source: ChartElement = { element: 'legendEntry', entry: entry.place };
        const drawn = [
          ...entry.view.key({ x, y: middle - high / 2, width: keyWidth, height: high }),
          ...entry.label.paint(x + keyWidth + gap, middle - entry.label.height / 2),
        ];
        if (single) x += entryWidth(entry) + between;
        return tagged(drawn, source);
      });
      return [together([...draw(kit, rectPath(box), combine({}, legend), { box }), ...items], { element: 'legend' })];
    },
  };
}
