// A chart: the document in a frame whose body is <office:chart> (§11) → `Chart`. How it is drawn is in attributes of
// styles; its data are cells of the sheet, or of a table inside the chart.
import type { Axis, Chart, ChartData, ChartLook, ChartShape, ChartTitle, DataLabel, DataLabels, DataPoint, DataTable, DataValue, DisplayUnits, ErrorBars, LabelFit, Legend, ManualLayout, Marker, Plot, PlotType, Series, TextLook, Trendline, View3D } from '../chart/model.ts';
import { child, elements, textContent, type XmlElement } from '../package/xml.ts';
import { entriesOf } from '../chart/paint/elements.ts';
import type { CharacterProps } from '../text/properties.ts';
import type { Line } from '../drawing/model.ts';
import { append, maxOf } from '../lists.ts';
import { isEmpty, type RichText } from '../text/text.ts';
import { parseAddress, splitAddresses, toFormula } from './addresses.ts';
import { columnOf, sourcesOf, type ChartSources } from './chart-sources.ts';
import { readCharacter } from './character.ts';
import { apart, labelBox, labelText, opaque, withFont, withoutFont } from './chart-looks.ts';
import { readView } from './chart-view.ts';
import { AUTOMATIC, CLASSES, ERRORS, MORE_SYMBOLS, MOST_CELLS, MOST_ROWS, NEAREST, PIES, POSITIONS, SHAPES, SYMBOLS, TIME_UNITS, TRENDS, UNITS } from './chart-words.ts';
import type { OdfInput } from './context.ts';
import { formatCode } from './data-styles.ts';
import { fillOf, graphicOf, lineOf } from './look.ts';
import { MIME, type OdfFile } from './package.ts';
import { DRAWINGS, readDrawing } from './shapes.ts';
import { OdfStyles, type OdfStyle } from './styles.ts';
import { characterReader, ShapeTextReader } from './text.ts';
import { angle, boolean, defined, integer, length, number, percent, round, type Attributes, type Mutable } from './values.ts';

const PROPERTIES = 'style:chart-properties', BETWEEN: ReadonlySet<PlotType> = new Set<PlotType>(['bar', 'stock']); // which leave half a category on either side
const hairline = (rgb: string): Line => ({ fill: { type: 'solid', color: { rgb } }, width: 0 });
const NO_LINE = { fill: { type: 'none' } } as const satisfies Line, LINES: ChartLook = { line: hairline('B3B3B3') }, OUTLINED: ChartLook = { line: hairline('000000') }, AREA: ChartLook = { fill: { type: 'solid', color: { rgb: 'FFFFFF' } }, line: NO_LINE };
const LABEL: CharacterProps = { size: 10, color: { theme: 'dk1' } }, TITLE: CharacterProps = { ...LABEL, size: 13, bold: false }, AXIS_TITLE: CharacterProps = { ...TITLE, size: 9 }, SUBTITLE: CharacterProps = { ...TITLE, size: 11 };
const SUBTITLE_AFTER = 7.26; // points: the padding below the title and that above what follows

export function readChart(file: OdfFile, input: OdfInput): Chart {
  const chart = child(file.section('content.xml', 'office:body'), 'office:chart', 'chart:chart');
  return chart ? new ChartReader(chart, { ...input, file, styles: OdfStyles.read(file).content }).read() : { plots: [], series: [], axes: [] };
}
export const isChart = (kind: string): boolean => (MIME + kind).startsWith(`${MIME}chart`);

// ---- cells ----

// The values that the chart was last drawn with, and which cells of the document each column of them is from.
interface Cells {
  readonly rows: readonly (readonly DataValue[])[];
  readonly from: ReadonlyMap<string, { readonly row: number; readonly column: number }>;
  readonly groups: ReadonlyMap<number, readonly DataValue[]>; // by rows: a category in groups, with the names of those, the outermost first
}

// What an axis lets its names do that are too long.
function labelFit(properties: Attributes): LabelFit | undefined {
  const arrangement = properties['chart:label-arrangement'], staggered = arrangement === 'stagger-even' ? 'even' : arrangement === 'stagger-odd' ? 'odd' : properties['chart:try-staggering-first'] === 'true' ? 'auto' : undefined;
  const fit = defined<LabelFit>({ breaks: properties['text:line-break'] === 'true' ? true : undefined, overlaps: properties['chart:text-overlap'] === 'true' ? true : undefined, staggered });
  return isEmpty(fit) ? undefined : fit;
}

function readTable(table: XmlElement | undefined): Cells {
  const rows: DataValue[][] = [], from = new Map<string, { row: number; column: number }>(), groups = new Map<number, DataValue[]>();
  let left = MOST_CELLS;
  const read = (parent: XmlElement): void => {
    for (const element of elements(parent)) {
      if (element.name === 'table:table-header-rows' || element.name === 'table:table-rows') read(element);
      else if (element.name === 'table:table-row' && rows.length < MOST_ROWS) {
        const row: DataValue[] = [];
        for (const cell of elements(element)) {
          const { attributes } = cell, type = attributes['office:value-type'], text = textContent(child(cell, 'text:p')), described = toFormula(textContent(child(cell, 'draw:g', 'svg:desc')));
          const names = row.length ? undefined : child(cell, 'text:list');
          if (names) groups.set(rows.length, [...elements(names, 'text:list-item')].map((item) => textContent(child(item, 'text:p')) || null));
          if (described) from.set(described, { row: rows.length, column: row.length });
          const value = type === undefined || type === 'string' ? text || null : number(attributes['office:value']) ?? null;
          for (let i = Math.min(integer(attributes['table:number-columns-repeated']) ?? 1, 1000); i > 0 && left > 0; i--, left--) row.push(typeof value === 'number' && Number.isNaN(value) ? null : value);
        }
        rows.push(row);
      }
    }
  };
  if (table) read(table);
  return { rows, from, groups };
}

// A name that is in no cell: "\"Women\""
const nameOf = (text: string | undefined): ChartData | undefined => (text === undefined ? undefined : { values: [text.replace(/^"(.*)"$/s, '$1').replaceAll('""', '"')] });

// Bars and areas begin at zero here, also when the line of the categories is at the end of the scale. In the model they
// begin at that line. So below zero the line goes to zero, and only the names stay at the end.
function standing(axis: Axis, { axes, plots, series }: Chart): Axis {
  if (axis.crossesAt !== 'min' || axis.type === 'value') return axis;
  const on = new Set(plots.filter((plot) => (plot.type === 'bar' || plot.type === 'area') && plot.axes?.[0] === axis.id).map(({ id }) => id)), scale = axes.find(({ id }) => id === axis.crosses);
  if ((scale?.min ?? -1) >= 0 || !series.some(({ plot, values }) => on.has(plot) && values?.values.some((value) => typeof value === 'number' && value < 0))) return axis;
  const { crossesAt: _, ...rest } = axis;
  return { ...rest, labels: axis.labels ?? 'low' };
}

// A line or an area is a fifth as deep as the chart is wide, whatever the number of names. In the model it is as deep as a name is
// wide, and at most twenty times that, which is all that Excel takes.
function depthOf(plots: readonly Plot[], series: readonly Series[]): Pick<View3D, 'depth'> {
  if (!plots.every(({ type }) => type === 'line' || type === 'area')) return {};
  return { depth: Math.min(Math.max(20 * (maxOf(series.map(({ values }) => values?.values.length ?? 0)) - 1), 20), 2000) };
}

class ChartReader {
  readonly #chart: XmlElement;
  readonly #input: OdfInput;
  readonly #area: XmlElement | undefined;
  readonly #own: string;                       // the name of the chart's own table, which most call 'local-table'
  readonly #cells: Cells;
  readonly #sources: ChartSources | undefined; // of a chart whose series do not say it
  readonly #size: { readonly width: number; readonly height: number };

  constructor(chart: XmlElement, input: OdfInput) {
    this.#chart = chart;
    this.#input = input;
    this.#area = child(chart, 'chart:plot-area');
    const table = child(chart, 'table:table');
    this.#own = table?.attributes['table:name'] ?? 'local-table';
    this.#cells = readTable(table);
    const all = [...elements(this.#area, 'chart:series')], isOld = this.#cells.rows.length > 1 && all.length > 0 && all.every(({ attributes }) => attributes['chart:values-cell-range-address'] === undefined);
    this.#sources = !isOld ? undefined
      : sourcesOf(this.#area!.attributes, this.#properties(this.#area)['chart:series-source'] === 'rows', { rows: this.#cells.rows.length, columns: maxOf(this.#cells.rows.map((row) => row.length)) }, input.cells !== undefined);
    this.#size = { width: length(chart.attributes['svg:width']) || 1, height: length(chart.attributes['svg:height']) || 1 };
  }

  #isOwn(sheet: string | undefined): boolean {
    return sheet === undefined || sheet === 'local-table' || sheet === this.#own;
  }

  #style(element: XmlElement | undefined): OdfStyle | undefined {
    return this.#input.styles.find('chart', element?.attributes['chart:style-name']);
  }
  #properties(element: XmlElement | undefined): Attributes {
    return this.#input.styles.attributes(this.#style(element), PROPERTIES, 'chart');
  }

  // `usual` is what holds where the file says nothing. That is LibreOffice's choice, for the format makes none.
  #look(element: XmlElement | undefined, usual: { readonly fill?: 'solid'; readonly line?: 'solid'; readonly look?: ChartLook } = {}): ChartLook {
    const style = this.#style(element);
    if (!style) return usual.look ?? {};
    const graphic = graphicOf(style, this.#input);
    const { 'draw:fill-color': filled, 'svg:stroke-color': color, 'svg:stroke-width': width } = graphic.attributes, line = lineOf(graphic, this.#input, usual.line);
    return defined<ChartLook>({ ...usual.look, ...defined({
      fill: fillOf(graphic, this.#input, usual.fill ?? (filled ? 'solid' : undefined)),
      line: line && usual.line && !color && line.fill?.type !== 'none' ? { ...line, fill: (usual.look ?? OUTLINED).line?.fill } : line ?? (color && width ? lineOf(graphic, this.#input, 'solid') : undefined),
    }) });
  }

  #text(element: XmlElement | undefined, usual: CharacterProps = LABEL): TextLook {
    const style = this.#style(element), properties = this.#properties(element), rotation = angle(properties['style:rotation-angle']);
    const { extra: _, ...font } = readCharacter(this.#input.styles.merged(style, 'style:text-properties'), characterReader(this.#input));
    return defined<TextLook>({ font: { ...usual, ...font }, body: rotation ? { rotation: rotation > 180 ? round(rotation - 360, 2) : rotation } : properties['style:rotation-angle'] !== undefined ? { rotation: 0 } : undefined });
  }

  #layout(element: XmlElement, sized = false): ManualLayout | undefined {
    const { attributes } = element, properties = this.#properties(element);
    if (properties['chart:auto-position'] === 'true') return undefined;
    const share = (name: string, of: number): number | undefined => {
      const value = length(attributes[`svg:${name}`]);
      return value === undefined ? undefined : round(value / of, 5);
    };
    const [x, y] = [share('x', this.#size.width), share('y', this.#size.height)];
    if (x === undefined || y === undefined) return undefined;
    return defined<ManualLayout>({ x, y, xEdge: true, yEdge: true, ...(sized && { width: share('width', this.#size.width), height: share('height', this.#size.height) }) });
  }

  #title(element: XmlElement | undefined, usual: CharacterProps, below?: XmlElement): ChartTitle | undefined {
    if (!element) return undefined;
    const address = element.attributes['table:cell-range'], { font, ...rest } = this.#text(element, usual), own = withoutFont(new ShapeTextReader(this.#input).read(labelText(element) ?? element), font);
    // The model has no second title. It is more lines of the first.
    const text = below ? { blocks: [...own.blocks, ...apart(withFont(new ShapeTextReader(this.#input).read(below), this.#text(below, SUBTITLE).font), SUBTITLE_AFTER + this.#size.height * 0.02).blocks] } : own;
    return defined<ChartTitle>({ text, source: address ? this.#data(address) : undefined, layout: this.#layout(element), ...this.#look(element), ...rest, font });
  }

  // ---- data ----

  #data(address: string | undefined): ChartData | undefined {
    if (!address) return undefined;
    const values: DataValue[] = [];
    let local = true;
    for (const part of splitAddresses(address)) {
      const range = parseAddress(part);
      if (!range) continue;
      if (!this.#isOwn(range.sheet)) local = false;
      else append(values, this.#local(range.cells));
    }
    if (local) return values.length ? { values } : undefined;
    // The names of tables in a text mean nothing to others.
    const formula = toFormula(address)!, { cells } = this.#input;
    return cells ? { formula, values: cells(formula) ?? this.#last(address, formula) } : { values: this.#last(address, formula) };
  }
  #last(address: string, formula: string): DataValue[] {
    const { rows, from } = this.#cells, at = from.get(formula);
    if (!at) return [];
    const [, left = '', top = '', right, bottom] = /^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/i.exec(parseAddress(address)?.cells ?? '') ?? [], count = right && bottom ? (columnOf(right) - columnOf(left) + 1) * (Number(bottom) - Number(top) + 1) : 1;
    return rows.slice(at.row, at.row + count).map((row) => row[at.column] ?? null);
  }

  #local(cells: string): DataValue[] {
    const match = /^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/i.exec(cells);
    if (!match) return [];
    const [left, top] = [columnOf(match[1]!), Number(match[2]) - 1], [right, bottom] = match[3] ? [columnOf(match[3]), Number(match[4]) - 1] : [left, top], values: DataValue[] = [];
    for (let row = top; row <= Math.min(bottom, this.#cells.rows.length - 1 + (match[3] ? 0 : 1)); row++) {
      for (let column = left; column <= Math.min(right, left + 10_000); column++) values.push(this.#cells.rows[row]?.[column] ?? null);
    }
    return values;
  }

  // ---- all of it ----

  read(): Chart {
    const area = this.#area, properties = this.#properties(area), main = this.#chart.attributes['chart:class'] ?? 'chart:bar';
    const axes = this.#axes(main), plots: Plot[] = [], series: Series[] = [];
    const categories = this.#categories();
    const found = [...elements(area, 'chart:series')];
    // Bars with a line: by the class of each series, or as the older files say, the last ones are lines.
    found.forEach((element, index) => {
      const own = element.attributes['chart:class'], type = own === undefined || (main === 'chart:ring' && own === 'chart:circle') ? main : own, secondary = element.attributes['chart:attached-axis']?.startsWith('secondary') ?? false;
      const key = `${type}${secondary ? ' secondary' : ''}`;
      let plot = plots.find(({ id }) => id === key);
      if (!plot) plots.push((plot = this.#plot(key, type, secondary, properties, axes)));
      series.push(this.#series(element, index, plot, categories));
    });
    if (!plots.length) plots.push(this.#plot(main, main, false, properties, axes));
    const apart = this.#apart();
    const legend = child(this.#chart, 'chart:legend'), title = child(this.#chart, 'chart:title'), subtitle = child(this.#chart, 'chart:subtitle'), table = child(this.#chart, 'loext:data-table'), region = child(area, 'chart:coordinate-region');
    const automatic = properties['chart:auto-size'] === 'true' || (properties['chart:auto-position'] === 'true' && properties['chart:auto-size'] !== 'false');
    const threeD = area !== undefined && properties['chart:three-dimensional'] === 'true', pie = PIES.has(plots[0]!.type), stock = this.#stock(area);
    const wall = child(area, 'chart:wall'), floor = child(area, 'chart:floor');
    const layout = !area || automatic ? undefined : region ? { ...this.#layout(region, true), inner: true } : this.#layout(area, true);
    const all = defined<Chart>({
      plots: apart ?? stock ? plots.map((plot) => ({ ...plot, ...(plot.type === 'stock' && stock), ...(plot.type === 'pie' && apart) })) : plots, series, axes: axes.map(({ axis }) => axis),
      area: this.#look(this.#chart, { look: AREA }), plotArea: defined({ ...this.#look(wall ?? area, { look: { line: NO_LINE } }), layout }),
      title: title ? this.#title(title, TITLE, subtitle) : this.#title(subtitle, SUBTITLE), noAutoTitle: title || subtitle ? undefined : true, legend: legend && this.#legend(legend), ...this.#text(this.#chart, { font: { latin: 'Liberation Sans' }, ...LABEL }),
      view: threeD ? { ...readView(area!.attributes, properties['chart:right-angled-axes'] === 'true', pie), ...(pie && { rotationY: plots[0]!.firstAngle ?? 0 }), ...depthOf(plots, series) } : undefined,
      floor: threeD && floor ? this.#look(floor, { look: { line: NO_LINE } }) : undefined, backWall: threeD && wall ? this.#look(wall) : undefined, sideWall: threeD && wall ? this.#look(wall) : undefined,
      rules: 'libreOffice', blanks: ({ 'use-zero': 'zero', 'leave-gap': 'gap', ignore: 'span' } as const)[properties['chart:treat-empty-cells'] ?? ''] ?? 'gap',
      visibleOnly: properties['chart:include-hidden-cells'] === 'true' ? false : undefined, dataTable: table && this.#dataTable(table), shapes: this.#shapes(),
    });
    // Entries that the legend leaves out are said of their series.
    const names = entriesOf(all), hidden = found.flatMap(({ attributes }, i) => (attributes['loext:hide-legend'] === 'true' ? names.indexOf(String(i)) : [])).filter((entry) => entry >= 0);
    return { ...all, axes: all.axes.map((axis) => standing(axis, all)), ...(all.legend && hidden.length > 0 && { legend: { ...all.legend, entries: Object.fromEntries(hidden.map((entry) => [entry, { hidden: true }])) } }) };
  }

  #dataTable(element: XmlElement): DataTable {
    const properties = this.#properties(element), shown = (name: string): boolean => (properties[`loext:show-${name}`] ?? properties[`chart:show-${name}`]) === 'true';
    return defined<DataTable>({ horizontalBorder: shown('horizontal-border'), verticalBorder: shown('vertical-border'), outline: shown('outline'), keys: shown('keys'), ...this.#look(element, { line: 'solid', look: OUTLINED }), ...this.#text(element) });
  }

  // What was drawn on it, beside the plot area.
  #shapes(): readonly ChartShape[] | undefined {
    const shapes = [...elements(this.#chart)].flatMap((element): ChartShape[] => {
      const drawing = DRAWINGS.has(element.name) ? readDrawing(element, this.#input) : undefined, { x = 0, y = 0, width = 0, height = 0 } = drawing?.frame ?? {};
      return drawing ? [{ from: [round(x / this.#size.width, 6), round(y / this.#size.height, 6)], size: [width, height], drawing }] : [];
    });
    return shapes.length ? shapes : undefined;
  }

  #legend(element: XmlElement): Legend {
    const { 'chart:legend-position': position = 'end', 'chart:legend-align': align } = element.attributes, end = position.split('-')[0];
    return defined<Legend>({
      position: position === 'top-end' ? 'topRight' : ({ start: 'left', end: 'right', top: 'top', bottom: 'bottom' } as const)[end ?? 'end'], align: ({ start: 'start', end: 'end', center: 'center' } as const)[align ?? ''],
      layout: this.#layout(element, element.attributes['style:legend-expansion'] === 'custom'), overlay: element.attributes['loext:overlay'] === 'true' ? true : undefined, ...this.#look(element, { line: 'solid', look: this.#sources ? OUTLINED : LINES }), ...this.#text(element),
    });
  }

  // The last slices in a second pie or in a bar, for which the format has no words of its own.
  #apart(): Partial<Plot> | undefined {
    const { attributes } = this.#chart, second = attributes['loext:sub-bar'] === 'true' ? 'bar' : attributes['loext:sub-pie'] === 'true' ? 'pie' : undefined;
    return second && { type: 'ofPie', second, splitBy: 'position', splitAt: integer(attributes['loext:split-position']) ?? 2 };
  }

  #stock(area: XmlElement | undefined): Partial<Plot> | undefined {
    const [gain, loss, range] = ['chart:stock-gain-marker', 'chart:stock-loss-marker', 'chart:stock-range-line'].map((name) => child(area, name));
    if (!gain && !loss && !range) return undefined;
    const candles = this.#properties(area)['chart:japanese-candle-stick'] === 'true';
    return defined<Partial<Plot>>({ highLowLines: range ? this.#look(range) : undefined, upDownBars: candles ? { up: this.#look(gain, { fill: 'solid' }), down: this.#look(loss, { fill: 'solid' }) } : undefined });
  }

  #plot(id: string, type: string, secondary: boolean, properties: Attributes, axes: readonly { readonly name: string; readonly axis: Axis }[]): Plot {
    const kind: PlotType = CLASSES.read(type) ?? 'bar', find = (name: string): string | undefined => axes.find((one) => one.name === name)?.axis.id;
    const [x, y, z] = [(secondary ? find('secondary-x') : undefined) ?? find('primary-x'), (secondary ? find('secondary-y') : undefined) ?? find('primary-y'), find('primary-z')];
    const stacked = properties['chart:percentage'] === 'true' ? 'percentStacked' : properties['chart:stacked'] === 'true' ? 'stacked' : undefined, y_ = this.#axisElement(secondary ? 'secondary-y' : 'primary-y') ?? this.#axisElement('primary-y');
    const threeD = properties['chart:three-dimensional'] === 'true', scale = this.#properties(y_), offset = angle(properties['chart:angle-offset']);
    const canStack = kind === 'bar' || kind === 'line' || kind === 'area', pie = PIES.has(kind);
    return defined<Plot>({
      id, type: kind, axes: pie ? undefined : [x, y, z].filter((axis) => axis !== undefined), threeD: threeD ? true : undefined,
      grouping: canStack ? stacked ?? (kind === 'bar' && !(properties['chart:deep'] === 'true') ? 'clustered' : 'standard') : undefined,
      varyColors: pie ? true : undefined, horizontal: kind === 'bar' && properties['chart:vertical'] === 'true' ? true : undefined,
      gapWidth: kind === 'bar' ? integer(properties['chart:gap-width'] ?? scale['chart:gap-width']) ?? 100 : undefined, gapDepth: kind === 'bar' && threeD ? integer(properties['chart:gap-width'] ?? scale['chart:gap-width']) ?? 100 : undefined, overlap: kind === 'bar' ? integer(properties['chart:overlap'] ?? scale['chart:overlap']) ?? (stacked ? 100 : 0) : undefined,
      shape: kind === 'bar' && threeD ? SHAPES.read(properties['chart:solid-type']) : undefined,
      markers: kind === 'line' ? true : undefined, scatterStyle: kind === 'scatter' ? 'lineMarker' : undefined,
      radarStyle: kind === 'radar' ? (type === 'chart:filled-radar' ? 'filled' : 'marker') : undefined,
      firstAngle: pie ? round((90 + (offset ?? 270)) % 360, 2) : undefined, // The amounts go around, and it is their axis that says which way.
      counterclockwise: (pie && scale['chart:reverse-direction'] !== 'true') || (kind === 'radar' && this.#properties(this.#axisElement('primary-x'))['chart:reverse-direction'] !== 'true') ? true : undefined,
      holeSize: kind === 'doughnut' ? Math.round((percent(properties['chart:hole-size']) ?? 0.5) * 100) : undefined,
      sizeRepresents: undefined,
    });
  }

  // ---- axes ----

  #axisElement(name: string): XmlElement | undefined {
    for (const element of elements(this.#area, 'chart:axis')) if (this.#axisName(element) === name) return element;
    return undefined;
  }
  #axisName({ attributes }: XmlElement): string {
    const { 'chart:name': name, 'chart:dimension': dimension } = attributes;
    return name && /^(primary|secondary)-[xyz]$/.test(name) ? name : `primary-${dimension ?? 'x'}`;
  }

  #axes(main: string): { readonly name: string; readonly axis: Axis }[] {
    const kind = CLASSES.read(main), numeric = kind === 'scatter' || kind === 'bubble', turned = this.#properties(this.#area)['chart:vertical'] === 'true';
    const axes: { name: string; axis: Mutable<Axis> }[] = [], origin = number(this.#properties(this.#axisElement('primary-x'))['loext:major-origin']);
    const between = origin !== undefined ? origin !== 0 : [main, ...[...elements(this.#area, 'chart:series')].map(({ attributes }) => attributes['chart:class'] ?? main)].some((type) => BETWEEN.has(CLASSES.read(type) ?? 'bar'));
    for (const element of elements(this.#area, 'chart:axis')) {
      const name = this.#axisName(element), dimension = name.at(-1), secondary = name.startsWith('secondary'), properties = this.#properties(element);
      if (axes.some((axis) => axis.name === name)) continue;
      const style = this.#style(element), code = formatCode(this.#dataStyle(style), this.#input.styles), format = code === 'General' ? undefined : code, kindOf = element.attributes['chartooo:axis-type'] ?? element.attributes['chart:axis-type'];
      const tick = (level: 'major' | 'minor'): Axis['majorTicks'] => {
        const inner = properties[`chart:tick-marks-${level}-inner`] === 'true', outer = properties[`chart:tick-marks-${level}-outer`];
        return inner && outer === 'true' ? 'cross' : inner ? 'inside' : outer === 'true' || (outer === undefined && level === 'major') ? 'outside' : 'none';
      };
      const grid = (level: 'major' | 'minor'): ChartLook | undefined => {
        const found = [...elements(element, 'chart:grid')].find(({ attributes }) => (attributes['chart:class'] ?? 'major') === level);
        return found && this.#look(found, { line: 'solid', look: LINES });
      };
      const position = properties['chart:axis-position'], major = number(properties['chart:interval-major']), parts = integer(properties['chart:interval-minor-divisor']);
      const { fill: _, ...look } = this.#look(element, { line: 'solid', look: LINES });
      const labels = properties['chart:display-label'] === 'false' ? 'none' : ({ 'outside-start': 'low', 'outside-minimum': 'low', 'outside-end': 'high', 'outside-maximum': 'high' } as const)[properties['chart:axis-label-position'] ?? ''];
      const flat = dimension === 'x' ? !turned : turned;
      axes.push({ name, axis: defined<Axis>({
        id: name, type: dimension === 'z' ? 'series' : dimension === 'y' || numeric ? 'value' : kindOf === 'date' ? 'date' : 'category',
        position: dimension === 'z' ? undefined : flat ? (secondary ? 'top' : 'bottom') : secondary ? 'right' : 'left', hidden: properties['chart:visible'] === 'false' ? true : undefined,
        crossesAt: position === 'start' ? 'min' : position === 'end' ? 'max' : position === '0' && !secondary ? undefined : number(position), min: number(properties['chart:minimum']), max: number(properties['chart:maximum']),
        logBase: properties['chart:logarithmic'] === 'true' ? 10 : undefined, reversed: properties['chart:reverse-direction'] === 'true' && !(kind === 'radar' && dimension === 'x') ? true : undefined, majorUnit: major,
        minorUnit: major !== undefined && parts ? round(major / parts, 9) : undefined, majorGridlines: grid('major'), minorGridlines: grid('minor'), majorTicks: tick('major'), minorTicks: tick('minor'), labels,
        format, formatLinked: boolean(properties['chart:link-data-style-to-source']) ?? (format ? undefined : true), title: this.#title(child(element, 'chart:title'), AXIS_TITLE), ...look, ...this.#text(element),
        auto: kindOf === 'auto' ? true : undefined, displayUnits: this.#displayUnits(properties), ...this.#dates(element), betweenCategories: dimension !== 'y' || numeric ? undefined : between, labelFit: dimension === 'x' && !numeric ? labelFit(properties) : undefined,
      }) });
    }
    for (const one of axes) {
      const across = one.name.replace(/[xyz]$/, (letter) => (letter === 'x' ? 'y' : 'x')), other = axes.find(({ name }) => name === across) ?? axes.find(({ name }) => name === across.replace('secondary', 'primary'));
      if (other) one.axis.crosses = other.axis.id;
      // Where an axis stands is said of itself, except here: the model has it of the one that is crossed.
      if (one.name === 'secondary-y' && one.axis.crossesAt === undefined) one.axis.crossesAt = 'max';
      if (other?.axis.logBase !== undefined) one.axis.crossesAt ??= 'min'; // where Excel has it at 1
    }
    return axes;
  }

  #displayUnits(properties: Attributes): DisplayUnits | undefined {
    const unit = properties['loext:display-units'] === 'true' ? UNITS.read(properties['loext:display-units-built-in-unit']) : undefined;
    return unit && { unit, label: {} };
  }
  // Steps in days, months and years
  #dates(element: XmlElement): Partial<Axis> {
    const said = child(element, 'chartooo:date-scale')?.attributes ?? {}, get = (name: string): string | undefined => said[`chart:${name}`];
    const [base, major, minor] = ['base-time-unit', 'major-interval-unit', 'minor-interval-unit'].map((name) => TIME_UNITS.read(get(name)));
    return defined<Partial<Axis>>({ baseTimeUnit: base, majorTimeUnit: major, minorTimeUnit: minor, majorUnit: number(get('major-interval-value')), minorUnit: number(get('minor-interval-value')) });
  }

  #dataStyle(style: OdfStyle | undefined): string | undefined {
    return this.#input.styles.chain(style).map(({ element }) => element.attributes['style:data-style-name'] ?? element.attributes['style:percentage-data-style-name']).findLast((name) => name !== undefined);
  }

  #categories(): ChartData | undefined {
    for (const axis of elements(this.#area, 'chart:axis')) {
      const address = child(axis, 'chart:categories')?.attributes['table:cell-range-address'];
      if (address) return this.#leveled(address) ?? this.#data(address);
    }
    return this.#data(this.#sources?.categories);
  }
  // Outer levels occupy the preceding columns, or the preceding rows when series run across the table.
  // LibreOffice also writes the levels as a list in one cell.
  #leveled(address: string): ChartData | undefined {
    const range = parseAddress(address), match = this.#isOwn(range?.sheet) ? /^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/i.exec(range?.cells ?? '') : null, [from, to] = match ? [columnOf(match[1]!), columnOf(match[3]!)] : [0, 0], { groups } = this.#cells;
    if (!match) return undefined;
    const top = Number(match[2]) - 1, bottom = Number(match[4]) - 1;
    if (to > from && this.#properties(this.#area)['chart:series-source'] === 'rows') {
      if (top >= bottom || bottom - top > 20 || to - from > 10_000) return undefined;
      const row = (at: number): DataValue[] => Array.from({ length: to - from + 1 }, (_, i) => this.#cells.rows[at]?.[from + i] ?? null);
      return { values: row(bottom), levels: Array.from({ length: bottom - top }, (_, i) => row(bottom - 1 - i)) };
    }
    if (to - from > 20) return undefined;
    const rows = this.#cells.rows.slice(top, bottom + 1), depth = maxOf(rows.map((_, i) => groups.get(top + i)?.length ?? 0), 0);
    if (from === 0 && to === 0 && depth > 1) {
      const level = (at: number): DataValue[] => rows.map((_, i) => groups.get(top + i)?.[at] ?? null);
      return { values: level(depth - 1), levels: Array.from({ length: depth - 1 }, (_, i) => level(depth - 2 - i)) };
    }
    if (to <= from) return undefined;
    const column = (at: number): DataValue[] => rows.map((row) => row[at] ?? null);
    return { values: column(to), levels: Array.from({ length: to - from }, (_, i) => column(to - 1 - i)) };
  }

  // ---- series ----

  #series(element: XmlElement, index: number, plot: Plot, categories: ChartData | undefined): Series {
    const { type } = plot, xy = type === 'scatter' || type === 'bubble', implied = this.#sources?.series(xy ? index + 1 : index), attributes = implied ? { ...element.attributes, 'chart:label-cell-address': implied.name, 'chart:values-cell-range-address': implied.values } : element.attributes, properties = { ...this.#properties(this.#area), ...this.#properties(element) }, isLine = type === 'line' || type === 'scatter' || (type === 'radar' && plot.radarStyle !== 'filled');
    const domains = [...elements(element, 'chart:domain')].map((domain) => this.#data(domain.attributes['table:cell-range-address'])), look = this.#look(element, { line: 'solid', look: OUTLINED, ...(!isLine && { fill: 'solid' }) });
    // The first series may have the x values that all share.
    const shared = [...elements(this.#area, 'chart:series')].map((one) => child(one, 'chart:domain')?.attributes['table:cell-range-address']).find((address) => address !== undefined);
    const x = type === 'bubble' ? domains[1] ?? undefined : domains[0] ?? this.#data(shared ?? this.#sources?.series(0).values);
    const points: Record<number, DataPoint> = {}, pointLabels: Record<number, DataLabel> = {};
    let at = 0;
    for (const point of elements(element, 'chart:data-point')) {
      const count = integer(point.attributes['chart:repeated']) ?? 1;
      if (this.#style(point) || point.children.length) {
        const own = this.#properties(point), changed = defined<DataPoint>({ ...this.#look(point), ...(isLine && { fill: undefined }), ...(isLine && { marker: this.#marker(point, own, index) }), explosion: integer(own['chart:pie-offset']) }), labels = this.#pointLabel(point, type === 'bubble');
        for (let i = at; i < Math.min(at + count, at + 1000); i++) {
          if (!isEmpty(changed)) points[i] = changed;
          if (labels) pointLabels[i] = labels;
        }
      }
      at += count;
    }
    const labels = this.#labels(element, type === 'bubble'), step = properties['chart:interpolation'];
    const { fill, ...lineOnly } = look, lines = !(type === 'scatter' && properties['chart:lines'] === 'false');
    return defined<Series>({
      plot: plot.id, index, name: this.#data(attributes['chart:label-cell-address']) ?? nameOf(element.attributes['loext:label-string']), categories: xy ? x ?? categories : categories, values: this.#data(type === 'bubble' ? attributes['chart:values-cell-range-address'] === undefined ? undefined : shared && domains[0] ? undefined : attributes['chart:values-cell-range-address'] : attributes['chart:values-cell-range-address']) ?? domains[0],
      sizes: type === 'bubble' ? this.#data(attributes['chart:values-cell-range-address']) : undefined,
      ...(isLine ? (lines ? lineOnly : { line: { fill: { type: 'none' } } as const }) : look), points: isEmpty(points) ? undefined : points, marker: isLine ? this.#marker(element, properties, index, fill) : undefined,
      labels: labels || !isEmpty(pointLabels) ? { ...(labels ?? { showValue: false }), ...(!isEmpty(pointLabels) && { points: pointLabels }) } : undefined,
      smooth: isLine ? step === 'cubic-spline' || step === 'b-spline' : undefined, explosion: integer(properties['chart:pie-offset']) || undefined,
      trendlines: this.#trends(element), errorBars: this.#errors(element, properties), shape: plot.threeD ? SHAPES.read(this.#properties(element)['chart:solid-type']) : undefined,
    });
  }

  #marker(element: XmlElement, properties: Attributes, index: number, fill?: ChartLook['fill']): Marker | undefined {
    const type = properties['chart:symbol-type'], size = length(properties['chart:symbol-width']);
    if (type === undefined) return undefined;
    if (type === 'none') return { symbol: 'none' };
    const name = type === 'automatic' ? AUTOMATIC[index % AUTOMATIC.length] : properties['chart:symbol-name'], shape = type === 'image' ? undefined : MORE_SYMBOLS.read(name);
    return defined<Marker>({ symbol: type === 'image' ? 'picture' : shape ? NEAREST[shape] : SYMBOLS.read(name) ?? 'square', shape, size: size ? Math.max(2, Math.round(size)) : undefined, fill: opaque(fill) ?? this.#symbolFill(element) });
  }

  // Without a fill it has the color of the line. It is not seen through, even if the line is.
  #symbolFill(element: XmlElement): ChartLook['fill'] {
    const { attributes } = graphicOf(this.#style(element), this.#input) ?? {}, { fill, line } = this.#look(element, { fill: 'solid', line: 'solid' });
    if (attributes?.['draw:fill'] !== undefined || attributes?.['draw:fill-color'] !== undefined) return opaque(fill);
    return attributes?.['svg:stroke-color'] !== undefined ? opaque(line?.fill) : undefined;
  }

  #pointLabel(point: XmlElement, ofBubble: boolean): DataLabel | undefined {
    const [x, y] = ['x', 'y'].map((axis) => number(point.attributes[`loext:custom-label-pos-${axis}`]) ?? 0), text = labelText(child(point, 'chart:data-label'));
    const look = this.#labels(point, ofBubble), label = defined<DataLabel>({
      ...look, layout: x || y ? { x: round(x!, 5), y: round(y!, 5) } : undefined, text: text && withoutFont(new ShapeTextReader(this.#input).read(text), look?.font),
    });
    return isEmpty(label) ? undefined : label;
  }

  // The look of the box is in the style of the series or the point, or of the label itself.
  #labels(element: XmlElement, ofBubble: boolean): DataLabels | undefined {
    const properties = this.#properties(element), own = child(element, 'chart:data-label'), look = own?.attributes['chart:style-name'] ? this.#look(own) : labelBox(properties);
    const shown = properties['chart:data-label-number'], text = properties['chart:data-label-text'] === 'true', series = properties['chart:data-label-series'] === 'true';
    if (shown === undefined && !text && !series) return isEmpty(look) ? undefined : look;
    const separator = this.#input.styles.properties(this.#style(element), PROPERTIES).map((layer) => child(layer, 'chart:label-separator')).findLast((one) => one !== undefined);
    const format = formatCode(this.#dataStyle(this.#style(element)), this.#input.styles), { font, body } = this.#text(element);
    const isValue = shown === 'value' || shown === 'value-and-percentage';
    return defined<DataLabels>({
      showValue: ofBubble ? false : isValue, showSize: ofBubble && isValue ? true : undefined, showPercent: shown?.includes('percentage') ? true : undefined, showCategory: text ? true : undefined, showSeries: series ? true : undefined,
      showLegendKey: properties['chart:data-label-symbol'] === 'true' ? true : undefined, position: POSITIONS.read(properties['chart:label-position']),
      separator: child(separator, 'text:p', 'text:line-break') ? '\n' : textContent(child(separator, 'text:p')) || ' ', format: format === 'General' ? undefined : format, font, body, ...look,
    });
  }

  #trends(element: XmlElement): readonly Trendline[] | undefined {
    const found = [...elements(element, 'chart:regression-curve')].flatMap((curve): Trendline[] => {
      const properties = this.#properties(curve), type = TRENDS.read(properties['chart:regression-type'] ?? this.#properties(element)['chart:regression-type'] ?? 'linear'), equation = child(curve, 'chart:equation');
      if (!type) return [];
      return [defined<Trendline>({
        type, name: properties['chart:regression-name'], order: type === 'polynomial' ? integer(properties['chart:regression-max-degree']) ?? 2 : undefined, period: type === 'movingAverage' ? integer(properties['chart:regression-period']) ?? 2 : undefined,
        forward: number(properties['chart:regression-extrapolate-forward'] ?? properties['loext:regression-extrapolate-forward']) || undefined, backward: number(properties['chart:regression-extrapolate-backward'] ?? properties['loext:regression-extrapolate-backward']) || undefined,
        intercept: properties['chart:regression-force-intercept'] === 'true' ? number(properties['chart:regression-intercept-value']) ?? 0 : undefined,
        showEquation: equation?.attributes['chart:display-equation'] === 'true' ? true : undefined, showRSquared: equation?.attributes['chart:display-r-square'] === 'true' ? true : undefined, label: this.#equation(equation), ...this.#look(curve, { line: 'solid' }),
      })];
    });
    return found.length ? found : undefined;
  }

  #equation(element: XmlElement | undefined): ChartTitle | undefined {
    if (!element || (!this.#style(element) && !element.attributes['svg:x'])) return undefined;
    const format = formatCode(this.#dataStyle(this.#style(element)), this.#input.styles);
    return defined<ChartTitle>({ layout: this.#layout(element), format: format === 'General' ? undefined : format, ...this.#look(element), ...this.#text(element) });
  }

  #errors(element: XmlElement, own: Attributes): readonly ErrorBars[] | undefined {
    const found = [...elements(element, 'chart:error-indicator')].flatMap((indicator): ErrorBars[] => {
      const properties = { ...own, ...this.#properties(indicator) }, amount = ERRORS.read(properties['chart:error-category']);
      const plus = properties['chart:error-upper-indicator'] === 'true', minus = properties['chart:error-lower-indicator'] === 'true';
      if (!amount || (!plus && !minus)) return [];
      const value = number(amount === 'percentage' ? properties['chart:error-percentage'] ?? properties['chart:error-margin'] : properties['chart:error-upper-limit'] ?? properties['chart:error-lower-limit']);
      return [defined<ErrorBars>({
        direction: indicator.attributes['chart:dimension'] === 'x' ? 'x' : 'y', type: plus && minus ? 'both' : plus ? 'plus' : 'minus', amount, value: amount === 'deviation' || amount === 'error' ? (amount === 'deviation' ? 1 : undefined) : value,
        plus: amount === 'custom' ? this.#data(properties['chart:error-upper-range']) : undefined, minus: amount === 'custom' ? this.#data(properties['chart:error-lower-range']) : undefined, ...this.#look(indicator, { line: 'solid' }),
      })];
    });
    return found.length ? found : undefined;
  }
}
