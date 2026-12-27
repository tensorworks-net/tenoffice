// A chart from its records (MS-XLS 2.1.7.20.1) to our model: groups of axes, each with plots, and series that name the
// plot they are drawn in.
import { withoutSizes } from '../../chart/bubble-sizes.ts';
import type { Axis, Chart, ChartData, ChartLook, ChartTitle, DataLabels, DataValue, Plot, Series } from '../../chart/model.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { ArtHost } from '../art/index.ts';
import type { Reader } from '../biff/bytes.ts';
import { cellError, fromRk } from '../biff/values.ts';
import { RECORD, type Records } from '../biff/records.ts';
import type { Biff, TextFormat } from '../biff/text.ts';
import { inShares, isBetween, readAxis, readCrossing, type AxisNeeds } from './axes.ts';
import { bandsOf, isLine, spellOut } from './automatic.ts';
import { BOX, PARTS, placeAt, readLine, readLook, readPlotLayout, THIN, type FontList, type Place } from './looks.ts';
import type { PlotSpace } from './moves.ts';
import { newerLook, newerProperties, newerText, piecesOf, PLOT_LOOKS, PROPERTIES } from './newer.ts';
import {
  allInside, C, CATEGORY_AXIS, ChartTree, inside, POINTS, SERIES_AXIS, TITLE, UNITS, VALUE_AXIS, type Node,
} from './records.ts';
import { isAreaPlot, readSeries, readShape, WHOLE, withoutMarkers, type SeriesParts } from './series.ts';
import { fontOf, readLabel, readLegend, readTitle, readTrendLabel, withRoomForLegend, type TextNeeds } from './titles.ts';

// The version of the format that the records are of, and how text is written in it.
interface Context { readonly biff: Biff; readonly text: TextFormat }

export interface ChartNeeds {
  readonly font: FontList;
  readonly code: (id: number) => string | undefined;           // of a number format
  readonly art: Pick<ArtHost, 'pictures' | 'scheme'>;
  readonly formula: (tokens: Reader, size: number) => string;  // that data comes from
  readonly cells?: (formula: string) => number;                // how many it refers to, for a chart without values
  readonly formatOf?: (formula: string) => string | undefined; // of the numbers there, where the cells are at hand
  // The data of a chart of Microsoft Graph, which names a row or a column of its own sheet by the number alone.
  readonly sheet?: (of: number, at: number) => ChartData | undefined;
  readonly window?: TextNeeds['window'];
  readonly isNewer?: boolean;                                  // whether Excel 2007 or later saved it last
}

// With its size in points, as it says itself.
export interface SizedChart {
  readonly chart: Chart;
  readonly x?: number;                     // used on a chart sheet only
  readonly y?: number;
  readonly width: number;
  readonly height: number;
}

export class ChartReader {
  readonly #tree = new ChartTree();
  readonly #context: Context;
  readonly #needs: ChartNeeds;
  readonly #cache = new Map<string, DataValue[]>();            // by kind and series
  #kind = 0;                                                   // of the cells that come

  constructor(context: Context, needs: ChartNeeds) {
    this.#context = context;
    this.#needs = needs;
  }

  // Takes the record if it is part of the chart itself, or of the values it was drawn from.
  read(records: Records): boolean {
    if (records.type === C.SIIndex && records.end - records.at >= 2) this.#kind = records.view.getUint16(records.at, true);
    if (this.#tree.read(records)) return true;
    const value = this.#kind ? readValue(records, this.#context) : undefined;
    if (value === undefined) return false;
    const row = records.view.getUint16(records.at, true), column = records.view.getUint16(records.at + 2, true);
    const key = `${this.#kind} ${column}`;
    if (!this.#cache.has(key)) this.#cache.set(key, []);
    const list = this.#cache.get(key)!;
    if (row <= MOST_POINTS) {
      while (list.length < row) list.push(null);
      list[row] = value;
    }
    return true;
  }

  finish(): SizedChart | undefined {
    const root = inside(this.#tree.root, C.Chart), size = root?.data();
    if (!root || !size) return undefined;
    const x = size.i32() / 65_536, y = size.i32() / 65_536;
    const [width, height] = [size.i32() / 65_536, size.i32() / 65_536];
    const chart = toChart(this.#tree.root, root, this.#context, this.#needs, (kind, series) => this.#cache.get(`${kind} ${series}`) ?? []);
    return { chart: this.#needs.isNewer ? chart : withRoomForLegend(chart, height), ...(x && { x }), ...(y && { y }), width, height };
  }
}
const MOST_POINTS = 65_535;

function readValue(records: Records, context: Context): DataValue | undefined {
  const { type, view, at, end } = records, data = at + 6;      // behind the row, the column and the format
  if (end <= data) return type === RECORD.Blank ? null : undefined;
  switch (type) {
    case RECORD.Number: return view.getFloat64(data, true);
    case RECORD.RK: return fromRk(view.getInt32(data, true));
    case RECORD.Label: return context.text.long(records.reader().skip(6));
    case RECORD.BoolErr: return view.getUint8(data + 1) ? cellError(view.getUint8(data)).error : view.getUint8(data);
    default: return undefined;
  }
}

function toChart(
  whole: Node, root: Node, context: Context, { font, code, art, formula, formatOf: formatAt, sheet, window, isNewer, cells = () => 0 }: ChartNeeds,
  cache: (kind: number, series: number) => readonly DataValue[],
): Chart {
  const formatOf = (node: Node): string | undefined => {
    const reader = node.data().skip(2);
    return reader.u16() & 1 ? code(reader.u16()) : undefined;
  };
  const data = (node: Node): ChartData | undefined => {
    const reader = node.data(), of = reader.u8(), kind = reader.u8(), number = node.data().skip(4).u16();
    const size = reader.skip(4).u16(), own = kind ? sheet?.(of, size) : undefined, text = !own && kind === LINKED && size ? formula(reader, size) : '';
    const format = (text && formatAt?.(text)) || (number ? code(number) : undefined); // what the chart says of its cells may be long ago
    if (own) return { ...(format && { format }), ...own };
    return text ? { formula: text.replace(/^\((.*)\)$/, '$1'), values: [], ...(format && { format }) } : undefined;
  };
  const groups = allInside(root, C.AxisParent), placed = placeOf(groups[0]);
  // Series number the formats of plots as they are in the file.
  const formats = groups.flatMap((group) => allInside(group, C.ChartFormat));
  const has = (...types: readonly number[]): boolean => formats.some((format) => types.some((type) => inside(format, type)));
  const within = innerOf(groups[0]), { width, height } = within ?? placed ?? {};
  const space: PlotSpace | undefined = width && height && !has(C.BopPop) ? {
    width, height, kind: has(C.Pie) ? 'pie' : has(C.Radar, C.RadarArea) ? 'radar' : formats.some(isHorizontal) ? 'lying' : 'upright',
  } : undefined;
  const newer = isNewer ? piecesOf() : undefined;
  const needs: TextNeeds & AxisNeeds = {
    biff: context.biff, font, art, color: (index) => window?.(index) ?? art.scheme(index), text: context.text, data, code, ...(window && { window }), newer,
    ...(space && { space }),
  };
  // What a text without a font of its own has: one for the title and the legend, one for all that is around the plots.
  const usualFont = (of: number): CharacterProps | undefined => {
    for (const { children } of [root, ...formats]) {
      const at = children.findIndex((node) => node.type === C.DefaultText && node.data().u16() === of), text = children[at + 1];
      if (at >= 0 && text?.type === C.Text) return fontOf(text, needs);
    }
    return undefined;
  };
  const said = newerText(root, newer), ofPlots = usualFont(OF_PLOTS), textFont = said ? said.font : usualFont(OF_CHART) ?? ofPlots ?? (isNewer ? undefined : font(0));
  const around = { ...needs, ...(!isSame(ofPlots, textFont) && { usualFont: ofPlots }) };
  // Titles are not larger than other text by themselves, nor bold.
  const titled = { ...needs, ...(!said && textFont && { usualFont: textFont }) }, ofAxes = { ...titled, ...(!said && ofPlots && { usualFont: ofPlots }) };
  const axes: Axis[] = [], plots: { plot: Plot; position: number; node: Node }[] = [], titles = new Map<number, ChartTitle>();
  let legend: Node | undefined, view: Partial<Chart> = {}, walls: Partial<Chart> = {};

  groups.forEach((group, i) => {
    const nodes = allInside(group, C.Axis), kinds = nodes.map((node) => node.data().u16());
    const ids = kinds.map((kind) => String(i * 3 + kind + 1)), isPrimary = i === 0;
    const [first, second] = [nodes.find((_, at) => kinds[at] === 0), nodes.find((_, at) => kinds[at] === 1)];
    const texts = new Map(allInside(group, C.Text).map((text) => [inside(text, C.ObjectLink)?.data().u16() ?? 0, text]));
    const own = allInside(group, C.ChartFormat), horizontal = own.some(isHorizontal);
    // The names around a radar are shown or not whatever their axis says.
    const rim = own.map((format) => inside(format, C.Radar) ?? inside(format, C.RadarArea)).find((one) => one);
    nodes.forEach((node, at) => {
      const { axis, wall } = readAxis(node, ids[at]!, around), kind = kinds[at];
      const title = texts.get(kind === 1 ? VALUE_AXIS : kind === 0 ? CATEGORY_AXIS : SERIES_AXIS);
      const text = title && level(readTitle(title, isPrimary || !space ? ofAxes : { ...ofAxes, space: { ...space, isFar: true } }));
      const other = kind === 1 ? first : second, crosses = other && ids[nodes.indexOf(other)], crossesAt = readCrossing(other, isNewer);
      const isUp = (kind === 1) !== horizontal;
      const units = texts.get(UNITS) ?? inside(node, C.Text);
      const label = units && axis.displayUnits?.label ? readTitle(units, around) : undefined;
      axes.push({
        ...axis, ...(kind === 0 && rim && { labels: rim.data().u16() & 1 ? 'nextTo' : 'none' }), ...(crosses && { crosses }), ...(crosses && crossesAt !== 'auto' && { crossesAt }),
        position: isUp ? (isPrimary ? 'left' : 'right') : isPrimary ? 'bottom' : 'top',
        ...(text && { title: text }), ...(kind === 1 && first && { betweenCategories: isBetween(first) }),
        ...(label && axis.displayUnits && { displayUnits: { ...axis.displayUnits, label } }),
      });
      if (wall) {
        walls = kind === 0 ? { ...walls, sideWall: wall, backWall: wall } : kind === 1 ? { ...walls, floor: wall } : walls;
      }
    });
    if (kinds.length < 2
      && allInside(group, C.ChartFormat).some((format) => !inside(format, C.Pie) && !inside(format, C.BopPop))) {
      for (const kind of [0, 1] as const) { // what is deleted still has a scale
        if (kinds.includes(kind)) continue;
        const [id, crosses] = [kind, 1 - kind].map((one) => String(i * 3 + one + 1)) as [string, string];
        ids.splice(kind, 0, id);
        axes.push({
          id, type: kind ? 'value' : 'category', hidden: true, crosses,
          position: (kind === 1) !== horizontal ? (isPrimary ? 'left' : 'right') : isPrimary ? 'bottom' : 'top',
        });
      }
    }
    for (const format of allInside(group, C.ChartFormat)) {
      const found = readPlot(format, `plot${plots.length + 1}`, ids, needs);
      if (!found) continue;
      plots.push({ plot: found, position: allInside(group, C.ChartFormat).indexOf(format) + plots.length, node: format });
      legend ??= inside(format, C.Legend);
      const third = inside(format, C.Chart3d);
      if (third) view = { view: readView(third, context.biff, newer && newerProperties(format, newer)) };
    }
  });
  walls = view.view ? walls : {};

  const found = readSeries(allInside(root, C.Series), formats, around, cache);
  const lengthOf = (data: ChartData | undefined): number => data?.values.length || (data?.formula ? cells(data.formula) : 0);
  const plotOf = ({ group }: SeriesParts): Plot | undefined =>
    (plots.find(({ node }) => node === formats[group]) ?? plots[0])?.plot;
  const slices = new Map(space?.kind === 'pie' ? found.map((one) => [one.position, anglesOf(one.series.values, plotOf(one)?.firstAngle)]) : []);
  const angle = (series: number, point: number): number | undefined => slices.get(series)?.[point];
  const texts = allInside(root, C.Text), areas = new Set(found.flatMap(({ position, group }) => (isAreaPlot(formats[group]) ? [position] : [])));
  const labels = readLabels(texts, { ...around, angle }, formatOf, areas);
  const series = found.flatMap((one): Series[] => {
    const plot = plotOf(one);
    if (!plot) return [];
    const own = labels.get(one.position);
    const known = isLine(plot) ? one.series : withoutMarkers(one.series);
    const { points: looks, labels: attached, ...rest } = one.isNewer ? known : spellOut(known, plot,
      found.filter(({ group }) => group === one.group).length, lengthOf(one.series.values), around.color);
    const points = Object.entries(looks ?? {}).filter(([, look]) => Object.keys(look).length);
    const all: DataLabels | undefined = own ? { ...attached, ...own } : attached, trends = rest.trendlines?.map((line, i) => {
      const text = texts.find((label) => isOfSeries(label, one.trends[i]!));
      if (!text) return line;
      const label = readTrendLabel(text, around, formatOf), { showEquation: _, showRSquared: _also, ...bare } = line;
      return label ? { ...line, label } : bare;
    });
    const format = formats[one.group], leaders = format && linesOf(format, needs).leaderLines;
    const leads = leaders || ((inside(format, C.Pie)?.data().skip(4).u16() ?? 0) & LEADER_LINES) !== 0;
    return [{
      ...withoutSizes(rest), plot: plot.id, ...(points.length && { points: Object.fromEntries(points) }), ...(trends && { trendlines: trends }),
      ...(all && { labels: { ...all, ...(leads && { leaderLines: leaders ?? {} }) } }),
    }];
  });
  for (const text of texts) {
    const link = inside(text, C.ObjectLink)?.data().u16(), title = link === TITLE ? readTitle(text, titled) : undefined;
    if (title) titles.set(TITLE, title);
  }

  const shared = new Set(plots.flatMap(({ plot }) => (plot.grouping === 'percentStacked' ? plot.axes ?? [] : [])));
  const settings = inside(root, C.ShtProps)?.data(), flags = settings?.u16() ?? 0;
  const blanks = (['gap', 'zero', 'span'] as const)[settings?.u8() ?? 0];
  const table = inside(root, C.Dat);
  const frame = groups[0] && inside(groups[0], C.PlotArea) ? afterPlotArea(groups[0]) : undefined;
  const plotLook = frame ? readLook(frame, needs, BOX) : plots.some(({ plot }) => plot.axes) ? NO_BOX : undefined;
  const isPlaced = context.biff < 8 || (flags & 0x10) !== 0;
  // With depth, that is the place of all there is on the axes.
  const stored = within && (view.view && !has(C.Pie) ? within : { ...within, inner: true }), title = titles.get(TITLE);
  const { layout } = (isNewer ? readPlotLayout(root) : stored && { layout: stored }) ?? { layout: isPlaced ? placed : undefined };
  const outer = inside(root, C.Frame), look = outer ? readLook(outer, needs, BOX) : NO_BOX;
  const style = newer && (newerProperties(root, newer).get(PROPERTIES.style) ?? newerProperties(whole, newer).get(PROPERTIES.style));
  return {
    ...(style && { style }), plots: plots.map(({ plot }) => plot), series, axes: view.view || plots.some(({ plot }) => plot.axes) ? axes.map((axis) => (shared.has(axis.id) ? inShares(axis) : axis)) : [], area: look,
    ...((plotLook || layout) && { plotArea: { ...plotLook, ...(layout && { layout }) } }),
    ...(title ? { title } : { noAutoTitle: true }),
    ...(legend && { legend: { ...readLegend(legend, needs), ...entriesOf(allInside(root, C.Series), needs) } }),
    ...(table && { dataTable: readTable(table, around) }), ...view, ...walls, blanks: blanks ?? 'gap',
    ...(!(flags & 2) && { visibleOnly: false }), ...(textFont && { font: { ...textFont } as Chart['font'] & object }),
  };
}
export const LINKED = 2;
const OF_CHART = 2, OF_PLOTS = 3;          // what a DefaultText is for
const LEADER_LINES = 2;                    // of a pie
const isSame = (a: CharacterProps | undefined, b: CharacterProps | undefined): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const isHorizontal = (format: Node): boolean => {
  const bar = inside(format, C.Bar);
  return bar !== undefined && (bar.data().skip(4).u16() & 1) !== 0;
};
// which is not what "automatic" means today
const level = (title: ChartTitle | undefined): ChartTitle | undefined =>
  title && { ...title, body: title.body ?? { rotation: 0 } };

const BLACK_BOX: ChartLook = { fill: { type: 'solid', color: { rgb: '000000' } }, line: THIN };
export const NO_BOX: ChartLook =       // in Excel 5 the object that a chart is on a sheet says it instead
  { fill: { type: 'none' }, line: { fill: { type: 'none' } } };

const afterPlotArea = (group: Node): Node | undefined => {
  const at = group.children.findIndex(({ type }) => type === C.PlotArea);
  return group.children.slice(at).find(({ type }) => type === C.Frame);
};

// Where the inside of the first group of axes is. Files not of Excel's leave it out.
const innerOf = (group: Node | undefined): Place | undefined => group && placeAt(group.data().skip(2));

// The place of the first group of axes, in parts of the chart, with all their labels.
function placeOf(group: Node | undefined): Place | undefined {
  const pos = inside(group, C.Pos)?.data().skip(4);
  if (!pos) return undefined;
  const [
    x, y, width, height,
  ] = [pos.i16(), pos.skip(2).i16(), pos.skip(2).i16(), pos.skip(2).i16()].map((value) => value / PARTS) as [number, number,
    number, number];
  return width > 0 && height > 0 ? { x, y, width, height, xEdge: true, yEdge: true } : undefined;
}

// In the middle of each slice of a pie, in degrees.
function anglesOf(data: ChartData | undefined, first = 0): number[] {
  const sizes = data?.values.map((value) => (typeof value === 'number' ? Math.abs(value) : 0)) ?? [];
  const whole = sizes.reduce((sum, size) => sum + size, 0);
  let before = 0;
  return whole ? sizes.map((size) => first + (((before += size) - size / 2) / whole) * 360) : [];
}

// Excel 2021 keeps the saved perspective height in Excel 5 files even when marked
// automatic. Excel 97's automatic perspective is as high as wide.
const NOT_PIE = 0x10;
function readView(node: Node, biff: Biff, newer: ReadonlyMap<number, number> | undefined): NonNullable<Chart['view']> {
  const reader = node.data(), rotationY = reader.i16(), rotationX = reader.i16(), distance = reader.i16(), height = reader.u16();
  const depth = reader.i16(), flags = reader.skip(2).u16();
  const isPie = !(flags & NOT_PIE), isTurned = isPie || (flags & 1) !== 0 || newer?.has(PROPERTIES.isPerspective) === true;
  const isAutomatic = newer ? newer.has(PROPERTIES.automaticHeight) : (flags & 4) !== 0 && !(biff === 5 && !isPie && isTurned && height);
  const own = isPie && height === 100 ? undefined : !isAutomatic ? height : isTurned && !newer ? 100 : undefined;
  return {
    rotationX, rotationY, ...(isTurned ? { perspective: newer?.get(PROPERTIES.perspective) ?? distance } : { rightAngles: true }),
    ...(own !== undefined && { height: own }), ...(depth !== 100 && { depth }),
  };
}

// Its text and its lines are said as those of a legend.
function readTable(node: Node, needs: TextNeeds): NonNullable<Chart['dataTable']> {
  const flags = node.data().u16(), legend = inside(node, C.Legend), { font, line } = legend ? readLegend(legend, needs) : {};
  return {
    ...(font && { font }), ...(line && { line }),
    ...(flags & 1 && { horizontalBorder: true }), ...(flags & 2 && { verticalBorder: true }), ...(flags & 4 && { outline: true }),
    ...(flags & 8 && { keys: true }),
  };
}

function isOfSeries(text: Node, position: number): boolean {
  const link = inside(text, C.ObjectLink)?.data();
  return link?.u16() === POINTS && link.u16() === position;
}

// Labels are pieces of text of the whole chart; each says of which series and point it is.
function readLabels(
  texts: readonly Node[], needs: TextNeeds, format: (node: Node) => string | undefined, areas: ReadonlySet<number>,
): Map<number, DataLabels> {
  const labels = new Map<number, DataLabels>();
  for (const text of texts) {
    const link = inside(text, C.ObjectLink)?.data();
    if (link?.u16() !== POINTS) continue;
    const series = link.u16(), point = link.u16(), label = readLabel(text, needs, format, areas.has(series)), known = labels.get(series);
    if (point === WHOLE) {
      const { text: _, source: __, layout: ___, ...all } = label;
      labels.set(series, { ...known, ...all });
    } else labels.set(series, { ...known, points: { ...known?.points, [point]: label } });
  }
  return labels;
}

// Trend lines are behind all series, and error bars have no entry.
function entriesOf(all: readonly Node[], needs: TextNeeds): Pick<NonNullable<Chart['legend']>, 'entries'> {
  const listed = [...all.filter((node) => !inside(node, C.SerParent)), ...all.filter((node) => inside(node, C.SerAuxTrend))];
  const entries = listed.flatMap((node, i) =>
    allInside(node, C.LegendException).flatMap((one) => {
      const reader = one.data(), at = reader.u16(), isHidden = (reader.u16() & 1) !== 0, text = inside(one, C.Text);
      const font = newerText(one, needs.newer)?.font ?? (text && fontOf(text, needs));
      return isHidden || font ? [[at === WHOLE ? i : at, isHidden ? { hidden: true } : { font: font! }] as const] : [];
    }));
  return entries.length ? { entries: Object.fromEntries(entries) } : {};
}

// ---- plots ----

const stacking = (flags: number): Plot['grouping'] => (flags & 2 ? 'percentStacked' : flags & 1 ? 'stacked' : 'standard');
export const SPLITS = ['position', 'value', 'percent', 'custom'] as const;

// How the lines of a plot look that has them, by which they are.
const LINES = ['dropLines', 'highLowLines', 'seriesLines', 'leaderLines'] as const;
function linesOf(node: Node, needs: TextNeeds): Partial<Record<(typeof LINES)[number], ChartLook>> {
  const found = node.children.flatMap((one, i) => {
    const next = node.children[i + 1], name = one.type === C.CrtLine ? LINES[one.data().u16()] : undefined;
    if (!name) return [];
    const line = next?.type === C.LineFormat ? readLine(next, THIN, needs) : undefined;
    return [[name, newerLook(node, needs.newer, PLOT_LOOKS[name]) ?? (line ? { line } : {})] as const];
  });
  return Object.fromEntries(found);
}

function readPlot(node: Node, id: string, ids: readonly string[], needs: TextNeeds): Plot | undefined {
  const found = node.children.find(({ type }) => PLOTS[type]), read = found && PLOTS[found.type]!(found.data(), node);
  const threeD = inside(node, C.Chart3d);
  if (!read) return undefined;
  const { leaderLines: _, ...lines } = linesOf(node, needs), varied = (node.data().skip(16).u16() & 1) !== 0;
  const [up, down] = allInside(node, C.DropBar), whole = inside(node, C.DataFormat);
  const isPie = read.type === 'pie' || read.type === 'doughnut' || read.type === 'ofPie', shape = readShape(whole);
  const isStock = read.type === 'line' && lines.highLowLines && !lines.dropLines;
  const isFlat = threeD && threeD.data().skip(2).i16() === 90 && threeD.data().skip(4).i16() === 0; // seen from above
  const three = threeD?.data(), gapDepth = three?.skip(10).u16(), isClustered = ((three?.u16() ?? 0) & 2) !== 0;
  return {
    id, ...read, ...(threeD && read.type !== 'surface' && read.type !== 'bubble' && { threeD: true }),
    ...(threeD && read.type === 'surface' && !isFlat && { threeD: true }),
    ...(read.type === 'surface' && !read.wireframe && !needs.newer && { bands: bandsOf(needs.color) }), ...(!isPie && { axes: ids }),
    ...(read.type === 'bar' && read.grouping === 'standard' && (!threeD || isClustered) && { grouping: 'clustered' as const }),
    ...(threeD && gapDepth !== undefined && gapDepth !== 150 && { gapDepth }),
    ...(varied && { varyColors: true }), ...(shape && { shape }), ...(isStock && { type: 'line' as const }), ...lines,
    ...(up && {
      upDownBars: {
        gapWidth: up.data().i16(), up: readLook(up, needs, BOX), ...(down && { down: readLook(down, needs, BLACK_BOX) }),
      },
    }),
  };
}

const PLOTS: Readonly<Record<number, (reader: Reader, node: Node) => Pick<Plot, 'type'> & Partial<Plot>>> = {
  [C.Bar]: (reader) => {
    const overlap = reader.i16(), gapWidth = reader.u16(), flags = reader.u16();
    return {
      type: 'bar', grouping: stacking(flags >> 1), gapWidth,
      ...((overlap !== 0 || (flags & 2) !== 0) && { overlap: overlap ? -overlap : 0 }), ...(flags & 1 && { horizontal: true }),
    };
  },
  [C.Line]: (reader) => ({ type: 'line', grouping: stacking(reader.u16()), markers: true }),
  [C.Area]: (reader) => ({ type: 'area', grouping: stacking(reader.u16()) }),
  [C.Pie]: (reader) => {
    const firstAngle = reader.u16(), holeSize = reader.u16();
    return { type: holeSize ? 'doughnut' : 'pie', ...(firstAngle && { firstAngle }), ...(holeSize && { holeSize }) };
  },
  [C.BopPop]: (reader, node) => {
    const second = reader.u8() === 2 ? 'bar' : 'pie', isAuto = reader.u8() !== 0, splitBy = SPLITS[reader.u16()];
    const position = reader.i16(), percent = reader.i16(), secondSize = reader.i16(), gapWidth = reader.i16();
    const value = reader.f64();
    const custom = inside(node, C.BopPopCustom)?.data(), count = custom?.u16() ?? 0, bits = custom?.bytes(custom.left);
    // The lowest bit of the last byte is the slice of the others, and the one before it the last point
    const splitPoints = Array.from({ length: Math.max(0, count - 1) }, (_, i) => i).filter((i) =>
      ((bits?.at(-1 - ((count - 1 - i) >> 3)) ?? 0) >> ((count - 1 - i) & 7)) & 1);
    return {
      type: 'ofPie', second, secondSize, gapWidth, splitBy: isAuto ? 'auto' : splitBy ?? 'auto',
      ...(!isAuto && splitBy !== 'custom' && {
        splitAt: splitBy === 'value' ? value : splitBy === 'percent' ? percent : position,
      }), ...(splitBy === 'custom' && { splitPoints }),
    };
  },
  [C.Scatter]: (reader) => {
    const bubbleScale = reader.u16(), size = reader.u16(), flags = reader.u16();
    return flags & 1
      ? {
        type: 'bubble', ...(bubbleScale !== 100 && { bubbleScale }), ...(size === 2 && { sizeRepresents: 'width' as const }),
        ...(flags & 2 && { negativeBubbles: true }),
      } : { type: 'scatter', scatterStyle: 'lineMarker' };
  },
  [C.Radar]: () => ({ type: 'radar', radarStyle: 'marker' }),
  [C.RadarArea]: () => ({ type: 'radar', radarStyle: 'filled' }),
  [C.Surf]: (reader) => ({ type: 'surface', ...(!(reader.u16() & 1) && { wireframe: true }) }),
};
