// A chart from its records (MS-XLS 2.1.7.20.1) to our model: groups of axes, each with plots, and series that name the
// plot they are drawn in.
import type { Axis, Chart, ChartData, ChartLook, ChartTitle, DataLabels, DataValue, Plot, Series } from '../../chart/model.ts';
import type { ArtHost } from '../art/index.ts';
import type { Reader } from '../biff/bytes.ts';
import { cellError, fromRk } from '../biff/values.ts';
import { RECORD, type Records } from '../biff/records.ts';
import type { Biff, TextFormat } from '../biff/text.ts';
import { isBetween, readAxis, readCrossing } from './axes.ts';
import { spellOut } from './automatic.ts';
import { PAPER, PARTS, readLine, readLook, readPlotLayout, THIN, type FontList } from './looks.ts';
import { allInside, C, ChartTree, inside, type Node } from './records.ts';
import { readSeries, readShape, type SeriesParts } from './series.ts';
import {
  CATEGORY_AXIS, POINTS, readLabel, readLegend, readTitle, SERIES_AXIS, TITLE, UNITS, VALUE_AXIS, type TextNeeds,
} from './titles.ts';

// The version of the format that the records are of, and how text is written in it.
interface Context { readonly biff: Biff; readonly text: TextFormat }

export interface ChartNeeds {
  readonly font: FontList;
  readonly code: (id: number) => string | undefined;           // of a number format
  readonly art: Pick<ArtHost, 'pictures' | 'scheme'>;
  readonly formula: (tokens: Reader, size: number) => string;  // that data comes from
  readonly cells?: (formula: string) => number;                // how many it refers to, for a chart without values
  // The data of a chart of Microsoft Graph, which names a row or a column of its own sheet by the number alone.
  readonly sheet?: (of: number, at: number) => ChartData | undefined;
  readonly window?: TextNeeds['window'];
}

// With its size in points, as it says itself.
export interface SizedChart { readonly chart: Chart; readonly width: number; readonly height: number }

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
    const root = inside(this.#tree.root, C.Chart), size = root?.data().skip(8);
    if (!root || !size) return undefined;
    const [width, height] = [size.i32() / 65_536, size.i32() / 65_536];
    return {
      chart: toChart(root, this.#context, this.#needs, (kind, series) => this.#cache.get(`${kind} ${series}`) ?? []), width,
      height,
    };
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
  root: Node, context: Context, { font, code, art, formula, sheet, window, cells = () => 0 }: ChartNeeds,
  cache: (kind: number, series: number) => readonly DataValue[],
): Chart {
  const formatOf = (node: Node): string | undefined => {
    const reader = node.data().skip(2);
    return reader.u16() & 1 ? code(reader.u16()) : undefined;
  };
  const data = (node: Node): ChartData | undefined => {
    const reader = node.data(), of = reader.u8(), kind = reader.u8(), format = formatOf(node);
    const size = reader.skip(4).left >= 2 ? reader.u16() : 0, own = kind ? sheet?.(of, size) : undefined;
    if (own) return { ...own, ...(format && { format }) };
    const text = kind === LINKED && size ? formula(reader, size) : '';
    return text ? { formula: text.replace(/^\((.*)\)$/, '$1'), values: [], ...(format && { format }) } : undefined;
  };
  const groups = allInside(root, C.AxisParent), placed = placeOf(groups[0]);
  const isTurned = groups.some((group) => allInside(group, C.ChartFormat).some(isHorizontal));
  const isRound = groups.some((group) =>
    allInside(group, C.ChartFormat).some((format) =>
      [C.Pie, C.BopPop, C.Radar, C.RadarArea].some((type) => inside(format, type))));
  const needs: TextNeeds & { code: typeof code } = {
    font, art, color: art.scheme, text: context.text, data, code, ...(window && { window }),
    ...(placed && !isRound && { along: { width: placed.width!, height: placed.height!, isTurned } }),
  };
  const axes: Axis[] = [], plots: { plot: Plot; position: number; node: Node }[] = [], titles = new Map<number, ChartTitle>();
  let legend: Node | undefined, view: Partial<Chart> = {}, walls: Partial<Chart> = {};

  groups.forEach((group, i) => {
    const nodes = allInside(group, C.Axis), kinds = nodes.map((node) => node.data().u16());
    const ids = kinds.map((kind) => String(i * 3 + kind + 1)), isPrimary = i === 0;
    const [first, second] = [nodes.find((_, at) => kinds[at] === 0), nodes.find((_, at) => kinds[at] === 1)];
    const texts = new Map(allInside(group, C.Text).map((text) => [inside(text, C.ObjectLink)?.data().u16() ?? 0, text]));
    const horizontal = allInside(group, C.ChartFormat).some(isHorizontal);
    nodes.forEach((node, at) => {
      const { axis, wall } = readAxis(node, ids[at]!, needs), kind = kinds[at];
      const title = texts.get(kind === 1 ? VALUE_AXIS : kind === 0 ? CATEGORY_AXIS : SERIES_AXIS);
      const own = title && level(readTitle(title, needs));
      const other = kind === 1 ? first : second, crosses = other && ids[nodes.indexOf(other)], crossesAt = readCrossing(other);
      const isUp = (kind === 1) !== horizontal;
      const units = texts.get(UNITS) ?? inside(node, C.Text);
      const label = units && axis.displayUnits?.label ? readTitle(units, needs) : undefined;
      axes.push({
        ...axis, ...(crosses && { crosses }), ...(crosses && crossesAt !== 'auto' && { crossesAt }),
        position: isUp ? (isPrimary ? 'left' : 'right') : isPrimary ? 'bottom' : 'top',
        ...(own && { title: own }), ...(kind === 1 && first && { betweenCategories: isBetween(first) }),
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
      if (third) view = { view: readView(third) };
    }
  });
  walls = view.view ? walls : {};

  // Series number the formats of plots as they are in the file.
  const formats = groups.flatMap((group) => allInside(group, C.ChartFormat));
  const found = readSeries(allInside(root, C.Series), formats, needs, cache);
  const lengthOf = (data: ChartData | undefined): number => data?.values.length || (data?.formula ? cells(data.formula) : 0);
  const plotOf = ({ group }: SeriesParts): Plot | undefined =>
    (plots.find(({ node }) => node === formats[group]) ?? plots[0])?.plot;
  const texts = allInside(root, C.Text), labels = readLabels(texts, needs, formatOf);
  const series = found.sort((a, b) => a.order - b.order).flatMap((one): Series[] => {
    const plot = plotOf(one);
    if (!plot) return [];
    const own = labels.get(one.position);
    const { points: looks, labels: attached, ...rest } = spellOut(one.series, plot,
      found.filter(({ group }) => group === one.group).length, lengthOf(one.series.values), art.scheme);
    const all: DataLabels | undefined = own ? { ...attached, ...own } : attached;
    return [{ ...rest, plot: plot.id, ...(looks && { points: looks }), ...(all && { labels: all }) }];
  });
  for (const text of texts) {
    const link = inside(text, C.ObjectLink)?.data().u16(), title = link === TITLE ? readTitle(text, needs) : undefined;
    if (title) titles.set(TITLE, title);
  }

  const settings = inside(root, C.ShtProps)?.data(), flags = settings?.u16() ?? 0;
  const blanks = (['gap', 'zero', 'span'] as const)[settings?.left ? settings.u8() : 0];
  const defaults = root.children.findIndex((node) => node.type === C.DefaultText && node.data().u16() >= 2);
  const usual = defaults >= 0 ? root.children.slice(defaults + 1, defaults + 2).find(({ type }) => type === C.Text) : undefined;
  const usualFont = usual && inside(usual, C.FontX), table = inside(root, C.Dat);
  const frame = groups[0] && inside(groups[0], C.PlotArea) ? afterPlotArea(groups[0]) : undefined;
  const plotLook = plots.some(({ plot }) => plot.axes) ? frame ? readLook(frame, needs, BOX) : NO_BOX : undefined;
  const isPlaced = context.biff < 8 || (flags & 0x10) !== 0;
  const layout = readPlotLayout(root) ?? (isPlaced ? placed : undefined), title = titles.get(TITLE);
  const outer = inside(root, C.Frame), look = outer ? readLook(outer, needs, BOX) : NO_BOX;
  const textFont = usualFont && font(usualFont.data().u16());
  return {
    plots: plots.map(({ plot }) => plot), series, axes: view.view || plots.some(({ plot }) => plot.axes) ? axes : [], area: look,
    ...((plotLook || layout) && { plotArea: { ...plotLook, ...(layout && { layout }) } }),
    ...(title ? { title } : { noAutoTitle: true }),
    ...(legend && { legend: { ...readLegend(legend, needs), ...entriesOf(allInside(root, C.Series)) } }),
    ...(table && { dataTable: readTable(table) }), ...view, ...walls, blanks: blanks ?? 'gap',
    ...(!(flags & 2) && { visibleOnly: false }), ...(textFont && { font: { ...textFont } as Chart['font'] & object }),
  };
}
export const LINKED = 2;
const isHorizontal = (format: Node): boolean => {
  const bar = inside(format, C.Bar);
  return bar !== undefined && (bar.data().skip(4).u16() & 1) !== 0;
};
// which is not what "automatic" means today
const level = (title: ChartTitle | undefined): ChartTitle | undefined =>
  title && { ...title, body: title.body ?? { rotation: 0 } };

const BOX: ChartLook = { fill: PAPER, line: THIN };
const BLACK_BOX: ChartLook = { fill: { type: 'solid', color: { rgb: '000000' } }, line: THIN };
const NO_BOX: ChartLook = { fill: { type: 'none' }, line: { fill: { type: 'none' } } };

const afterPlotArea = (group: Node): Node | undefined => {
  const at = group.children.findIndex(({ type }) => type === C.PlotArea);
  return group.children.slice(at).find(({ type }) => type === C.Frame);
};

// The place of the first group of axes, in parts of the chart, with all their labels.
function placeOf(group: Node | undefined): Chart['plotArea'] extends { layout?: infer L } | undefined ? L | undefined : never {
  const pos = inside(group, C.Pos)?.data().skip(4);
  if (!pos) return undefined;
  const [
    x, y, width, height,
  ] = [pos.i16(), pos.skip(2).i16(), pos.skip(2).i16(), pos.skip(2).i16()].map((value) => value / PARTS) as [number, number,
    number, number];
  return width > 0 && height > 0 ? { x, y, width, height, xEdge: true, yEdge: true } : undefined;
}

function readView(node: Node): NonNullable<Chart['view']> {
  const reader = node.data(), rotationY = reader.i16(), rotationX = reader.i16(), distance = reader.i16(), height = reader.u16();
  const depth = reader.i16(), flags = reader.skip(2).u16();
  return {
    rotationX, rotationY, ...(flags & 1 ? { perspective: distance * 2 } : { rightAngles: true }),
    ...(!(flags & 4) && height !== 100 && { height }), ...(depth !== 100 && { depth }),
  };
}

function readTable(node: Node): NonNullable<Chart['dataTable']> {
  const flags = node.data().u16();
  return {
    ...(flags & 1 && { horizontalBorder: true }), ...(flags & 2 && { verticalBorder: true }), ...(flags & 4 && { outline: true }),
    ...(flags & 8 && { keys: true }),
  };
}

// Labels are pieces of text of the whole chart; each says of which series and point it is.
function readLabels(
  texts: readonly Node[], needs: TextNeeds, format: (node: Node) => string | undefined,
): Map<number, DataLabels> {
  const labels = new Map<number, DataLabels>();
  for (const text of texts) {
    const link = inside(text, C.ObjectLink)?.data();
    if (link?.u16() !== POINTS) continue;
    const series = link.u16(), point = link.u16(), label = readLabel(text, needs, format), known = labels.get(series);
    if (point === 0xffff) {
      const { text: _, source: __, layout: ___, ...all } = label;
      labels.set(series, { ...known, ...all });
    } else labels.set(series, { ...known, points: { ...known?.points, [point]: label } });
  }
  return labels;
}

function entriesOf(series: readonly Node[]): Pick<NonNullable<Chart['legend']>, 'entries'> {
  const entries = series.flatMap((node, i) =>
    allInside(node, C.LegendException).flatMap((one) => {
      const reader = one.data(), at = reader.u16();
      return reader.u16() & 1 ? [[at === 0xffff ? i : at, { hidden: true }] as const] : [];
    }));
  return entries.length ? { entries: Object.fromEntries(entries) } : {};
}

// ---- plots ----

const stacking = (flags: number): Plot['grouping'] => (flags & 2 ? 'percentStacked' : flags & 1 ? 'stacked' : 'standard');
export const SPLITS = ['position', 'value', 'percent', 'custom'] as const;

function readPlot(node: Node, id: string, ids: readonly string[], needs: TextNeeds): Plot | undefined {
  const found = node.children.find(({ type }) => PLOTS[type]), read = found && PLOTS[found.type]!(found.data(), node);
  const threeD = inside(node, C.Chart3d);
  if (!read) return undefined;
  const lines: Record<number, ChartLook> = {}, varied = (node.data().skip(16).u16() & 1) !== 0;
  const [up, down] = allInside(node, C.DropBar), whole = inside(node, C.DataFormat);
  node.children.forEach((one, i) => {
    const next = node.children[i + 1];
    if (one.type !== C.CrtLine) return;
    const line = next?.type === C.LineFormat ? readLine(next, THIN, needs) : undefined;
    lines[one.data().u16()] = line ? { line } : {};
  });
  const isPie = read.type === 'pie' || read.type === 'doughnut' || read.type === 'ofPie', shape = readShape(whole);
  const isStock = read.type === 'line' && lines[1] && !lines[0];
  const three = threeD?.data(), gapDepth = three?.skip(10).u16(), isClustered = ((three?.u16() ?? 0) & 2) !== 0;
  return {
    id, ...read, ...(threeD && read.type !== 'surface' && read.type !== 'bubble' && { threeD: true }),
    ...(threeD && read.type === 'surface' && { threeD: true }), ...(!isPie && { axes: ids }),
    ...(read.type === 'bar' && read.grouping === 'standard' && (!threeD || isClustered) && { grouping: 'clustered' as const }),
    ...(threeD && gapDepth !== undefined && gapDepth !== 150 && { gapDepth }),
    ...(varied && { varyColors: true }), ...(shape && { shape }), ...(isStock && { type: 'line' as const }),
    ...(lines[0] && { dropLines: lines[0] }), ...(lines[1] && { highLowLines: lines[1] }),
    ...(lines[2] && { seriesLines: lines[2] }),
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
    const splitPoints = Array.from({ length: Math.max(0, count - 1) }, (_, i) => i).filter((i) =>
      ((bits?.[i >> 3] ?? 0) >> (i & 7)) & 1);
    return {
      type: 'ofPie', second, secondSize, gapWidth, splitBy: isAuto ? 'auto' : splitBy ?? 'auto',
      ...(!isAuto && splitBy !== 'custom' && {
        splitAt: splitBy === 'value' ? value : splitBy === 'percent' ? percent : position,
      }), ...(splitBy === 'custom' && { splitPoints }),
    };
  },
  [C.Scatter]: (reader) => {
    const bubbleScale = reader.left ? reader.u16() : 100, size = reader.left ? reader.u16() : 1;
    const flags = reader.left ? reader.u16() : 0;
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
