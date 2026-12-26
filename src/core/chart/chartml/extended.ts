// cx:chartSpace: the kinds of charts Office 2016 added. They have a format of their own, in which each series names a
// layout and a block of data. Histograms and Pareto charts are a 'clusteredColumn' whose values are put in bins.
import type { ReadContext, WriteContext } from '../../drawing/ooxml/context.ts';
import { readColor, writeColor } from '../../drawing/ooxml/color.ts';
import { bool, defined, number, words } from '../../drawing/ooxml/values.ts';
import { equal } from '../../equal.ts';
import { attribute, child, elements, textContent, xml, type XmlElement, type XmlNode } from '../../package/xml.ts';
import type {
  Axis, Bins, BuiltInUnit, Chart, ChartData, ChartLook, ChartTitle, DataLabel, DataLabels, DataPoint, DataValue, ExtendedPlotType, LabelLook, Legend,
  Plot, Regions, Series,
} from '../model.ts';
import { simpleText } from '../paint/number.ts';
import { extensions, kept, type Field, type Mutable } from './codec.ts';
import { numbered } from './data.ts';
import { look, readRich, textLook, writeRich } from './looks.ts';

const LAYOUTS = words({
  waterfall: 'waterfall', treemap: 'treemap', sunburst: 'sunburst', clusteredColumn: 'histogram', paretoLine: 'paretoLine', boxWhisker: 'boxWhisker',
  funnel: 'funnel', regionMap: 'map',
} satisfies Record<string, ExtendedPlotType>);
const ALIGN = words({ ctr: 'center', min: 'start', max: 'end' });
const SIDES = words({ t: 'top', b: 'bottom', l: 'left', r: 'right' });
const LABEL_POSITIONS = words({
  bestFit: 'bestFit', b: 'bottom', ctr: 'center', inBase: 'insideBase', inEnd: 'insideEnd', l: 'left', outEnd: 'outsideEnd', r: 'right', t: 'top',
});
const TICKS = words({ cross: 'cross', none: 'none', in: 'inside', out: 'outside' });
const PARENTS = words({ none: 'none', banner: 'banner', overlapping: 'overlapping' });
const REGION_LABELS = words({ none: 'none', bestFitOnly: 'bestFit', showAll: 'all' });

const LOOK = look<ChartLook>('cx:spPr'), TEXT = textLook('cx:txPr'), EXTENSIONS = extensions<{ extra?: Chart['extra'] }>({}, 'cx:extLst');

// Fields read into a new object, and written from one.
const readAll = <T extends object>(element: XmlElement, context: ReadContext, ...fields: readonly Field<T>[]): Mutable<T> => {
  const into: Mutable<T> = {};
  for (const field of fields) field.read(element, into, context);
  return into;
};
const writeAll = <T extends object>(value: T, context: WriteContext, ...fields: readonly Field<T>[]): XmlNode[] =>
  fields.flatMap((field) => field.write(value, context)).filter((node) => node !== undefined);

// ---- data ----

function readDimension(element: XmlElement | undefined, context: ReadContext): ChartData | undefined {
  if (!element) return undefined;
  const numeric = element.name === 'cx:numDim', formula = child(element, 'cx:f');
  const levels = [...elements(element, 'cx:lvl')].map((level): DataValue[] => {
    const values: DataValue[] = Array.from({ length: Math.min(number(attribute(level, 'ptCount')) ?? 0, 1 << 20) }, () => null);
    for (const point of elements(level, 'cx:pt')) {
      const index = number(attribute(point, 'idx')), text = textContent(point);
      if (index !== undefined && index >= 0 && index < values.length) values[index] = numeric ? number(text) ?? (text.trim() || null) : text;
    }
    return values;
  });
  const [values = [], ...outer] = levels;
  return defined<ChartData>({
    formula: formula && textContent(formula),
    values,
    levels: outer.length ? outer : undefined,
    format: attribute(child(element, 'cx:lvl'), 'formatCode'),
    byRow: attribute(formula, 'dir') === 'row' || undefined,
    ...readAll<{ extra?: Chart['extra'] }>(element, context, kept('cx:nf')),
  });
}

// Categories are words here: dates and numbers are said as their format shows them. And among the values are only numbers: PowerPoint does not
// open a file with an error or a word there.
function writeDimension(data: ChartData | undefined, name: 'cx:numDim' | 'cx:strDim', type: string, context: WriteContext, date1904?: boolean): XmlElement | undefined {
  const said = (value: number | string): string => (name === 'cx:strDim' && data?.format && typeof value === 'number' ? simpleText(value, data.format, date1904) : String(value));
  const shown = (level: readonly DataValue[]): readonly DataValue[] => (name === 'cx:strDim' ? level : numbered(level).map((value) => (typeof value === 'number' ? value : null)));
  return data && xml(name, { type },
    data.formula !== undefined && xml('cx:f', { dir: data.byRow ? 'row' : undefined }, data.formula),
    writeAll(data, context, kept('cx:nf')),
    (data.values.length || data.levels ? [data.values, ...(data.levels ?? [])] : []).map((level) =>
      xml('cx:lvl', { ptCount: level.length, formatCode: name === 'cx:numDim' ? data.format : undefined },
        shown(level).map((value, idx) => value !== null && xml('cx:pt', { idx }, said(value))))));
}

const VALUES = ['val', 'size', 'colorVal']; // what the numbers are called depends on the kind of chart

const readName = (tx: XmlElement | undefined): ChartData | undefined => {
  const data = child(tx, 'cx:txData'), formula = child(data, 'cx:f'), value = child(data, 'cx:v');
  return data && defined<ChartData>({
    formula: formula && textContent(formula), values: value ? [textContent(value)] : [], byRow: attribute(formula, 'dir') === 'row' || undefined,
  });
};
const writeName = (name: ChartData): XmlElement => xml('cx:tx', null, xml('cx:txData', null,
  name.formula !== undefined && xml('cx:f', { dir: name.byRow ? 'row' : undefined }, name.formula),
  name.values.length > 0 && xml('cx:v', null, String(name.values[0] ?? ''))));

// ---- titles and labels ----

// Some versions of Excel leave the words of a title only in the text that says how it looks.
function readTitle(element: XmlElement, context: ReadContext): ChartTitle {
  const tx = child(element, 'cx:tx'), look = child(element, 'cx:txPr');
  const rich = tx ? child(tx, 'cx:rich') : look && textContent(look).trim() ? look : undefined;
  return defined<ChartTitle>({
    ...(rich ? readRich(rich, context) : { ...defined<ChartTitle>({ source: readName(tx) }), ...readAll<ChartTitle>(element, context, TEXT) }),
    side: SIDES.read(attribute(element, 'pos')),
    align: ALIGN.read(attribute(element, 'align')),
    overlay: bool(attribute(element, 'overlay')),
    ...readAll<ChartTitle>(element, context, LOOK, EXTENSIONS),
  });
}

const writeTitle = (title: ChartTitle, name: string, context: WriteContext): XmlElement => xml(name, {
  pos: SIDES.write(title.side), align: ALIGN.write(title.align), overlay: title.overlay,
},
  title.text ? xml('cx:tx', null, writeRich(title.text, title, 'cx:rich', context)) : title.source && writeName(title.source),
  writeAll<ChartTitle>(title, context, LOOK), !title.text && writeAll<ChartTitle>(title, context, TEXT), writeAll<ChartTitle>(title, context, EXTENSIONS));

function readLabel(element: XmlElement, context: ReadContext): LabelLook {
  const format = child(element, 'cx:numFmt'), shown = child(element, 'cx:visibility'), separator = child(element, 'cx:separator');
  return defined<LabelLook>({
    format: attribute(format, 'formatCode'),
    formatLinked: bool(attribute(format, 'sourceLinked')),
    position: LABEL_POSITIONS.read(attribute(element, 'pos')),
    showSeries: bool(attribute(shown, 'seriesName')),
    showCategory: bool(attribute(shown, 'categoryName')),
    showValue: bool(attribute(shown, 'value')),
    separator: separator && textContent(separator),
    ...readAll<LabelLook>(element, context, LOOK, TEXT, EXTENSIONS),
  });
}

const writeFormat = ({ format, formatLinked }: { readonly format?: string; readonly formatLinked?: boolean }): XmlElement | undefined =>
  (format === undefined ? undefined : xml('cx:numFmt', { formatCode: format, sourceLinked: formatLinked ?? false }));

const writeLabel = (label: LabelLook, context: WriteContext): XmlNode[] => [
  writeFormat(label), ...writeAll<LabelLook>(label, context, LOOK, TEXT),
  label.showSeries === undefined && label.showCategory === undefined && label.showValue === undefined ? undefined
    : xml('cx:visibility', { seriesName: label.showSeries, categoryName: label.showCategory, value: label.showValue }),
  label.separator === undefined ? undefined : xml('cx:separator', null, label.separator),
].filter((node) => node !== undefined);

function readLabels(element: XmlElement, context: ReadContext): DataLabels {
  const points: Record<number, DataLabel> = {};
  for (const label of elements(element, 'cx:dataLabel')) points[number(attribute(label, 'idx')) ?? 0] = readLabel(label, context);
  for (const label of elements(element, 'cx:dataLabelHidden')) points[number(attribute(label, 'idx')) ?? 0] = { hidden: true };
  return { ...readLabel(element, context), ...(Object.keys(points).length && { points }) };
}

function writeLabels(labels: DataLabels, context: WriteContext): XmlElement {
  const points = Object.entries(labels.points ?? {});
  return xml('cx:dataLabels', { pos: LABEL_POSITIONS.write(labels.position) },
    writeLabel(labels, context),
    points.filter(([, { hidden }]) => !hidden).map(([idx, label]) =>
      xml('cx:dataLabel', { idx, pos: LABEL_POSITIONS.write(label.position) }, writeLabel(label, context), writeAll(label, context, EXTENSIONS))),
    points.filter(([, { hidden }]) => hidden).map(([idx]) => xml('cx:dataLabelHidden', { idx })),
    writeAll(labels, context, EXTENSIONS));
}

// ---- series ----

const CLOSED = words({ l: 'left', r: 'right' });
const autoOr = (text: string | undefined): number | 'auto' | undefined => (text === 'auto' ? text : number(text));

function readBins(element: XmlElement | undefined): Bins | undefined {
  return element && defined<Bins>({
    closed: CLOSED.read(attribute(element, 'intervalClosed')),
    underflow: autoOr(attribute(element, 'underflow')),
    overflow: autoOr(attribute(element, 'overflow')),
    size: number(attribute(child(element, 'cx:binSize'), 'val') ?? textContent(child(element, 'cx:binSize'))),
    count: number(attribute(child(element, 'cx:binCount'), 'val') ?? textContent(child(element, 'cx:binCount'))),
  });
}

const writeBins = (bins: Bins): XmlElement => xml('cx:binning', { intervalClosed: CLOSED.write(bins.closed), underflow: bins.underflow, overflow: bins.overflow },
  bins.size !== undefined ? xml('cx:binSize', { val: bins.size }) : bins.count !== undefined && xml('cx:binCount', { val: bins.count }));

type RegionColor = NonNullable<Regions['colors']>[number];
const COLORS = [['cx:minColor', 'cx:min'], ['cx:midColor', 'cx:mid'], ['cx:maxColor', 'cx:max']] as const;

function readRegions(series: XmlElement, data: XmlElement | undefined, context: ReadContext): Regions | undefined {
  const geography = child(series, 'cx:layoutPr', 'cx:geography'), colors = child(series, 'cx:valueColors'), positions = child(series, 'cx:valueColorPositions');
  const dimension = (type: string): ChartData | undefined => readDimension([...elements(data, 'cx:strDim')].find((of) => attribute(of, 'type') === type), context);
  const place = (name: string): RegionColor['at'] => {
    const at = child(positions, name) ?? child(positions, `${name}Position`);
    const value = number(attribute(child(at, 'cx:number') ?? child(at, 'cx:percent'), 'val'));
    return at && (value === undefined ? 'extreme' : child(at, 'cx:number') ? { number: value } : { percent: value });
  };
  const all = COLORS.map(([color, at]) => defined<RegionColor>({ color: readColor(child(colors, color)), at: place(at) }));
  const middle = Object.keys(all[1]!).length > 0 || attribute(positions, 'count') === '3';
  const regions = defined<Regions>({
    entities: dimension('entityId'),
    colorNames: dimension('colorStr'),
    labels: REGION_LABELS.read(attribute(child(series, 'cx:layoutPr', 'cx:regionLabelLayout'), 'val')),
    colors: colors || positions ? all.filter((_, i) => i !== 1 || middle) : undefined,
    ...(geography && { extra: readAll<{ extra?: Chart['extra'] }>(child(series, 'cx:layoutPr')!, context, kept('cx:geography')).extra!['cx:geography'] }),
  });
  return Object.keys(regions).length ? regions : undefined;
}

function writeRegionColors(colors: readonly RegionColor[]): XmlElement[] {
  const names = colors.length > 2 ? COLORS : [COLORS[0], COLORS[2]];
  const place = (at: RegionColor['at'], name: string): XmlElement | undefined => at && xml(`${name}Position`, null,
    at === 'extreme' ? xml('cx:extremeValue') : 'number' in at ? xml('cx:number', { val: at.number }) : xml('cx:percent', { val: at.percent }));
  return [
    ...(colors.some(({ color }) => color) ? [xml('cx:valueColors', null, colors.map(({ color }, i) => color && xml(names[i]![0], null, writeColor(color))))] : []),
    ...(colors.some(({ at }) => at) ? [xml('cx:valueColorPositions', { count: colors.length }, colors.map(({ at }, i) => place(at, names[i]![1])))] : []),
  ];
}

function readSeries(element: XmlElement, position: number, plot: string, data: XmlElement | undefined, context: ReadContext): Series {
  const properties = child(element, 'cx:layoutPr'), shown = child(properties, 'cx:visibility'), labels = child(element, 'cx:dataLabels');
  const points: Record<number, DataPoint> = {};
  for (const point of elements(element, 'cx:dataPt')) points[number(attribute(point, 'idx')) ?? 0] = readAll<DataPoint>(point, context, LOOK, EXTENSIONS);
  const values = [...elements(data, 'cx:numDim')].find((of) => VALUES.includes(attribute(of, 'type') ?? ''));
  const totals = child(properties, 'cx:subtotals'), axes = [...elements(element, 'cx:axisId')].map((axis) => attribute(axis, 'val') ?? textContent(axis));
  return defined<Series>({
    plot,
    index: number(attribute(element, 'formatIdx')) ?? position,
    id: attribute(element, 'uniqueId'),
    owner: number(attribute(element, 'ownerIdx')),
    hidden: bool(attribute(element, 'hidden')) || undefined,
    name: readName(child(element, 'cx:tx')),
    categories: readDimension([...elements(data, 'cx:strDim')].find((of) => attribute(of, 'type') === 'cat'), context),
    values: readDimension(values, context),
    points: Object.keys(points).length ? points : undefined,
    labels: labels && readLabels(labels, context),
    axes: axes.length ? axes : undefined,
    parentLabels: PARENTS.read(attribute(child(properties, 'cx:parentLabelLayout'), 'val')),
    connectorLines: bool(attribute(shown, 'connectorLines')),
    meanLine: bool(attribute(shown, 'meanLine')),
    meanMarker: bool(attribute(shown, 'meanMarker')),
    innerPoints: bool(attribute(shown, 'nonoutliers')),
    outliers: bool(attribute(shown, 'outliers')),
    aggregate: child(properties, 'cx:aggregation') ? true : undefined,
    bins: readBins(child(properties, 'cx:binning')),
    quartiles: words({ inclusive: 'inclusive', exclusive: 'exclusive' }).read(attribute(child(properties, 'cx:statistics'), 'quartileMethod')),
    subtotals: totals && [...elements(totals, 'cx:idx')].map((idx) => number(attribute(idx, 'val')) ?? 0),
    regions: readRegions(element, data, context),
    ...readAll<Series>(element, context, LOOK, EXTENSIONS),
  });
}

function writeSeries(series: Series, type: ExtendedPlotType, data: number | undefined, context: WriteContext): XmlElement {
  const { connectorLines, meanLine, meanMarker, innerPoints: nonoutliers, outliers, regions } = series;
  const shown = { connectorLines, meanLine, meanMarker, nonoutliers, outliers };
  const properties = [
    series.parentLabels && xml('cx:parentLabelLayout', { val: PARENTS.write(series.parentLabels) }),
    regions?.labels && xml('cx:regionLabelLayout', { val: REGION_LABELS.write(regions.labels) }),
    Object.values(shown).some((value) => value !== undefined) && xml('cx:visibility', shown),
    series.aggregate ? xml('cx:aggregation') : series.bins && writeBins(series.bins),
    regions?.extra !== undefined && writeAll({ extra: { 'cx:geography': regions.extra } }, context, kept('cx:geography')),
    series.quartiles && xml('cx:statistics', { quartileMethod: series.quartiles }),
    series.subtotals && xml('cx:subtotals', null, series.subtotals.map((val) => xml('cx:idx', { val }))),
  ];
  return xml('cx:series', { layoutId: LAYOUTS.write(type), hidden: series.hidden, ownerIdx: series.owner, uniqueId: series.id, formatIdx: series.index },
    series.name && writeName(series.name),
    writeAll<Series>(series, context, LOOK),
    regions?.colors && writeRegionColors(regions.colors),
    Object.entries(series.points ?? {}).map(([idx, point]) => xml('cx:dataPt', { idx }, writeAll(point, context, LOOK, EXTENSIONS))),
    series.labels && writeLabels(series.labels, context),
    data !== undefined && xml('cx:dataId', { val: data }),
    properties.some(Boolean) && xml('cx:layoutPr', null, properties),
    series.axes?.map((val) => xml('cx:axisId', { val })),
    writeAll<Series>(series, context, EXTENSIONS));
}

// ---- axes ----

const MARKS = [['cx:majorTickMarks', 'majorTicks'], ['cx:minorTickMarks', 'minorTicks']] as const;

function readAxis(element: XmlElement, context: ReadContext): Axis {
  const categories = child(element, 'cx:catScaling'), values = child(element, 'cx:valScaling'), units = child(element, 'cx:units');
  const label = child(units, 'cx:unitsLabel'), title = child(element, 'cx:title'), format = child(element, 'cx:numFmt');
  const lines = (name: string): ChartLook | undefined => {
    const found = child(element, name);
    return found && readAll<ChartLook>(found, context, LOOK, EXTENSIONS);
  };
  const [majorTicks, minorTicks] = MARKS.map(([name]) => {
    const found = child(element, name);
    return found ? TICKS.read(attribute(found, 'type')) ?? 'cross' : 'none';
  });
  return defined<Axis>({
    id: attribute(element, 'id') ?? '',
    type: categories ? 'category' : 'value',
    hidden: bool(attribute(element, 'hidden')) || undefined,
    gapWidth: number(attribute(categories, 'gapWidth')),
    min: number(attribute(values, 'min')),
    max: number(attribute(values, 'max')),
    majorUnit: number(attribute(values, 'majorUnit')),
    minorUnit: number(attribute(values, 'minorUnit')),
    title: title && readTitle(title, context),
    displayUnits: units && {
      unit: (attribute(units, 'unit') ?? 'thousands') as BuiltInUnit,
      ...(label && { label: readTitle(label, context) }),
    },
    majorGridlines: lines('cx:majorGridlines'),
    minorGridlines: lines('cx:minorGridlines'),
    majorTicks, minorTicks,
    labels: child(element, 'cx:tickLabels') ? undefined : 'none',
    format: attribute(format, 'formatCode'),
    formatLinked: bool(attribute(format, 'sourceLinked')),
    ...readAll<Axis>(element, context, LOOK, TEXT, EXTENSIONS),
  });
}

function writeAxis(axis: Axis, context: WriteContext): XmlElement {
  const lines = (name: string, look: ChartLook | undefined): XmlElement | undefined => look && xml(name, null, writeAll(look, context, LOOK, EXTENSIONS));
  return xml('cx:axis', { id: axis.id, hidden: axis.hidden },
    axis.type === 'value'
      ? xml('cx:valScaling', { max: axis.max, min: axis.min, majorUnit: axis.majorUnit, minorUnit: axis.minorUnit })
      : xml('cx:catScaling', { gapWidth: axis.gapWidth }),
    axis.title && writeTitle(axis.title, 'cx:title', context),
    axis.displayUnits && xml('cx:units', { unit: axis.displayUnits.unit }, axis.displayUnits.label && writeTitle(axis.displayUnits.label, 'cx:unitsLabel', context)),
    lines('cx:majorGridlines', axis.majorGridlines),
    lines('cx:minorGridlines', axis.minorGridlines),
    MARKS.map(([name, key]) => axis[key] !== undefined && axis[key] !== 'none' && xml(name, { type: TICKS.write(axis[key]) })),
    axis.labels !== 'none' && xml('cx:tickLabels'),
    writeFormat(axis),
    writeAll<Axis>(axis, context, LOOK, TEXT, EXTENSIONS));
}

// ---- the chart ----

const KEPT = ['cx:clrMapOvr', 'cx:fmtOvrs', 'cx:printSettings'].map((name) => kept<Chart>(name));

export function readExtendedChart(root: XmlElement, context: ReadContext): Chart {
  const chart = child(root, 'cx:chart'), area = child(chart, 'cx:plotArea'), region = child(area, 'cx:plotAreaRegion');
  const surface = child(region, 'cx:plotSurface'), title = child(chart, 'cx:title'), legend = child(chart, 'cx:legend');
  const data = new Map([...elements(child(root, 'cx:chartData'), 'cx:data')].map((block) => [attribute(block, 'id'), block]));
  const plots: Plot[] = [];
  const series = [...elements(region, 'cx:series')].flatMap((element, position): Series[] => {
    const type = LAYOUTS.read(attribute(element, 'layoutId'));
    if (!type) return [];
    let plot = plots.find((other) => other.type === type);
    if (!plot) plots.push(plot = { id: `p${plots.length}`, type });
    return [readSeries(element, position, plot.id, data.get(attribute(child(element, 'cx:dataId'), 'val')), context)];
  });
  const background = surface ? readAll<ChartLook>(surface, context, LOOK) : {};
  const plotArea = { ...(area && readAll<ChartLook>(area, context, LOOK, EXTENSIONS)), ...background };
  const look = readAll<ChartLook>(root, context, LOOK);
  return {
    ...readAll<Chart>(root, context, TEXT, ...KEPT, EXTENSIONS),
    plots, series,
    axes: [...elements(area, 'cx:axis')].map((axis) => readAxis(axis, context)),
    ...(title ? { title: readTitle(title, context) } : { noAutoTitle: true }),
    ...(legend && {
      legend: defined<Legend>({
        position: SIDES.read(attribute(legend, 'pos')), align: ALIGN.read(attribute(legend, 'align')), overlay: bool(attribute(legend, 'overlay')),
        ...readAll<Legend>(legend, context, LOOK, TEXT, EXTENSIONS),
      }),
    }),
    ...(Object.keys(plotArea).length && { plotArea }),
    ...(Object.keys(look).length && { area: look }),
  };
}

export function writeExtendedChart(chart: Chart, context: WriteContext, workbook?: XmlElement): XmlElement {
  const type = new Map(chart.plots.map((plot) => [plot.id, plot.type as ExtendedPlotType]));
  const blocks: { readonly key: unknown; readonly element: XmlElement }[] = [];
  const written = chart.series.map((series) => {
    const kind = type.get(series.plot)!, { categories, values, regions } = series;
    const key = [categories, values, regions?.entities, regions?.colorNames];
    let data = key.some(Boolean) ? blocks.findIndex((block) => equal(block.key, key)) : undefined;
    if (data === -1) {
      data = blocks.length;
      blocks.push({
        key,
        element: xml('cx:data', { id: data },
          writeDimension(categories, 'cx:strDim', 'cat', context, chart.date1904),
          writeDimension(regions?.colorNames, 'cx:strDim', 'colorStr', context),
          writeDimension(regions?.entities, 'cx:strDim', 'entityId', context),
          writeDimension(values, 'cx:numDim', kind === 'map' ? 'colorVal' : kind === 'treemap' || kind === 'sunburst' ? 'size' : 'val', context)),
      });
    }
    return writeSeries(series, kind, data, context);
  });
  const { legend, plotArea } = chart;
  return xml('cx:chartSpace', null,
    xml('cx:chartData', null, workbook, blocks.map(({ element }) => element)),
    xml('cx:chart', null,
      chart.title && writeTitle(chart.title, 'cx:title', context),
      xml('cx:plotArea', null,
        xml('cx:plotAreaRegion', null, plotArea && xml('cx:plotSurface', null, writeAll<ChartLook>(plotArea, context, LOOK)), written),
        chart.axes.map((axis) => writeAxis(axis, context)),
        plotArea && writeAll(plotArea, context, EXTENSIONS)),
      legend && xml('cx:legend', { pos: SIDES.write(legend.position as 'top'), align: ALIGN.write(legend.align), overlay: legend.overlay },
        writeAll<Legend>(legend, context, LOOK, TEXT, EXTENSIONS))),
    writeAll<ChartLook>(chart.area ?? {}, context, LOOK),
    writeAll<Chart>(chart, context, TEXT, ...KEPT, EXTENSIONS));
}
