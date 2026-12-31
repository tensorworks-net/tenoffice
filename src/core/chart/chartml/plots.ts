// The sixteen elements of kinds of charts (c:barChart, c:pie3DChart…). What they are made of is the same, so each is a
// kind and the list of its children in the order of the schema.
import type { ReadContext, WriteContext } from '../../drawing/ooxml/context.ts';
import { entryOf } from '../../entries.ts';
import { attribute, child, elements, isElement, xml, type XmlElement, type XmlNode } from '../../package/xml.ts';
import { placeable } from '../label-places.ts';
import type { ChartLook, DataLabels, Plot, PlotType, Series, UpDownBars } from '../model.ts';
import {
  byIndex, choice, extensions, fieldsOf, flag, number, parseNumber, readFields, string, struct, switchOf, whole, type Field,
} from './codec.ts';
import { FILTER } from './filter.ts';
import { looked } from './looks.ts';
import { isPie, readSeries, SHAPES, writeSeries } from './series.ts';
import { labels } from './titles.ts';

const f = fieldsOf<Plot>(), on = switchOf<Plot>();
const ofBars = fieldsOf<UpDownBars>();

const FIELDS: readonly Field<Plot>[] = [
  f('c:barDir', 'horizontal', {
    read: (element) => attribute(element, 'val') === 'bar' || undefined,
    write: (value, name) => xml(name, { val: value ? 'bar' : 'col' }),
  }, false),
  f('c:grouping', 'grouping', choice({ standard: 'standard', clustered: 'clustered', stacked: 'stacked', percentStacked: 'percentStacked' })),
  f('c:scatterStyle', 'scatterStyle', choice({
    none: 'none', line: 'line', lineMarker: 'lineMarker', marker: 'marker', smooth: 'smooth', smoothMarker: 'smoothMarker',
  }, 'marker'), 'lineMarker'),
  f('c:radarStyle', 'radarStyle', choice({ standard: 'standard', marker: 'marker', filled: 'filled' }, 'standard'), 'standard'),
  f('c:ofPieType', 'second', choice({ pie: 'pie', bar: 'bar' }, 'pie'), 'pie'),
  on('c:wireframe', 'wireframe'),
  on('c:varyColors', 'varyColors'),
  f('c:dLbls', 'labels', labels(false)),
  f('c:bubble3D', 'bubble3D', flag),
  f('c:bubbleScale', 'bubbleScale', whole),
  on('c:showNegBubbles', 'negativeBubbles'),
  f('c:sizeRepresents', 'sizeRepresents', choice({ area: 'area', w: 'width' }, 'area')),
  f('c:dropLines', 'dropLines', looked()),
  f('c:hiLowLines', 'highLowLines', looked()),
  f('c:upDownBars', 'upDownBars', struct<UpDownBars>(
    ofBars('c:gapWidth', 'gapWidth', whole), ofBars('c:upBars', 'up', looked()), ofBars('c:downBars', 'down', looked()),
  )),
  on('c:marker', 'markers'),
  f('c:smooth', 'smooth', flag),
  f('c:gapWidth', 'gapWidth', whole),
  f('c:overlap', 'overlap', whole),
  f('c:gapDepth', 'gapDepth', whole),
  f('c:shape', 'shape', SHAPES),
  f('c:splitType', 'splitBy', choice({ auto: 'auto', pos: 'position', val: 'value', percent: 'percent', cust: 'custom' }, 'auto')),
  f('c:splitPos', 'splitAt', number),
  f('c:custSplit', 'splitPoints', {
    read: (element) => [...elements(element, 'c:secondPiePt')].map((point) => parseNumber(attribute(point, 'val'))).filter((value) => value !== undefined),
    write: (value, name) => xml(name, null, value.map((val) => xml('c:secondPiePt', { val }))),
  }),
  f('c:secondPieSize', 'secondSize', whole),
  f('c:serLines', 'seriesLines', looked()),
  f('c:firstSliceAng', 'firstAngle', whole),
  f('c:holeSize', 'holeSize', whole),
  f('c:bandFmts', 'bands', {
    read: (element, context) => {
      const into: { bands?: Readonly<Record<number, ChartLook>> } = {};
      BANDS.read(element, into, context);
      return into.bands ?? {};
    },
    write: (bands, name, context) => xml(name, null, BANDS.write({ bands }, context) as XmlNode[]),
  }),
  extensions(),
];
const BANDS = byIndex<{ readonly bands?: Readonly<Record<number, ChartLook>> }>()('c:bandFmt', 'bands', looked());
const FIELD = new Map(FIELDS.map((field) => [field.name, field]));

interface Kind {
  readonly type: PlotType;
  readonly threeD?: boolean;
  readonly children: string;               // 'ser' and 'axId' among them: where the series and the axes go
}

const KINDS: Readonly<Record<string, Kind>> = {
  'c:areaChart': { type: 'area', children: 'grouping varyColors ser dLbls dropLines axId' },
  'c:area3DChart': { type: 'area', threeD: true, children: 'grouping varyColors ser dLbls dropLines gapDepth axId' },
  'c:lineChart': { type: 'line', children: 'grouping varyColors ser dLbls dropLines hiLowLines upDownBars marker smooth axId' },
  'c:line3DChart': { type: 'line', threeD: true, children: 'grouping varyColors ser dLbls dropLines gapDepth axId' },
  'c:stockChart': { type: 'stock', children: 'ser dLbls dropLines hiLowLines upDownBars axId' },
  'c:radarChart': { type: 'radar', children: 'radarStyle varyColors ser dLbls axId' },
  'c:scatterChart': { type: 'scatter', children: 'scatterStyle varyColors ser dLbls axId' },
  'c:pieChart': { type: 'pie', children: 'varyColors ser dLbls firstSliceAng' },
  'c:pie3DChart': { type: 'pie', threeD: true, children: 'varyColors ser dLbls' },
  'c:doughnutChart': { type: 'doughnut', children: 'varyColors ser dLbls firstSliceAng holeSize' },
  'c:barChart': { type: 'bar', children: 'barDir grouping varyColors ser dLbls gapWidth overlap serLines axId' },
  'c:bar3DChart': { type: 'bar', threeD: true, children: 'barDir grouping varyColors ser dLbls gapWidth gapDepth shape axId' },
  'c:ofPieChart': { type: 'ofPie', children: 'ofPieType varyColors ser dLbls gapWidth splitType splitPos custSplit secondPieSize serLines' },
  'c:surfaceChart': { type: 'surface', children: 'wireframe ser bandFmts axId' },
  'c:surface3DChart': { type: 'surface', threeD: true, children: 'wireframe ser bandFmts axId' },
  'c:bubbleChart': { type: 'bubble', children: 'varyColors ser dLbls bubbleScale showNegBubbles sizeRepresents axId' },
};
export const isPlot = (element: XmlElement): boolean => Object.hasOwn(KINDS, element.name);

// Series that a filter hides are in an extension of their plot, an element for each kind.
const filteredName = (type: PlotType): string => `c15:filtered${type[0]!.toUpperCase()}${type.slice(1)}Series`;

// There the cells are not in c:f but, so that no program takes the series for one that is shown, in an extension as well.
function withoutFormulas(element: XmlElement): XmlElement {
  const children = element.children.map((node) => (isElement(node) ? withoutFormulas(node) : node)), formula = children.find((node) => isElement(node) && node.name === 'c:f') as XmlElement | undefined;
  if (!formula) return { ...element, children };
  const cells = xml('c15:formulaRef', null, xml('c15:sqref', null, formula.children)), list = child({ ...element, children }, 'c:extLst');
  const own = [...elements(list)], filter = own.find((found) => attribute(found, 'uri') === FILTER);
  const all = xml('c:extLst', null, own.filter((found) => found !== filter), xml('c:ext', { uri: FILTER }, filter?.children, cells));
  return { ...element, children: [all, ...children.filter((node) => node !== formula && node !== list)] };
}

type Ordered = Series & { readonly order: number };

export function readPlot(element: XmlElement, id: string, context: ReadContext): { readonly plot: Plot; readonly series: readonly Ordered[] } {
  const { type, threeD, children } = entryOf(KINDS, element.name)!;
  const fields = [...children.split(' '), 'extLst'].flatMap((name) => FIELD.get(`c:${name}`) ?? []);
  const axes = [...elements(element, 'c:axId')].map((axis) => string.read(axis, context) ?? '');
  const standard = type !== 'bar' && children.startsWith('grouping'); // what lines and areas are where nothing is said
  const plot: Plot = { ...(standard && { grouping: 'standard' }), ...readFields(fields, element, context), id, type, ...(threeD && { threeD }), ...(axes.length && { axes }) };
  const shown = [...elements(element, 'c:ser')].map((series) => readSeries(series, id, type, context));
  const extension = [...elements(child(element, 'c:extLst'))].find((found) => attribute(found, 'uri') === FILTER);
  const hidden = [...elements(extension)].flatMap((filtered) =>
    [...elements(filtered, 'c15:ser')].map((series): Ordered => ({ ...readSeries(series, id, type, context), hidden: true })));
  if (!hidden.length) return { plot, series: shown };
  const { [FILTER]: _, ...extra } = plot.extra ?? {};
  const { extra: __, ...rest } = plot;
  return { plot: Object.keys(extra).length ? { ...rest, extra } : rest, series: [...shown, ...hidden] };
}

export const standsOnAxes = ({ type }: Plot): boolean =>
  Object.values(KINDS).some((kind) => kind.type === type && kind.children.endsWith('axId'));

// A pie may still have axes from an earlier type. ODF can give a scatter plot a depth
// axis, but its ChartML counterpart takes just two. Keep the third for surface plots.
export function withOfficeAxes(plot: Plot): Plot {
  const { type, threeD, axes } = plot;
  if (!axes?.length) return plot;
  const depth = type === 'surface' || (threeD && Object.values(KINDS).some((kind) => kind.type === type && kind.threeD));
  const count = !standsOnAxes(plot) ? 0 : depth ? 3 : 2;
  return axes.length > count ? { ...plot, axes: axes.slice(0, count) } : plot;
}

// Office does not open a file in which a c:bubbleChart has a c:bubble3D of its own, although the schema allows it: its series say it.
export function writePlot(plot: Plot, series: readonly Series[], axis: (id: string) => string, context: WriteContext): XmlElement {
  // The stock format requires exactly three or four visible line series. A line chart keeps the same series,
  // high-low lines and up-down bars when there are fewer or more (LibreOffice testEmptyCharts.odt).
  if (plot.type === 'stock') {
    const count = series.filter((one) => one.plot === plot.id && !one.hidden).length;
    if (count < 3 || count > 4) {
      context.warn?.({ message: 'Stock charts without three or four visible series are saved as line charts' });
      plot = { ...plot, type: 'line' };
    }
  }
  const [name, { children }] = Object.entries(KINDS).find(([, kind]) => kind.type === plot.type && !kind.threeD === !plot.threeD)
    ?? Object.entries(KINDS).find(([, kind]) => kind.type === plot.type)!;
  const placed = <T extends { readonly labels?: DataLabels }>(one: T): T => (one.labels ? { ...one, labels: placeable(one.labels, plot) } : one);
  const complete: Plot = placed(plot.grouping || plot.type === 'bar' ? plot : { ...plot, grouping: 'standard' }); // which has to be said, but of bars
  const own = [...series.entries()].filter(([, { plot: of }]) => of === plot.id).map(([order, one]) => [order, placed(plot.bubble3D === undefined ? one : { bubble3D: plot.bubble3D, ...one })] as const);
  const hidden = own.filter(([, { hidden: is }]) => is);
  const labelled = isPie(plot.type) ? f('c:dLbls', 'labels', labels(true)) : FIELD.get('c:dLbls')!;
  const written = children.split(' ').flatMap((part): readonly (XmlNode | undefined)[] => {
    if (part === 'ser') return own.filter(([, one]) => !one.hidden).map(([order, one]) => writeSeries(one, order, plot.type, 'c:ser', context));
    if (part === 'axId') return (plot.axes ?? []).map((id) => xml('c:axId', { val: axis(id) }));
    return (part === 'dLbls' ? labelled : FIELD.get(`c:${part}`)!).write(complete, context);
  });
  const filtered = hidden.length > 0 && xml('c:ext', { uri: FILTER },
    hidden.map(([order, one]) => xml(filteredName(plot.type), null, withoutFormulas(writeSeries(one, order, plot.type, 'c15:ser', context)))));
  const extension = FIELD.get('c:extLst')!.write(plot, context)[0] as XmlElement | undefined;
  return xml(name, null, written as XmlNode[], (filtered || extension) && xml('c:extLst', null, extension?.children as XmlNode[], filtered));
}
