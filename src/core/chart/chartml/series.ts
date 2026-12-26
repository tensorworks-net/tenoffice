// c:ser, in all of its nine kinds: the fields are the same wherever they occur, in one order.
import { withoutSizes, withSizes } from '../bubble-sizes.ts';
import type { DataPoint, ErrorBars, Marker, PictureOptions, PlotType, Series, Trendline } from '../model.ts';
import type { ReadContext, WriteContext } from '../../drawing/ooxml/context.ts';
import { readColor, writeColor } from '../../drawing/ooxml/color.ts';
import { child, isElement, textContent, xml, type XmlElement } from '../../package/xml.ts';
import {
  byIndex, choice, content, extensions, fieldsOf, flag, listOf, number, readFields, struct, switchOf, whole, writeFields, type Codec, type Field,
} from './codec.ts';
import { data, nameData } from './data.ts';
import { FILTER, type FileSeries, type HiddenPoint } from './filter.ts';
import { look } from './looks.ts';
import { labelRange, labels, pointLabel, trendlineLabel } from './titles.ts';

const ofPicture = fieldsOf<PictureOptions>();
export const pictureOptions = struct<PictureOptions>(
  ofPicture('c:applyToFront', 'front', flag),
  ofPicture('c:applyToSides', 'sides', flag),
  ofPicture('c:applyToEnd', 'end', flag),
  ofPicture('c:pictureFormat', 'format', choice({ stretch: 'stretch', stack: 'stack', stackScale: 'stackScale' })),
  ofPicture('c:pictureStackUnit', 'unit', number),
);

const ofMarker = fieldsOf<Marker>();
export const marker = struct<Marker>(
  ofMarker('c:symbol', 'symbol', choice({
    none: 'none', auto: 'auto', circle: 'circle', dash: 'dash', diamond: 'diamond', dot: 'dot', picture: 'picture', plus: 'plus',
    square: 'square', star: 'star', triangle: 'triangle', x: 'x',
  })),
  ofMarker('c:size', 'size', whole),
  look(), extensions(),
);

export const SHAPES = choice({ box: 'box', cylinder: 'cylinder', cone: 'cone', coneToMax: 'coneToMax', pyramid: 'pyramid', pyramidToMax: 'pyramidToMax' }, 'box');

// The color of negative bars: a fill in an extension of Excel 2010.
const invertedColor: Codec<NonNullable<Series['invertedColor']>> = {
  read: (element) => readColor(child(element, 'c14:spPr', 'a:solidFill')),
  write: (value, name) => xml(name, null, xml('c14:spPr', null, xml('a:solidFill', null, writeColor(value)))),
};
const INVERTED = '{6F2FDCE9-48DA-4B69-8628-5D25D57E5C99}';

const ofPoint = fieldsOf<DataPoint>();
const point = struct<DataPoint>(
  ofPoint('c:invertIfNegative', 'invertIfNegative', flag),
  ofPoint('c:marker', 'marker', marker),
  ofPoint('c:bubble3D', 'bubble3D', flag),
  ofPoint('c:explosion', 'explosion', whole),
  look(),
  ofPoint('c:pictureOptions', 'picture', pictureOptions),
  extensions({ [INVERTED]: [ofPoint('c14:invertSolidFillFmt', 'invertedColor', invertedColor)] }),
);

const ofTrendline = fieldsOf<Trendline>();
const trendline = struct<Trendline>(
  ofTrendline('c:name', 'name', content),
  look(),
  ofTrendline('c:trendlineType', 'type', choice({
    linear: 'linear', exp: 'exponential', log: 'logarithmic', poly: 'polynomial', power: 'power', movingAvg: 'movingAverage',
  }, 'linear'), 'linear'),
  ofTrendline('c:order', 'order', whole),
  ofTrendline('c:period', 'period', whole),
  ofTrendline('c:forward', 'forward', number),
  ofTrendline('c:backward', 'backward', number),
  ofTrendline('c:intercept', 'intercept', number),
  switchOf<Trendline>()('c:dispRSqr', 'showRSquared'),
  switchOf<Trendline>()('c:dispEq', 'showEquation'),
  ofTrendline('c:trendlineLbl', 'label', trendlineLabel),
  extensions(),
);

const ofErrorBars = fieldsOf<ErrorBars>();
const errorBars = struct<ErrorBars>(
  ofErrorBars('c:errDir', 'direction', choice({ x: 'x', y: 'y' })),
  ofErrorBars('c:errBarType', 'type', choice({ both: 'both', plus: 'plus', minus: 'minus' }, 'both'), 'both'),
  ofErrorBars('c:errValType', 'amount', choice({ fixedVal: 'fixed', percentage: 'percentage', stdDev: 'deviation', stdErr: 'error', cust: 'custom' }, 'fixed'), 'fixed'),
  switchOf<ErrorBars>()('c:noEndCap', 'noEndCap'),
  ofErrorBars('c:plus', 'plus', data(true)),
  ofErrorBars('c:minus', 'minus', data(true)),
  ofErrorBars('c:val', 'value', number),
  look(), extensions(),
);

// A point that the filter hides, with the same elements as any other, but in the names of Excel 2013 and in another order.
const OF_HIDDEN = ['c:spPr', 'c:explosion', 'c:invertIfNegative', 'c:bubble3D', 'c:marker'];
const newerName = ({ name, ...element }: XmlElement): XmlElement => ({ ...element, name: name.replace('c:', 'c15:') });
const hiddenPoint: Codec<HiddenPoint> = {
  read(element, context) {
    const same = { ...element, children: element.children.map((node) => (isElement(node) ? { ...node, name: node.name.replace('c15:', 'c:') } : node)) };
    const look = point.read(same, context), text = child(same, 'c:dLbl'), label = text && pointLabel.read(text, context);
    return { cell: textContent(child(same, 'c:sqref')), ...(look && Object.keys(look).length && { look }), ...(label && { label }) };
  },
  write({ cell, look, label }, name, context) {
    const written = look ? point.write(look, 'c:dPt', context)?.children.filter(isElement) ?? [] : [];
    const text = label && pointLabel.write(label, 'c:dLbl', context);
    return xml(name, null, xml('c15:sqref', null, cell), OF_HIDDEN.flatMap((part) => written.filter((one) => one.name === part).map(newerName)),
      text && newerName({ ...text, children: [xml('c:idx', { val: 0 }), ...text.children] }));
  },
};
const HIDDEN = listOf<FileSeries>()('c15:categoryFilterException', 'hiddenPoints', hiddenPoint);
const hiddenPoints: Field<FileSeries> = {
  name: 'c15:categoryFilterExceptions',
  read(parent, into, context) {
    const list = child(parent, 'c15:categoryFilterExceptions');
    if (list) HIDDEN.read(list, into, context);
  },
  write: (from, context) => (from.hiddenPoints?.length ? [xml('c15:categoryFilterExceptions', null, HIDDEN.write(from, context) as XmlElement[])] : []),
};

const f = fieldsOf<FileSeries>();

// The text that labels take from cells belongs to the series in the file, and to its labels here.
const range: Field<FileSeries> = {
  name: 'c15:datalabelsRange',
  read(parent, into, context) {
    const element = child(parent, 'c15:datalabelsRange');
    const found = element && labelRange.read(element, context);
    if (found) into.labels = { ...into.labels, range: found };
  },
  write: ({ labels: own }, context) => (own?.range ? [labelRange.write(own.range, 'c15:datalabelsRange', context)] : []),
};

const labelled = (pies: boolean): Field<FileSeries> => {
  const field = f('c:dLbls', 'labels', labels(pies));
  return { ...field, write: (from, context) => (from.labels && Object.keys(from.labels).some((key) => key !== 'range') ? field.write(from, context) : []) };
};

const FIELDS: readonly Field<FileSeries>[] = [
  f('c:tx', 'name', nameData),
  look(),
  switchOf<FileSeries>()('c:invertIfNegative', 'invertIfNegative'),
  f('c:pictureOptions', 'picture', pictureOptions),
  f('c:marker', 'marker', marker),
  f('c:explosion', 'explosion', whole),
  byIndex<FileSeries>()('c:dPt', 'points', point),
  labelled(false),
  listOf<FileSeries>()('c:trendline', 'trendlines', trendline),
  listOf<FileSeries>()('c:errBars', 'errorBars', errorBars),
  f('c:cat', 'categories', data()),
  f('c:val', 'values', data(true)),
  f('c:xVal', 'categories', data()),
  f('c:yVal', 'values', data(true)),
  f('c:shape', 'shape', SHAPES),
  switchOf<FileSeries>()('c:smooth', 'smooth'),
  f('c:bubbleSize', 'sizes', data(true)),
  switchOf<FileSeries>()('c:bubble3D', 'bubble3D'),
  extensions({
    [INVERTED]: [f('c14:invertSolidFillFmt', 'invertedColor', invertedColor)],
    [FILTER]: [range, hiddenPoints],
  }),
];

// The elements a series may have in each kind of plot. What it has beyond that is from a kind it was before.
const ALWAYS = 'c:tx c:spPr c:extLst';
const ALLOWED: Readonly<Partial<Record<PlotType, string>>> = {
  bar: 'c:invertIfNegative c:pictureOptions c:dPt c:dLbls c:trendline c:errBars c:cat c:val c:shape',
  line: 'c:marker c:dPt c:dLbls c:trendline c:errBars c:cat c:val c:smooth',
  stock: 'c:marker c:dPt c:dLbls c:trendline c:errBars c:cat c:val c:smooth',
  area: 'c:pictureOptions c:dPt c:dLbls c:trendline c:errBars c:cat c:val',
  pie: 'c:explosion c:dPt c:dLbls c:cat c:val',
  doughnut: 'c:explosion c:dPt c:dLbls c:cat c:val',
  ofPie: 'c:explosion c:dPt c:dLbls c:cat c:val',
  scatter: 'c:marker c:dPt c:dLbls c:trendline c:errBars c:xVal c:yVal c:smooth',
  bubble: 'c:invertIfNegative c:dPt c:dLbls c:trendline c:errBars c:xVal c:yVal c:bubbleSize c:bubble3D',
  radar: 'c:marker c:dPt c:dLbls c:cat c:val',
  surface: 'c:cat c:val',
};
const PIES: ReadonlySet<PlotType> = new Set(['pie', 'doughnut', 'ofPie']);
export const isPie = (type: PlotType): boolean => PIES.has(type);

const chosen = new Map<PlotType, readonly Field<FileSeries>[]>();
function fieldsFor(type: PlotType): readonly Field<FileSeries>[] {
  let fields = chosen.get(type);
  if (!fields) {
    const names = new Set(`${ALWAYS} ${ALLOWED[type] ?? ''}`.split(' '));
    fields = FIELDS.filter(({ name }) => names.has(name)).map((field) => (field.name === 'c:dLbls' ? labelled(isPie(type)) : field));
    chosen.set(type, fields);
  }
  return fields;
}

export function readSeries(element: XmlElement, plot: string, type: PlotType, context: ReadContext): Series & { readonly order: number } {
  const counted = (name: string): number => {
    const found = child(element, name);
    return (found && whole.read(found, context)) ?? 0;
  };
  return { ...withoutSizes(readFields(fieldsFor(type), element, context)), plot, index: counted('c:idx'), order: counted('c:order') };
}

export const writeSeries = (series: Series, order: number, type: PlotType, name: string, context: WriteContext): XmlElement =>
  xml(name, null, xml('c:idx', { val: series.index }), xml('c:order', { val: order }), writeFields(fieldsFor(type), type === 'bubble' ? withSizes(series) : series, context));
