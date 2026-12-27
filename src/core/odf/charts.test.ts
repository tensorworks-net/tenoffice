import { expect, test } from 'vitest';
import type { Chart, LabelFit, View3D } from '../chart/model.ts';
import { written as chartML } from '../chart/testing.ts';
import { OFFICE_THEME } from '../drawing/office-theme.ts';
import { namespaces } from '../package/namespaces.ts';
import { parseXml, serialize, xml } from '../package/xml.ts';
import { embedded, isParagraph, paragraph, plainText, richText, run, type Inline } from '../text/text.ts';
import { readView, writeView } from './chart-view.ts';
import { readChart } from './charts.ts';
import { writeChart } from './charts-write.ts';
import type { OdfInput, OdfTarget } from './context.ts';
import { OdfMediaReader } from './media.ts';
import { OdfOutput, StyleBook, type InnerDocument } from './output.ts';
import { OdfFile } from './package.ts';
import { OdfStyles } from './styles.ts';

const encoder = new TextEncoder(), NAMESPACES = ['office', 'style', 'chart', 'table', 'text', 'draw', 'svg', 'fo', 'dr3d', 'loext', 'chartooo', 'xlink', 'number'].map((prefix) => `xmlns:${prefix}="${namespaces[prefix]}"`).join(' ');

function read(root: string): Chart {
  const file = OdfFile.flat(parseXml(encoder.encode(root)));
  const input: OdfInput = { file, styles: OdfStyles.read(file).content, media: new OdfMediaReader(), warn: () => {}, id: () => '1', text: () => ({ text: { blocks: [] }, body: {} }) };
  return readChart(file, input);
}
const style = (name: string, properties: string, more = ''): string => `<style:style style:name="${name}" style:family="chart"><style:chart-properties ${properties}/>${more}</style:style>`;
const cells = (...texts: (string | number)[]): string => `<table:table-row>${texts.map((text) => (typeof text === 'number' ? `<table:table-cell office:value-type="float" office:value="${text}"/>` : `<table:table-cell office:value-type="string"><text:p>${text}</text:p></table:table-cell>`)).join('')}</table:table-row>`;
interface Parts { readonly type?: string; readonly styles?: string; readonly axes?: string; readonly series?: string; readonly inside?: string; readonly before?: string; readonly after?: string; readonly area?: string; readonly table?: string; readonly rows?: string }
const SERIES = 'chart:values-cell-range-address="local-table.$B$2:.$B$3" chart:label-cell-address="local-table.$B$1"';
const chartWith = ({ type = 'bar', styles = '', axes = '', series = SERIES, inside = '', before = '', after = '', area = '', table = 'local-table', rows = cells('', 'S') + cells('a', 1) + cells('b', 2) }: Parts): Chart =>
  read(`<office:document ${NAMESPACES}><office:automatic-styles>${styles}</office:automatic-styles><office:body><office:chart><chart:chart chart:class="chart:${type}" svg:width="400pt" svg:height="200pt">${before
  }<chart:plot-area ${area}>${axes}<chart:series ${series}>${inside}</chart:series></chart:plot-area>${after}<table:table table:name="${table}"><table:table-rows>${rows}</table:table-rows></table:table></chart:chart></office:chart></office:body></office:document>`);

function again(chart: Chart, inSheets = false): Chart {
  const out = new OdfOutput({ media: {} }), target: OdfTarget = { out, book: new StyleBook(), text: () => [], idOf: () => undefined, inSheets };
  const { content, styles }: InnerDocument = writeChart(chart, { width: 400, height: 200 }, target);
  return read(serialize(xml('office:document', null, [...(styles?.children ?? []), ...content.children])).replace('<office:document', `<office:document ${NAMESPACES}`));
}
const AXES: Chart['axes'] = [{ id: 'primary-x', type: 'category', position: 'bottom', crosses: 'primary-y' }, { id: 'primary-y', type: 'value', position: 'left', crosses: 'primary-x', betweenCategories: true }];
const barChart = (more: Partial<Chart>, series: object = {}): Chart => ({
  plots: [{ id: 'chart:bar', type: 'bar', axes: ['primary-x', 'primary-y'], grouping: 'clustered' }], axes: AXES, series: [{ plot: 'chart:bar', index: 0, name: { values: ['S'] }, categories: { values: ['a', 'b'] }, values: { values: [1, 2] }, ...series }], ...more,
});

test('the table of a chart can have another name', () => {
  const { series } = chartWith({ table: 'local-data', series: SERIES.replaceAll('local-table', 'local-data'), axes: '<chart:axis chart:dimension="x"><chart:categories table:cell-range-address="local-data.$A$2:.$A$3"/></chart:axis>' });
  expect(series[0]).toMatchObject({ name: { values: ['S'] }, values: { values: [1, 2] }, categories: { values: ['a', 'b'] } });
});

test('a row of axis labels gives one category per column, including repeated labels', () => {
  const labels = ['Q1', 'Q2', 'Q2', 'Q4'], values = [4, 3, 1, 2];
  const chart = chartWith({
    styles: style('rows', 'chart:series-source="rows"'), area: 'chart:style-name="rows"',
    axes: '<chart:axis chart:dimension="x"><chart:categories table:cell-range-address="local-table.$B$1:.$E$1"/></chart:axis>',
    series: 'chart:values-cell-range-address="local-table.$B$2:.$E$2"', rows: cells('', ...labels) + cells('Sales', ...values),
  });
  for (const result of [chart, again(chart), chartML({ chart, media: {} }).chart]) {
    expect(result.series[0]!.categories?.values).toEqual(labels);
    expect(result.series[0]!.categories?.levels).toBeUndefined();
    expect(result.series[0]!.values?.values).toEqual(values);
  }
});

test('a range of grouped axis labels follows the direction of its series', () => {
  const categories = { values: ['East', 'West', 'North'], levels: [['A', null, 'B']] };
  for (const rows of [true, false]) {
    const address = rows ? 'local-table.$B$1:.$D$2' : 'local-table.$A$2:.$B$4';
    const chart = chartWith({
      styles: style('data', `chart:series-source="${rows ? 'rows' : 'columns'}"`), area: 'chart:style-name="data"',
      axes: `<chart:axis chart:dimension="x"><chart:categories table:cell-range-address="${address}"/></chart:axis>`,
      series: `chart:values-cell-range-address="local-table.${rows ? '$B$3:.$D$3' : '$C$2:.$C$4'}"`,
      rows: rows ? cells('', 'A', '', 'B') + cells('', 'East', 'West', 'North') + cells('Sales', 2, 3, 5)
        : cells('', '', 'Sales') + cells('A', 'East', 2) + cells('', 'West', 3) + cells('B', 'North', 5),
    });
    expect(chart.series[0]!.categories).toEqual(categories);
    expect(again(chart).series[0]!.categories).toEqual(categories);
  }
});

test('a chart that says nothing of its background has one in sheets only', () => { // shp-inline-shape-access.docx
  expect([false, true].map((inSheets) => again(barChart({}), inSheets).area)).toMatchObject([{ fill: { type: 'none' }, line: { fill: { type: 'none' } } }, { fill: { type: 'solid' }, line: { fill: { type: 'solid' } } }]);
});

test('its letters are those of the theme that it comes from', () => {
  const written = (themeFonts: Record<string, string>): string => {
    const out = new OdfOutput({ media: {}, themeFonts }), target: OdfTarget = { out, book: new StyleBook(), text: () => [], idOf: () => undefined };
    return serialize(xml('office:document', null, [...(writeChart(barChart({}), { width: 400, height: 200 }, target).content.children)]));
  };
  expect(written({ '+mn-lt': 'Verdana' })).toContain('style:font-name="Verdana"');
  expect(written({})).not.toContain('style:font-name=');
});

test('the axis of the amounts says which way a pie goes around, and the other one does not', () => {
  const directionOf = (x: string, y: string): boolean | undefined => chartWith({
    type: 'circle', styles: style('x', x && `chart:reverse-direction="${x}"`) + style('y', y && `chart:reverse-direction="${y}"`),
    axes: '<chart:axis chart:dimension="x" chart:style-name="x"/><chart:axis chart:dimension="y" chart:style-name="y"/>',
  }).plots[0]!.counterclockwise;
  expect([directionOf('', ''), directionOf('true', 'false'), directionOf('false', ''), directionOf('false', 'true')]).toEqual([true, true, true, undefined]);
});

test('pies come back with their direction', () => {
  const pie = (counterclockwise?: true): Chart => ({ plots: [{ id: 'p', type: 'pie', firstAngle: 30, ...(counterclockwise && { counterclockwise }) }], axes: [], series: [{ plot: 'p', index: 0, values: { values: [1, 2] } }] });
  expect(again(pie()).plots[0]).toMatchObject({ firstAngle: 30 });
  expect(again(pie()).plots[0]!.counterclockwise).toBeUndefined();
  expect(again(pie(true)).plots[0]!.counterclockwise).toBe(true);
});

test('bars grow from zero when the line of the categories is at the end of the scale', () => {
  const at = (rows: string): Partial<Chart['axes'][number]> => {
    const { crossesAt, labels } = chartWith({ rows, styles: style('x', 'chart:axis-position="start" chart:display-label="true"'), axes: '<chart:axis chart:dimension="x" chart:style-name="x"/><chart:axis chart:dimension="y"/>' }).axes[0]!;
    return { ...(crossesAt !== undefined && { crossesAt }), ...(labels && { labels }) };
  };
  expect(at(cells('', 'S') + cells('a', 1) + cells('b', 2))).toEqual({ crossesAt: 'min' });
  expect(at(cells('', 'S') + cells('a', 1) + cells('b', -2))).toEqual({ labels: 'low' });
});

test('a trend line is what its series says, else straight', () => {
  const typeOf = (properties: string): string | undefined => chartWith({ series: `${SERIES} chart:style-name="s"`, styles: style('s', properties), inside: '<chart:regression-curve/>' }).series[0]!.trendlines?.[0]?.type;
  expect([typeOf(''), typeOf('chart:regression-type="power"'), typeOf('chart:regression-type="none"')]).toEqual(['linear', 'power', undefined]);
});

test('markers are solid on lines that are not', () => {
  const { series } = chartWith({
    type: 'line', series: `${SERIES} chart:style-name="s"`,
    styles: style('s', 'chart:symbol-type="named-symbol" chart:symbol-name="circle"', '<style:graphic-properties svg:stroke-width="1pt" svg:stroke-color="#ff0000" svg:stroke-opacity="35%"/>'),
  });
  expect(series[0]).toMatchObject({ line: { fill: { color: { rgb: 'FF0000', changes: [['alpha', 0.35]] } } }, marker: { fill: { type: 'solid', color: { rgb: 'FF0000' } } } });
  expect(series[0]!.marker!.fill).toEqual({ type: 'solid', color: { rgb: 'FF0000' } });
});

test('a second title is more lines of the first', () => {
  const { title } = chartWith({ before: '<chart:title><text:p>Big</text:p></chart:title><chart:subtitle><text:p>small</text:p></chart:subtitle>' });
  expect(title!.text!.blocks).toMatchObject([{ content: [{ text: 'Big' }] }, { content: [{ text: 'small', props: { size: 11 } }] }]);
});

test('what is drawn on a chart comes back at its place', () => {
  const chart = barChart({ shapes: [{ from: [0.25, 0.5], size: [80, 20], drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 80, height: 20 }, geometry: { preset: 'rect' } } }] });
  expect(again(chart).shapes).toMatchObject([{ from: [0.25, 0.5], size: [80, 20], drawing: { type: 'shape', geometry: { preset: 'rect' } } }]);
});

test('the table below a chart comes back', () => {
  expect(again(barChart({ dataTable: { horizontalBorder: true, outline: true, keys: true } })).dataTable).toMatchObject({ horizontalBorder: true, verticalBorder: false, outline: true, keys: true });
});

test.each<[View3D, boolean]>([
  [{ rotationX: 15, rotationY: 20, rightAngles: true }, false], [{ rotationX: 30, rotationY: 340, rightAngles: false }, false], [{ rotationX: -20, rotationY: 300, rightAngles: false }, false], [{ rotationX: 45, rightAngles: false }, true],
])('a chart is seen from the same side after writing: %o', (view, pie) => {
  expect(readView(writeView(view, pie), view.rightAngles!, pie)).toEqual(view);
});

test('the scene of a pie from OpenOffice, which has no camera of its own', () => {
  const area = { 'dr3d:transform': 'matrix (0.996194698091746 0.087155742747658 0 -0.0754790873051732 0.862729915662821 -0.5 -0.043577871373829 0.498097349045873 0.866025403784439 0cm 0cm 0cm)', 'dr3d:vrp': '(0 0 87591.2408759124)' };
  expect(readView(area, true, true)).toMatchObject({ rotationX: 60.1 });
});

test('labels of points come back with their own words, places and boxes', () => {
  const text = richText([paragraph([run('78', { bold: true }), run('\vBulgaria')])]);
  const back = again(barChart({}, { labels: { showValue: true, separator: '\n', fill: { type: 'solid', color: { rgb: 'FFFF00' } }, points: { 0: { showValue: true, text, layout: { x: 0.1, y: -0.05 } }, 1: { hidden: true } } } })).series[0]!.labels!;
  expect(back).toMatchObject({ showValue: true, separator: '\n', fill: { type: 'solid', color: { rgb: 'FFFF00' } }, points: { 0: { layout: { x: 0.1, y: -0.05 } }, 1: { showValue: false } } });
  const [first] = back.points![0]!.text!.blocks;
  expect(first).toMatchObject({ content: [{ text: '78', props: { bold: true } }, { text: '\vBulgaria' }] });
});

test('labels with the words of cells, in a range or for one alone, have these words', () => {
  const field = { type: 'field', field: 'CELLRANGE', text: '[CELLRANGE]' }, range = { formula: 'One!A1:A2', values: ['north', 'south'] };
  const words = (labels: object): (string | undefined)[] => [0, 1].map((i) => { const text = again(barChart({}, { labels })).series[0]!.labels?.points?.[i]?.text; return text && plainText(text); });
  expect(words({ range, showRange: true })).toEqual(['north', 'south']);
  expect(words({ range, points: { 1: { text: richText([paragraph([embedded(field)])]) } } })).toEqual([undefined, 'south']);
  expect(words({ points: { 0: { source: { formula: 'One!C1', values: ['ten'] }, showValue: true } } })).toEqual(['ten', undefined]);
});

test('numbers without cells have the format of the data, in their labels and on the axis', () => {
  const series = { values: { formula: 'One!B1:B2', values: [1000, 2000], format: '#,##0' }, labels: { showValue: true, formatLinked: true } }, formats = ({ axes, series: [first] }: Chart) => [axes[1]!.format, first!.labels!.format];
  expect(formats(again(barChart({}, series)))).toEqual(['#,##0', '#,##0']);
  expect(formats(again(barChart({}, series), true))).toEqual([undefined, undefined]);
});

test('a chart with colors and fonts of its own says what they are, and not which of the theme', () => {
  const { colors } = OFFICE_THEME, theme = { colors: { ...colors, accent1: { rgb: '123456' } }, minor: { latin: 'Own Font', eastAsian: '', complex: '' } }, fill = { type: 'solid', color: { theme: 'accent1' } } as const;
  expect(again(barChart({ theme }, { fill })).series[0]).toMatchObject({ fill: { color: { rgb: '123456' } } });
  expect(again(barChart({}, { fill })).series[0]).toMatchObject({ fill: { color: { theme: 'accent1' } } });
  expect(again(barChart({ theme, title: { text: richText('One') } })).title!.font!.font!.latin).toBe('Own Font');
});

test('a title has the letters of its words, in each of its lines', () => {
  const red = { italic: true, color: { rgb: 'FF0000' } }, titled = (...lines: Inline[]) => again(barChart({ title: { font: { size: 14 }, text: richText([paragraph(lines)]) } })).title!;
  expect(titled(run('All', red))).toMatchObject({ font: { size: 14, ...red }, text: { blocks: [{ content: [{ text: 'All', props: {} }] }] } });
  expect(titled(run('One', red), run('\vtwo'))).toMatchObject({ font: { size: 14 }, text: { blocks: [{ content: [{ text: 'One', props: red }, { text: '\vtwo' }] }] } });
});

test('steps of dates, units and entries that the legend leaves out come back', () => {
  const [x, y] = AXES as [Chart['axes'][number], Chart['axes'][number]];
  const chart = barChart({ legend: { entries: { 0: { hidden: true } } }, axes: [{ ...x, type: 'date', baseTimeUnit: 'days', majorUnit: 2, majorTimeUnit: 'months' }, { ...y, displayUnits: { unit: 'thousands', label: {} } }] });
  const back = again(chart);
  expect(back.legend!.entries).toEqual({ 0: { hidden: true } });
  expect(back.axes).toMatchObject([{ type: 'date', baseTimeUnit: 'days', majorUnit: 2, majorTimeUnit: 'months' }, { displayUnits: { unit: 'thousands' }, betweenCategories: true }]);
});

test('what a filter hides is not written', () => {
  expect(again({ ...barChart({ hiddenCategories: [0] }) }).series[0]).toMatchObject({ categories: { values: ['b'] }, values: { values: [2] } });
});

test('a point that only has another label looks like its series', () => {
  const back = again(barChart({}, { line: { fill: { type: 'solid', color: { rgb: '00FF00' } }, width: 1 }, labels: { showValue: true, points: { 1: { hidden: true } } } }));
  expect(back.series[0]).toMatchObject({ line: { fill: { color: { rgb: '00FF00' } } } });
  expect(back.series[0]!.points?.[1]).toBeUndefined();
});

test('a title without words says what it does in the chart: the name of the only series, or what stands for one', () => {
  const words = (chart: Chart): (string | undefined)[] => [chart.title, chart.axes[1]?.title].map((title) => title?.text?.blocks.map((block) => (isParagraph(block) ? block.content.map(({ text }) => text).join('') : '')).join());
  const [bar, two] = [barChart({}), barChart({ title: { font: { size: 14 } } })], [only] = bar.series;
  expect(words(again(bar))).toEqual(['S', undefined]);
  expect(words(again(barChart({ noAutoTitle: true })))).toEqual([undefined, undefined]);
  expect(words(again({ ...two, series: [only!, { ...only!, index: 1 }], axes: bar.axes.map((axis) => ({ ...axis, title: {} })) }))).toEqual(['Chart Title', 'Axis Title']);
});

const ownRules = (chart: Chart): Chart => again({ ...chart, rules: 'libreOffice' });

test('what names may do where there is little room comes back, also where it is what LibreOffice does anyway', () => {
  const back = (labelFit?: LabelFit): LabelFit | undefined => ownRules(barChart({ axes: [{ ...AXES[0]!, labelFit }, AXES[1]!] })).axes.find(({ type }) => type === 'category')!.labelFit;
  for (const fit of [{ breaks: true }, { overlaps: true, staggered: 'odd' }, { breaks: true, staggered: 'auto' }] satisfies LabelFit[]) expect(back(fit)).toMatchObject(fit);
});

test('markers of shapes that only OpenDocument has are drawn as the nearest and come back as they were', () => {
  const chart = chartWith({ type: 'line', series: `${SERIES} chart:style-name="s"`, styles: style('s', 'chart:symbol-type="named-symbol" chart:symbol-name="hourglass"') }), marker = chart.series[0]!.marker!;
  expect(marker).toMatchObject({ shape: 'hourglass' });
  expect(marker.symbol).toBeDefined();
  expect(again(chart).series[0]!.marker).toMatchObject({ shape: 'hourglass', symbol: marker.symbol });
});

test('a pie with a second one comes back, with the last slices in that', () => {
  const pie: Chart = { plots: [{ id: 'p', type: 'ofPie', second: 'bar', splitBy: 'position', splitAt: 3 }], axes: [], series: [{ plot: 'p', index: 0, values: { values: [5, 4, 3, 2, 1] } }] };
  expect(again(pie).plots[0]).toMatchObject({ type: 'ofPie', second: 'bar', splitBy: 'position', splitAt: 3 });
});

test('amounts begin beside the first name where there are bars, and else at it', () => {
  const between = (type: string): boolean | undefined => chartWith({ type, axes: '<chart:axis chart:dimension="x"/><chart:axis chart:dimension="y"/>' }).axes.find((axis) => axis.betweenCategories !== undefined)?.betweenCategories;
  expect([between('bar'), between('line')]).toEqual([true, false]);
});

test('the value that a bubble shows is its size', () => {
  const chart = chartWith({ type: 'bubble', series: `${SERIES} chart:style-name="s"`, inside: '<chart:domain table:cell-range-address="local-table.$B$2:.$B$3"/>', styles: style('s', 'chart:data-label-number="value"') });
  expect(chart.series[0]!.labels).toMatchObject({ showValue: false, showSize: true });
  expect(again(chart).series[0]!.labels).toMatchObject({ showValue: false, showSize: true });
});

test('the corners of a radar go to the left, unless the axis of the names is reversed', () => {
  const radar = (x = ''): Chart => chartWith({ type: 'radar', styles: style('x', x), axes: '<chart:axis chart:dimension="x" chart:style-name="x"/><chart:axis chart:dimension="y"/>' }), turned = radar('chart:reverse-direction="true"');
  expect([radar(), turned].map(({ plots, axes }) => [plots[0]!.counterclockwise, axes[0]!.reversed])).toEqual([[true, undefined], [undefined, undefined]]);
  expect([radar(), turned].map((chart) => again(chart).plots[0]!.counterclockwise)).toEqual([true, undefined]);
});

test('the series of a ring are circles, or LibreOffice draws nothing', () => {
  const ring = chartWith({ type: 'ring', series: `${SERIES} chart:class="chart:circle"` }), out = new OdfOutput({ media: {} }), target: OdfTarget = { out, book: new StyleBook(), text: () => [], idOf: () => undefined };
  expect(ring.plots).toMatchObject([{ type: 'doughnut' }]);
  expect(serialize(xml('office:document', null, writeChart(ring, { width: 400, height: 200 }, target).content.children))).toMatch(/<chart:chart [^>]*chart:class="chart:ring".*<chart:series [^>]*chart:class="chart:circle"/s);
  expect(again(ring).plots).toMatchObject([{ type: 'doughnut' }]);
});

test('on a logarithmic scale all stands on its lowest line', () => {
  const { axes } = chartWith({ styles: style('y', 'chart:logarithmic="true"'), axes: '<chart:axis chart:dimension="x" chart:name="primary-x"/><chart:axis chart:dimension="y" chart:name="primary-y" chart:style-name="y"/>' });
  expect(axes.map(({ type, crossesAt }) => [type, crossesAt])).toEqual([['category', 'min'], ['value', undefined]]);
});

test('a floor with only a stroke color stays borderless in Excel unless a stroke is enabled', () => {
  const make = (stroke: string) => chartWith({
    styles: style('p', 'chart:three-dimensional="true"') + style('f', '', `<style:graphic-properties ${stroke} svg:stroke-color="#b3b3b3" draw:fill-color="#cccccc"/>`),
    area: 'chart:style-name="p"', axes: '<chart:floor chart:style-name="f"/>',
  });
  const chart = make('');
  expect(chartML({ chart, media: {} }).xml).toMatch(/<c:floor>.*?<a:ln><a:noFill\/><\/a:ln>.*?<\/c:floor>/);
  expect(again(chart).floor?.line?.fill).toEqual({ type: 'none' });
  expect(make('draw:stroke="solid"').floor?.line?.fill).toEqual({ type: 'solid', color: { rgb: 'B3B3B3' } });
});

test('a line in three dimensions is a fifth as deep as the chart is wide, bars are as deep as wide', () => {
  const deep = (type: string, count: number): Chart => chartWith({
    type, styles: style('p', 'chart:three-dimensional="true"'), area: 'chart:style-name="p"', series: `chart:values-cell-range-address="local-table.$B$2:.$B$${count + 1}" chart:label-cell-address="local-table.$B$1"`,
    rows: cells('', 'S') + Array.from({ length: count }, (_, i) => cells('a', i)).join(''),
  });
  expect([2, 6, 200].map((count) => deep('line', count).view?.depth)).toEqual([20, 100, 2000]);
  expect([deep('bar', 6).view?.depth, deep('bar', 6).plots[0]!.gapDepth]).toEqual([undefined, 100]);
});
