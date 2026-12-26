// The legend: a key and a name for every series, or for every point where these have colors of their own.
import type { ShapeLook } from '../../drawing/model.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { rectPath, type Item, type Rect, type Scene } from '../../paint/scene.ts';
import type { Legend, PlotType, Series } from '../model.ts';
import { categoryText, isStackedPlot, nameOf, type PlotView, type SeriesView } from './data.ts';
import { largest } from '../scale.ts';
import { placeInOrder, type ChartElement } from './elements.ts';
import { combine, draw, segment, tagged, together, type Kit } from './look.ts';
import { topLooks } from './hierarchy.ts';
import { stepOf, STEP_COLORS, STEPS } from './newer.ts';
import { drawMarker, fillLook, isVaried, lineLook, markerOf } from './series-look.ts';
import { fontOf, layoutLabel, lineHeight, textWidth, type Label } from './text.ts';
import { bandsOf } from './surface.ts';
import { trendlineName } from './trend.ts';

export interface LegendEntryView {
  readonly text: string;
  readonly key: (box: Rect) => readonly Item[]; // draws into the box
  readonly lineWidth?: number;             // where the key is a line
  readonly dashed?: boolean;
  readonly plot?: string;                  // that it lists something of; none for trendlines
}

export const inOrder = (plots: readonly PlotView[]): PlotView[] => plots.toSorted((a, b) => placeInOrder(a.plot.type) - placeInOrder(b.plot.type));

const LINES: ReadonlySet<PlotType> = new Set<PlotType>(['line', 'scatter', 'radar', 'stock', 'paretoLine']);

function seriesKey(view: SeriesView, point: number | undefined, kit: Kit): Pick<LegendEntryView, 'key' | 'lineWidth'> {
  const { plot } = view.plot;
  if (!LINES.has(plot.type) || plot.threeD || (plot.type === 'radar' && plot.radarStyle === 'filled')) {
    return { key: (box) => draw(kit, rectPath(box), withoutEffects(fillLook(view, point, kit)), { box }) };
  }
  const line = lineLook(view, point, kit), marker = markerOf(view, point, kit), lineSeen = line.line?.fill?.type !== 'none';
  return {
    ...(lineSeen && { lineWidth: widthOf(line) }), ...(isDashed(line) && { dashed: true }),
    key: (box) => {
      const y = box.y + box.height / 2;
      return [
        ...(lineSeen ? draw(kit, segment(box.x, y, box.x + box.width, y), line, { fill: false }) : []),
        ...(marker ? drawMarker(kit, kit.auto.measures.markersInKeys === 'even' ? { ...marker, size: box.height } : marker, box.x + box.width / 2, y) : []),
      ];
    },
  };
}

const isDashed = ({ line }: ShapeLook): boolean => line?.dash !== undefined && line.dash !== 'solid';
const widthOf = ({ line }: ShapeLook): number => line?.width ?? 0.75;

const withoutEffects = ({ fill, line, style }: ShapeLook): ShapeLook => ({
  ...(fill && { fill }), ...(line && { line }), ...(style && { style: { ...(style.fill && { fill: style.fill }), ...(style.line && { line: style.line }) } }),
});

const filled = (text: string, look: ShapeLook, kit: Kit): LegendEntryView => ({ text, key: (box) => draw(kit, rectPath(box), withoutEffects(look), { box }) });
const lined = (text: string, look: ShapeLook, kit: Kit): LegendEntryView => ({ text, lineWidth: widthOf(look), ...(isDashed(look) && { dashed: true }), key: ({ x, y, width, height }) => draw(kit, segment(x, y + height / 2, x + width, y + height / 2), look, { fill: false }) });

const branchEntries = ({ series: [view] }: PlotView, kit: Kit): LegendEntryView[] => (view ? topLooks(view, kit).map(({ name, look }) => filled(name, look, kit)) : []);

// The names that a map has colors for, instead of amounts
export const groupsOf = ({ regions }: Series): string[] => [...new Set(regions?.colorNames?.values.flatMap((name) => (name === null ? [] : [String(name)])))];

// Plots that do not list their series.
const LISTED: Readonly<Partial<Record<PlotType, (plot: PlotView, kit: Kit) => readonly LegendEntryView[]>>> = {
  surface: (plot, kit) => bandsOf(plot, kit).map(({ name, look, line }) => filled(name, plot.plot.wireframe ? { ...line, fill: { type: 'none' } } : look, kit)),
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
    if (listed) for (const entry of listed) entries.push({ ...entry, plot: id });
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

// Listed from top to bottom, series that pile up are shown the way they do. Bars that lie side by side have the last on top,
// which Office tells in a row, too.
const isLastOnTop = ({ plot, categoryAxis }: PlotView): boolean => plot.type === 'bar' && plot.horizontal === true && !isStackedPlot(plot) && !categoryAxis?.reversed;
const isUpsideDown = (view: PlotView): boolean => isLastOnTop(view) || view.plot.type === 'surface' || (isStackedPlot(view.plot) && !(view.plot.type === 'bar' && view.plot.horizontal));

export function asTheyLie(entries: readonly Entry[], plots: readonly PlotView[], beside = true): readonly Entry[] {
  const turned = new Set<string | undefined>(plots.filter(beside ? isUpsideDown : isLastOnTop).map(({ plot }) => plot.id));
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

const lineUnit = (width: number): number => 5.25 + 3 * width; // thick lines are longer: they are 1.6 of these, 2 with the room around them
const LEAST_PADDING = 1.5;                 // at the sides of a legend beside the plot
const CLOSER = 1.5;                        // a legend of several rows above or below the plot is less high by so much than its rows
const NEARLY = 1.3;                        // a word that is too long by less sticks out rather than being broken
const CROWDED = 1.05;                      // and a row in a box moves together rather than losing an entry

export interface Entry {
  readonly label: Label;
  readonly view: LegendEntryView;
  readonly place: number;
}

// `most` is the room there is. A legend with a size of its own is laid out to fill it.
export function layoutLegend(legend: Legend, plots: readonly PlotView[], all: readonly LegendEntryView[], most: { readonly width: number; readonly height: number }, fixed: boolean, kit: Kit): LegendBox | undefined {
  const { keyLead, key, keyGap, rowGap, betweenEntries } = kit.auto.measures, base = fontOf(kit.font, kit.auto.fonts.legend, legend.font), beside = legend.position !== 'top' && legend.position !== 'bottom';
  const shown = all.map((view, place) => ({ view, place })).filter(({ place }) => !legend.entries?.[place]?.hidden);
  if (!shown.length) return undefined;
  const line = lineHeight(base, kit.environment), thickest = Math.max(...shown.map(({ view }) => view.lineWidth ?? -1)), unit = thickest < 0 ? undefined : lineUnit(thickest);
  const keyRoom = unit ? 2 * unit : (keyLead + key + keyGap) * line, keyWidth = unit ? 1.6 * unit : key * line, keyAt = unit ? 0.2 * unit : keyLead * line;
  const texts = shown.map(({ view, place }) => ({ view, place, font: fontOf(base, legend.entries?.[place]?.font) }));
  const room = Math.max(most.width - keyRoom - (beside || fixed ? 2 * LEAST_PADDING : 0), line);
  const word = largest(texts.flatMap(({ view, font }) => view.text.split(/\s+/).map((part) => textWidth(part, font, kit.environment)))), widest = word > room && word < room * NEARLY ? word : room;
  const listed = texts.map(({ view, place, font }): Entry => ({ view, place, label: layoutLabel(view.text, font, kit.environment, { width: widest, align: 'left' }) }));
  const entries = asTheyLie(listed, plots, beside);

  const entryWidth = ({ label }: Entry): number => keyRoom + label.width, cell = largest(entries.map(entryWidth)), sum = entries.reduce((total, entry) => total + entryWidth(entry), 0);
  const between = betweenEntries === 'even' ? 0 : betweenEntries, tallest = Math.max(line, largest(entries.map(({ label }) => label.height)));
  // One row if they fit, and otherwise as few as will do, with columns of the same width. Beside the plot they are in one
  // column, unless a box was drawn for them that has room for more. A box that only has room for one row has them in one.
  const across = Math.min(entries.length, Math.max(1, Math.floor((most.width + between) / (cell + between)))), least = Math.ceil(entries.length / across);
  const single = fixed ? least * tallest > most.height + 0.5 && sum + (entries.length - 1) * between <= most.width * CROWDED
    : !beside && sum + (entries.length - 1) * between <= most.width;
  const columns = single ? entries.length : beside && !fixed ? 1 : Math.ceil(entries.length / least), rows = Math.ceil(entries.length / columns);
  const closer = beside || fixed || rows === 1 ? 0 : CLOSER;
  const pitch = Math.max(fixed ? most.height / rows : Math.min(tallest + rowGap, most.height / rows), tallest);
  const kept = pitch * rows > most.height + 0.5 ? entries.slice(0, Math.max(1, Math.floor(most.height / pitch)) * columns) : entries;
  const gap = !single ? between : betweenEntries === 'even' ? Math.min(sum / 5, most.width - sum) / (entries.length + 1) : between;
  const edge = single && betweenEntries === 'even' ? gap : betweenEntries === 'even' && !beside ? 0 : 2 * LEAST_PADDING;
  const lead = beside && !fixed ? LEAST_PADDING : edge; // what is left beside the plot is behind the names
  const total = { width: 2 * edge + (single ? sum : columns * cell) + (columns - 1) * gap, height: Math.ceil(kept.length / columns) * pitch - closer };

  return {
    ...total,
    paint: (box) => {
      const inCells = fixed && !single, step = inCells ? box.width / columns : cell + gap, start = inCells ? box.x + (step - cell) / 2 : box.x + (box.width - total.width) / 2 + lead, top = box.y + (box.height - total.height - closer) / 2;
      let x = start;
      const items = kept.flatMap((entry, i): Item[] => {
        if (!single) x = start + (i % columns) * step;
        const middle = top + (Math.floor(i / columns) + 0.5) * pitch, high = key * line;
        const source: ChartElement = { element: 'legendEntry', entry: entry.place };
        const drawn = [
          ...entry.view.key({ x: x + keyAt, y: middle - high / 2, width: keyWidth, height: high }),
          ...entry.label.paint(x + keyRoom, middle - entry.label.height / 2),
        ];
        if (single) x += entryWidth(entry) + gap;
        return tagged(drawn, source);
      });
      return [together([...draw(kit, rectPath(box), combine({}, legend), { box }), ...items], { element: 'legend' })];
    },
  };
}
