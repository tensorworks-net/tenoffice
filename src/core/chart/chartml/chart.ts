// c:chartSpace: a chart as Office 2007 and later write it.
import type { ReadContext, WriteContext } from '../../drawing/ooxml/context.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../package/xml.ts';
import type { ColorMap, ThemeSlot } from '../../drawing/theme.ts';
import type { ThemeColorName } from '../../color.ts';
import type { Axis, Chart, Plot, PlotArea, Series, View3D, Wall } from '../model.ts';
import { axisNumbers, readAxis, writeAxis } from './axes.ts';
import {
  choice, extensions, fieldsOf, flag, kept, missing2007, number, parseNumber, readFields, string, struct, switchOf, whole, within, writeFields, type Codec, type Field,
} from './codec.ts';
import { readFilter, writeFilter } from './filter.ts';
import { looked, look, textLook } from './looks.ts';
import { isPlot, readPlot, withOfficeAxes, writePlot } from './plots.ts';
import { pictureOptions } from './series.ts';
import { dataTable, layout, legend, title } from './titles.ts';

const ofView = fieldsOf<View3D>();
const view = struct<View3D>(
  ofView('c:rotX', 'rotationX', whole),
  ofView('c:hPercent', 'height', whole),
  ofView('c:rotY', 'rotationY', whole),
  ofView('c:depthPercent', 'depth', whole),
  switchOf<View3D>()('c:rAngAx', 'rightAngles'),
  ofView('c:perspective', 'perspective', whole),
);

const ofWall = fieldsOf<Wall>();
const wall = struct<Wall>(
  ofWall('c:thickness', 'thickness', whole), look(), ofWall('c:pictureOptions', 'picture', pictureOptions), extensions(),
);

const f = fieldsOf<Chart>();

// Excel 2010 and later say the style twice: 100 more for themselves, and the plain number for the others.
const style: Field<Chart> = {
  name: 'c:style',
  read(parent, into) {
    const both = child(parent, 'mc:AlternateContent');
    const newer = child(both, 'mc:Choice', 'c14:style') ?? child(parent, 'c14:style');
    const older = child(both, 'mc:Fallback', 'c:style') ?? child(parent, 'c:style');
    const found = parseNumber(attribute(newer ?? older, 'val'));
    if (found !== undefined) into.style = found;
  },
  write({ style: value }) {
    if (value === undefined) return [];
    if (value <= 100) return [xml('c:style', { val: value })];
    return [xml('mc:AlternateContent', null,
      xml('mc:Choice', { Requires: 'c14' }, xml('c14:style', { val: value })),
      xml('mc:Fallback', null, xml('c:style', { val: value - 100 })))];
  },
};

const MAPPED: readonly ThemeColorName[] = ['bg1', 'tx1', 'bg2', 'tx2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
const colorMap: Codec<ColorMap> = {
  read: (element) => Object.fromEntries(MAPPED.flatMap((name) => (element.attributes[name] ? [[name, element.attributes[name] as ThemeSlot]] : []))),
  write: (value, name) => xml(name, Object.fromEntries(MAPPED.map((key) => [key, value[key] ?? ({ bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' } as Record<string, string>)[key] ?? key]))),
};

const pivot: Codec<NonNullable<Chart['pivot']>> = {
  read: (element, context) => {
    const of = child(element, 'c:name'), format = child(element, 'c:fmtId');
    return { name: of?.children.filter((node) => typeof node === 'string').join('') ?? '', format: (format && whole.read(format, context)) ?? 0 };
  },
  write: (value, name) => xml(name, null, xml('c:name', null, value.name), xml('c:fmtId', { val: value.format })),
};

const NOT_AVAILABLE = '{56B9EC1D-385E-4148-901F-78D8002777C0}';
const errorsAsBlanks = within<Chart>('c16r3:dataDisplayOptions16', [f('c16r3:dispNaAsBlank', 'blankErrors', flag)]);

const area: Field<Chart> = {
  name: 'c:spPr',
  read(parent, into, context) {
    const found = looked().read(parent, context);
    if (found && Object.keys(found).length) into.area = found;
  },
  write: ({ area: value }, context) => (value ? look().write(value, context) : []),
};

// Plots, series and axes make c:plotArea together.
const plotArea: Field<Chart> = {
  name: 'c:plotArea',
  read(parent, into, context) {
    const element = child(parent, 'c:plotArea');
    const read = [...elements(element)].filter(isPlot).map((plot, i) => readPlot(plot, `p${i}`, context));
    const axes = [...elements(element)].map((axis) => readAxis(axis, context)).filter((axis) => axis !== undefined);
    const own = element && readFields(OF_PLOT_AREA, element, context), table = child(element, 'c:dTable');
    into.plots = read.map(({ plot }) => plot);
    into.series = read.flatMap(({ series }) => series).sort((a, b) => a.order - b.order).map(({ order: _, ...series }): Series => series);
    into.axes = axes;
    if (own && Object.keys(own).length) into.plotArea = own;
    if (table) into.dataTable = dataTable.read(table, context) ?? {};
  },
  write(from, context) {
    const plots = from.plots.map(withOfficeAxes), used = new Set(plots.flatMap(({ axes = [] }) => axes));
    const axes = from.axes.filter(({ id }) => used.has(id)), number = axisNumbers(axes);
    const [first, ...rest] = writeFields(OF_PLOT_AREA.slice(0, 1), from.plotArea ?? {}, context);
    return [xml('c:plotArea', null,
      first ?? xml('c:layout'), ...rest as XmlElement[],
      plots.map((plot) => writePlot(plot, from.series, number, context)),
      axes.map((axis) => writeAxis({ ...axis, id: number(axis.id), ...(axis.crosses !== undefined && { crosses: number(axis.crosses) }) }, context)),
      from.dataTable && dataTable.write(from.dataTable, 'c:dTable', context),
      writeFields(OF_PLOT_AREA.slice(1), from.plotArea ?? {}, context) as XmlElement[])];
  },
};
const OF_PLOT_AREA: readonly Field<PlotArea>[] = [fieldsOf<PlotArea>()('c:layout', 'layout', layout), look(), extensions()];

const CHART: readonly Field<Chart>[] = [
  f('c:title', 'title', title),
  switchOf<Chart>()('c:autoTitleDeleted', 'noAutoTitle'),
  kept('c:pivotFmts'),
  f('c:view3D', 'view', view),
  f('c:floor', 'floor', wall),
  f('c:sideWall', 'sideWall', wall),
  f('c:backWall', 'backWall', wall),
  plotArea,
  f('c:legend', 'legend', legend),
  f('c:plotVisOnly', 'visibleOnly', flag),
  missing2007(f('c:dispBlanksAs', 'blanks', choice({ gap: 'gap', zero: 'zero', span: 'span' }, 'zero')), 'blanks', 'gap'),
  f('c:showDLblsOverMax', 'labelsOverMax', flag),
  extensions({ [NOT_AVAILABLE]: [errorsAsBlanks] }, 'c:extLst', 'c:chart'),
];

const CHART_SPACE: readonly Field<Chart>[] = [
  f('c:date1904', 'date1904', flag),
  f('c:lang', 'language', string),
  switchOf<Chart>()('c:roundedCorners', 'roundedCorners'),
  style,
  f('c:clrMapOvr', 'colorMap', colorMap),
  f('c:pivotSource', 'pivot', pivot),
  kept('c:protection'),
  within('c:chart', CHART, true),
  area,
  textLook(),
];
// After these come c:externalData, c:printSettings, c:userShapes and the extensions.
const PRINTING = kept<Chart>('c:printSettings'), EXTENSIONS = extensions<Chart>();

const NOTHING = { plots: [], series: [], axes: [] } as const;

// A legacy chart frame may have no plot at all. ChartML requires one, and
// an empty chart created in Excel is a clustered column chart with two axes.
const EMPTY: Pick<Chart, 'plots' | 'axes'> = {
  plots: [{ id: 'p0', type: 'bar', grouping: 'clustered', axes: ['1', '2'] }],
  axes: [{ id: '1', type: 'category', crosses: '2' }, { id: '2', type: 'value', crosses: '1' }],
};

// The chart without what is in other parts: its workbook, its styles, the shapes on it.
export function readChartSpace(root: XmlElement, context: ReadContext): Chart {
  const chart = { ...NOTHING, ...readFields([...CHART_SPACE, PRINTING, EXTENSIONS], root, context) };
  return chart.plots.length ? readFilter({ ...chart, plots: withKnownAxes(chart.plots, chart.axes) }) : chart;
}

// Some files name axes in their plots that they do not have.
function withKnownAxes(plots: readonly Plot[], axes: readonly Axis[]): readonly Plot[] {
  const ids = new Set(axes.map(({ id }) => id));
  return plots.map((plot) => {
    if (!plot.axes || plot.axes.every((id) => ids.has(id))) return plot;
    const { axes: named, ...rest } = plot;
    const found = named.filter((id) => ids.has(id));
    return found.length ? { ...rest, axes: found } : rest;
  });
}

export function writeChartSpace(given: Chart, context: WriteContext, parts: { readonly workbook?: XmlElement; readonly shapes?: XmlElement } = {}): XmlElement {
  const chart = writeFilter(given.plots.length ? given : { ...given, ...EMPTY });
  return xml('c:chartSpace', null,
    writeFields(CHART_SPACE, chart, context) as XmlElement[],
    parts.workbook,
    writeFields([PRINTING], chart, context) as XmlElement[],
    parts.shapes,
    writeFields([EXTENSIONS], chart, context) as XmlElement[]);
}
