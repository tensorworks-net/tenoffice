// Charts in ChartML: what is read, that it is written the same, and what Office's versions differ in.
import { describe, expect, test } from 'vitest';
import { MediaWriter } from '../../drawing/ooxml/context.ts';
import { Package } from '../../package/opc.ts';
import { plainText } from '../../text/text.ts';
import type { Chart, LabelPosition, Plot, PlotType } from '../model.ts';
import { chartOf, open, packed, written } from '../testing.ts';
import { writeChart } from './part.ts';

const numbers = (formula: string, ...values: number[]): string =>
  `<c:numRef><c:f>${formula}</c:f><c:numCache><c:formatCode>0.0</c:formatCode><c:ptCount val="${values.length}"/>${values.map((value, i) => `<c:pt idx="${i}"><c:v>${value}</c:v></c:pt>`).join('')}</c:numCache></c:numRef>`;
const strings = (formula: string, ...values: string[]): string =>
  `<c:strRef><c:f>${formula}</c:f><c:strCache><c:ptCount val="${values.length}"/>${values.map((value, i) => `<c:pt idx="${i}"><c:v>${value}</c:v></c:pt>`).join('')}</c:strCache></c:strRef>`;
const SERIES = `<c:ser><c:idx val="3"/><c:order val="0"/><c:tx>${strings('Sheet1!$B$1', 'Sales')}</c:tx><c:spPr><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/>`
  + `<c:cat>${strings('Sheet1!$A$2:$A$3', 'North', 'South')}</c:cat><c:val>${numbers('Sheet1!$B$2:$B$3', 1.5, 2)}</c:val></c:ser>`;
const AXES = '<c:catAx><c:axId val="10"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="20"/><c:crosses val="autoZero"/></c:catAx>'
  + '<c:valAx><c:axId val="20"/><c:scaling><c:logBase val="10"/><c:orientation val="maxMin"/><c:max val="1000"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/>'
  + '<c:numFmt formatCode="0%" sourceLinked="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:crossAx val="10"/><c:crossesAt val="5"/><c:crossBetween val="midCat"/><c:majorUnit val="50"/>'
  + '<c:dispUnits><c:builtInUnit val="thousands"/><c:dispUnitsLbl/></c:dispUnits></c:valAx>';
const bars = (more = '', inner = SERIES): string => `<c:plotArea><c:layout/><c:barChart><c:barDir val="bar"/><c:grouping val="stacked"/><c:varyColors val="0"/>${inner}${more}<c:gapWidth val="50"/><c:overlap val="100"/><c:axId val="10"/><c:axId val="20"/></c:barChart>${AXES}</c:plotArea>`;

const both = (xml: string, more?: (pack: Package, part: string) => void) => {
  const first = open(packed(xml, more)), second = written(first);
  expect({ ...second.chart, parts: undefined, workbook: undefined }).toEqual({ ...first.chart, parts: undefined, workbook: undefined });
  return { ...second, chart: first.chart, again: second.chart };
};

test('a legacy chart without a plot is saved as the empty column chart Excel creates', () => {
  const { chart } = written({ chart: { plots: [], axes: [], series: [] }, media: {} });
  expect(chart.plots).toMatchObject([{ type: 'bar', grouping: 'clustered', axes: ['1', '2'] }]);
  expect(chart.axes.map((axis) => [axis.type, axis.crosses])).toEqual([['category', '2'], ['value', '1']]);
  expect(chart.series).toEqual([]);
});

test('a BIFF pie with hidden labels keeps the individual exceptions without conflicting global flags', () => {
  const chart: Chart = {
    plots: [{ id: 'p', type: 'pie' }], axes: [],
    series: [{ plot: 'p', index: 0, labels: { hidden: true, leaderLines: {}, points: { 1: { showValue: true } } } }],
  };
  const saved = written({ chart, media: {} });
  expect(saved.xml).toContain('</c:dLbl><c:delete val="1"/></c:dLbls>');
  expect(saved.chart.series[0]?.labels?.points?.[1]?.showValue).toBe(true);
});

test('a shape that crosses a chart edge moves inward, keeping its size if it fits', () => {
  const drawing = { id: '2', type: 'shape', name: 'Box' } as const;
  const chart: Chart = { ...chartOf(bars()), shapes: [
    { drawing, from: [-0.25, 0.875], to: [0.25, 1.125] },
    { drawing: { ...drawing, id: '3' }, from: [-0.25, -0.5], to: [1.25, 1.5] },
    { drawing: { ...drawing, id: '4' }, from: [1.25, -0.5], size: [20, 30] },
  ] };
  expect(written({ chart, media: {} }).chart.shapes).toMatchObject([
    { from: [0, 0.75], to: [0.5, 1] }, { from: [0, 0], to: [1, 1] }, { from: [1, 0], size: [20, 30] },
  ]);
});

describe('what is read', () => {
  const chart = chartOf(`<c:autoTitleDeleted val="1"/>${bars()}<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/>`);

  test('a plot, and series that name it', () => {
    expect(chart.plots).toMatchObject([{ type: 'bar', horizontal: true, grouping: 'stacked', gapWidth: 50, overlap: 100 }]);
    expect(chart.plots[0]!.axes).toEqual(chart.axes.map(({ id }) => id));
    expect(chart.series).toMatchObject([{
      plot: chart.plots[0]!.id, index: 3, fill: { type: 'solid', color: { rgb: 'FF0000' } },
      name: { formula: 'Sheet1!$B$1', values: ['Sales'] }, categories: { formula: 'Sheet1!$A$2:$A$3', values: ['North', 'South'] },
      values: { formula: 'Sheet1!$B$2:$B$3', values: [1.5, 2], format: '0.0' },
    }]);
  });

  test('axes', () => {
    const [categories, values] = chart.axes as [typeof chart.axes[0], typeof chart.axes[0]];
    expect(categories).toMatchObject({ type: 'category', position: 'bottom', crosses: values.id });
    expect(values).toMatchObject({
      type: 'value', position: 'left', logBase: 10, reversed: true, max: 1000, majorGridlines: {}, format: '0%', majorTicks: 'outside', minorTicks: 'none', labels: 'low',
      crossesAt: 5, crosses: categories.id, majorUnit: 50, displayUnits: { unit: 'thousands', label: {} },
    });
    expect(values.betweenCategories).toBeFalsy();
  });

  test('the rest', () => expect(chart).toMatchObject({ noAutoTitle: true, legend: { position: 'bottom' }, blanks: 'gap' }));

  test('missing values have their place', () => {
    const cached = SERIES.replace('<c:pt idx="0"><c:v>1.5</c:v></c:pt>', '');
    expect(chartOf(bars('', cached)).series[0]!.values!.values).toEqual([null, 2]);
  });

  test('categories in groups, the inner ones first', () => {
    const level = (...points: [number, string][]): string => `<c:lvl>${points.map(([i, text]) => `<c:pt idx="${i}"><c:v>${text}</c:v></c:pt>`).join('')}</c:lvl>`;
    const groups = `<c:multiLvlStrRef><c:f>S!$A$2:$B$4</c:f><c:multiLvlStrCache><c:ptCount val="3"/>${level([0, 'a'], [1, 'b'], [2, 'c'])}${level([0, 'X'], [2, 'Y'])}</c:multiLvlStrCache></c:multiLvlStrRef>`;
    const found = both(`<c:chartSpace><c:chart>${bars('', SERIES.replace(/<c:cat>.*<\/c:cat>/, `<c:cat>${groups}</c:cat>`))}</c:chart></c:chartSpace>`);
    expect(found.chart.series[0]!.categories).toMatchObject({ values: ['a', 'b', 'c'], levels: [['X', null, 'Y']] });
  });
});

describe('what is left out', () => {
  const xml = `<c:chartSpace><c:chart>${bars()}<c:legend/></c:chart></c:chartSpace>`;
  const by = (version: string) => open(packed(xml, (pack) => {
    pack.relate('', 'extended-properties', '/docProps/app.xml');
    pack.set('/docProps/app.xml', 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
      `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><AppVersion>${version}</AppVersion></Properties>`);
  })).chart;

  test('is on, and as the schema says', () => {
    const chart = by('16.0300');
    expect(chart).toMatchObject({ noAutoTitle: true, legend: { overlay: true } });
    expect([chart.blanks, chart.axes[0]!.majorTicks]).toEqual([undefined, undefined]);
  });
  test('is off for Office 2007, which has its own ideas of the rest, too', () => {
    const chart = by('12.0000');
    expect([chart.noAutoTitle, chart.legend!.overlay]).toEqual([undefined, undefined]);
    expect(chart).toMatchObject({ blanks: 'gap', axes: [{ majorTicks: 'outside' }, { majorTicks: 'outside' }] });
  });
  // 0059-doc.doc
  test('is off in a binary file, which does not say its version, if nothing is said of round corners', () => {
    const own = '/drs/charts/chart1.xml', inBinary = (said: string) =>
      open(packed(xml.replace('<c:chart>', `${said}<c:chart>`), (pack, part) => pack.set(own, pack.type(part), pack.data(part)!)), own).chart.legend!.overlay;
    expect([inBinary(''), inBinary('<c:roundedCorners val="0"/>')]).toEqual([undefined, true]);
  });
});

describe('written the same', () => {
  test('labels of points, trendlines and error bars', () => {
    const flags = ['LegendKey', 'Val', 'CatName', 'SerName', 'Percent', 'BubbleSize'].map((name) => `<c:show${name} val="${name === 'Val' ? 1 : 0}"/>`).join('');
    const more = '<c:dLbls><c:dLbl><c:idx val="1"/><c:layout><c:manualLayout><c:x val="0.1"/><c:y val="-0.05"/></c:manualLayout></c:layout><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Mine</a:t></a:r></a:p></c:rich></c:tx>'
      + `${flags}</c:dLbl><c:numFmt formatCode="0.00" sourceLinked="0"/><c:dLblPos val="inEnd"/>${flags}</c:dLbls>`
      + '<c:trendline><c:name>T</c:name><c:trendlineType val="poly"/><c:order val="3"/><c:forward val="0.5"/><c:dispRSqr val="1"/><c:dispEq val="0"/></c:trendline>'
      + '<c:errBars><c:errBarType val="plus"/><c:errValType val="percentage"/><c:noEndCap val="1"/><c:val val="10"/></c:errBars>';
    const { chart, xml } = both(`<c:chartSpace><c:chart>${bars('', SERIES.replace('<c:cat>', `${more}<c:cat>`))}</c:chart></c:chartSpace>`), [only] = chart.series;
    expect(only).toMatchObject({
      labels: { showValue: true, format: '0.00', position: 'insideEnd', points: { 1: { layout: { x: 0.1, y: -0.05 } } } },
      trendlines: [{ type: 'polynomial', name: 'T', order: 3, forward: 0.5, showRSquared: true }], errorBars: [{ type: 'plus', amount: 'percentage', value: 10, noEndCap: true }],
    });
    expect(plainText(only!.labels!.points![1]!.text!)).toBe('Mine');
    expect(xml.indexOf('<c:dLbls>')).toBeLessThan(xml.indexOf('<c:trendline>')); // the schema has an order
    expect(xml.indexOf('<c:errBars>')).toBeLessThan(xml.indexOf('<c:cat>'));
  });

  test('lines say how they are grouped, which the schema wants', () => {
    for (const said of ['', '<c:grouping/>']) {
      const line = `<c:plotArea><c:lineChart>${said}<c:varyColors val="0"/>${SERIES.replace('<c:invertIfNegative val="0"/>', '')}<c:axId val="10"/><c:axId val="20"/></c:lineChart>${AXES}</c:plotArea>`;
      const first = open(packed(`<c:chartSpace><c:chart>${line}</c:chart></c:chartSpace>`)), again = written(first);
      expect(again.chart.plots).toMatchObject([{ type: 'line', grouping: 'standard' }]);
      expect(again.chart.plots).toEqual(first.chart.plots);
    }
  });

  test('extensions that are not known', () => {
    const { xml } = both(`<c:chartSpace><c:chart>${bars('', SERIES.replace('</c:ser>', '<c:extLst><c:ext uri="{X}"><c16:uniqueId val="{1}"/></c:ext></c:extLst></c:ser>'))}</c:chart></c:chartSpace>`);
    expect(xml).toContain('uri="{X}"');
  });

  test('the table of fields of a label stays before what is modeled, as Office writes it', () => {
    const extension = '<c15:dlblFieldTable/><c15:showDataLabelsRange val="0"/>';
    const labels = `<c:dLbls><c:showVal val="1"/><c:extLst><c:ext uri="{CE6537A1-D6FC-4f65-9D91-7224C49458BB}">${extension}</c:ext></c:extLst></c:dLbls>`;
    expect(both(`<c:chartSpace><c:chart>${bars(labels)}</c:chart></c:chartSpace>`).xml).toContain(extension);
  });

  test('enabling leader lines without a style needs only the flag in the Office extension (tdf#81396)', () => {
    const extension = '<c15:showLeaderLines val="1"/>';
    const labels = `<c:dLbls><c:extLst><c:ext uri="{CE6537A1-D6FC-4f65-9D91-7224C49458BB}">${extension}</c:ext></c:extLst></c:dLbls>`;
    const { chart, xml } = both(`<c:chartSpace><c:chart>${bars(labels)}</c:chart></c:chartSpace>`);
    expect(chart.plots[0]!.labels?.leaderLines).toEqual({});
    expect(xml).toContain(extension + '</c:ext>');
    expect(xml).not.toContain('<c15:leaderLines');
  });

  test('a styled leader line retains its stroke', () => {
    const line = '<c15:leaderLines><c:spPr><a:ln w="25400"><a:solidFill><a:srgbClr val="112233"/></a:solidFill></a:ln></c:spPr></c15:leaderLines>';
    const labels = `<c:dLbls><c:extLst><c:ext uri="{CE6537A1-D6FC-4f65-9D91-7224C49458BB}">${line}</c:ext></c:extLst></c:dLbls>`;
    const { xml } = both(`<c:chartSpace><c:chart>${bars(labels)}</c:chart></c:chartSpace>`);
    expect(xml).toContain('<c15:leaderLines><c:spPr><a:ln w="25400">');
    expect(xml).toContain('val="112233"');
  });

  test('a series that was filtered out', () => {
    const hidden = `<c:extLst><c:ext uri="{02D57815-91ED-43cb-92C2-25804820EDAC}"><c15:filteredBarSeries><c15:ser>${SERIES.slice(7, -8).replace('<c:idx val="3"/><c:order val="0"/>', '<c:idx val="4"/><c:order val="1"/>')}</c15:ser></c15:filteredBarSeries></c:ext></c:extLst>`;
    const { chart } = both(`<c:chartSpace><c:chart>${bars().replace('</c:barChart>', `${hidden}</c:barChart>`)}</c:chart></c:chartSpace>`);
    expect(chart.series.map(({ index, hidden: out }) => [index, out ?? false])).toEqual([[3, false], [4, true]]);
  });

  test('a chart on a chart, each with shapes, and one that is drawn on itself', () => {
    const plain = { ...open(packed(`<c:chartSpace><c:chart>${bars()}</c:chart></c:chartSpace>`)).chart }, place = { from: [0, 0], to: [1, 1] } as const;
    const box = { ...place, drawing: { id: '2', type: 'shape', name: 'Box' } } as const;
    const inner: Chart = { ...plain, shapes: [box] }, outer: Chart = { ...plain, shapes: [box, { ...place, drawing: { id: '3', type: 'chart', name: 'Inner', chart: inner } }] };
    const [, frame] = written({ chart: outer, media: {} }).chart.shapes!;
    expect(frame).toMatchObject({ drawing: { name: 'Inner', chart: { shapes: [{ drawing: { name: 'Box' } }] } } });

    const round = open(packed(`<c:chartSpace><c:chart>${bars()}</c:chart><c:userShapes r:id="rId7"/></c:chartSpace>`, (target, part) => {
      target.set('/xl/drawings/drawing1.xml', 'application/vnd.openxmlformats-officedocument.drawingml.chartshapes+xml', `<c:userShapes xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:cdr="http://schemas.openxmlformats.org/drawingml/2006/chartDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><cdr:relSizeAnchor><cdr:from><cdr:x>0</cdr:x><cdr:y>0</cdr:y></cdr:from><cdr:to><cdr:x>1</cdr:x><cdr:y>1</cdr:y></cdr:to><cdr:graphicFrame macro=""><cdr:nvGraphicFramePr><cdr:cNvPr id="2" name="Itself"/><cdr:cNvGraphicFramePr/></cdr:nvGraphicFramePr><cdr:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId1"/></a:graphicData></a:graphic></cdr:graphicFrame></cdr:relSizeAnchor></c:userShapes>`);
      target.relate(part, 'chartUserShapes', '/xl/drawings/drawing1.xml', { id: 'rId7' });
      target.relate('/xl/drawings/drawing1.xml', 'chart', part, { id: 'rId1' });
    }));
    expect(round.chart.plots).toHaveLength(1);
  });

  test('shapes on the chart, its styles and its workbook', () => {
    const shape = '<c:userShapes xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:cdr="http://schemas.openxmlformats.org/drawingml/2006/chartDrawing">'
      + '<cdr:relSizeAnchor><cdr:from><cdr:x>0.25</cdr:x><cdr:y>0.5</cdr:y></cdr:from><cdr:to><cdr:x>0.75</cdr:x><cdr:y>1</cdr:y></cdr:to><cdr:sp><cdr:nvSpPr><cdr:cNvPr id="2" name="Box"/><cdr:cNvSpPr/></cdr:nvSpPr>'
      + '<cdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></cdr:spPr></cdr:sp></cdr:relSizeAnchor></c:userShapes>';
    const { chart, pack } = both(`<c:chartSpace><c:chart>${bars()}</c:chart><c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData><c:userShapes r:id="rId2"/></c:chartSpace>`, (target, part) => {
      target.set('/xl/embeddings/book.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', new Uint8Array([80, 75]));
      target.set('/xl/drawings/drawing1.xml', 'application/vnd.openxmlformats-officedocument.drawingml.chartshapes+xml', shape);
      target.set('/xl/charts/style1.xml', 'application/vnd.ms-office.chartstyle+xml', '<cs:chartStyle xmlns:cs="http://schemas.microsoft.com/office/drawing/2012/chartStyle" id="201"/>');
      target.relate(part, 'package', '/xl/embeddings/book.xlsx', { id: 'rId1' });
      target.relate(part, 'chartUserShapes', '/xl/drawings/drawing1.xml', { id: 'rId2' });
      target.relate(part, 'chartStyle', '/xl/charts/style1.xml', { id: 'rId3', uri: 'http://schemas.microsoft.com/office/2011/relationships/chartStyle' });
    });
    expect(chart).toMatchObject({ shapes: [{ from: [0.25, 0.5], to: [0.75, 1], drawing: { type: 'shape', name: 'Box' } }] });
    expect(chart.workbook?.media).toBeDefined();
    expect(chart.parts?.style).toBeDefined();
    expect(chart.styleSheet).toBeUndefined();
    expect(pack.names.filter((name) => /style|embeddings|drawings/.test(name))).toHaveLength(3);
  });

  test('a zero-byte workbook is left out while the chart keeps its cached data', () => {
    const chart = { ...chartOf(bars()), workbook: { media: 'book.xlsx' } };
    const media = { 'book.xlsx': { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: new Uint8Array() } };
    const { xml, chart: saved, pack } = written({ chart, media });
    expect(xml).not.toContain('externalData');
    expect(pack.names.some((name) => name.endsWith('.xlsx'))).toBe(false);
    expect(saved.series[0]!.values?.values).toEqual([1.5, 2]);
  });

  // Excel does not open a file in which two charts share their styles, and who edits the values of one means only that.
  test('a chart that is there twice has its styles and its workbook twice', () => {
    const media = { s: { type: 'application/vnd.ms-office.chartstyle+xml', data: new Uint8Array([60]), name: '/xl/charts/style1.xml' }, w: { type: 'application/zip', data: new Uint8Array([80]) } };
    const target = new Package(), context = { package: target, source: '/xl/drawings/drawing1.xml', media: new MediaWriter(target, media, '/xl') };
    const chart: Chart = { plots: [], series: [], axes: [], parts: { style: 's' }, workbook: { media: 'w' } };
    writeChart(chart, '/xl/charts', context);
    writeChart(chart, '/xl/charts', context);
    const targets = ['/xl/charts/chart1.xml', '/xl/charts/chart2.xml'].flatMap((part) => target.relationships(part).map(({ target: to }) => to));
    expect([targets.length, new Set(targets).size]).toEqual([4, 4]);
  });
});

test('that bubbles are solid is said by their series, for Office opens no file in which the chart says it', () => {
  const { xml } = written({ chart: { plots: [{ id: '1', type: 'bubble', bubble3D: true, axes: ['x', 'y'] }], series: [{ plot: '1', index: 0 }, { plot: '1', index: 1, bubble3D: false }], axes: [{ id: 'x', type: 'value', crosses: 'y' }, { id: 'y', type: 'value', crosses: 'x' }] }, media: {} });
  expect(xml.match(/<c:bubble3D val="\d"\/>|<\/c:ser>/g)).toEqual(['<c:bubble3D val="1"/>', '</c:ser>', '<c:bubble3D val="0"/>', '</c:ser>']);
});

test('bubbles without sizes are written as alike, for Office draws none otherwise', () => {
  const chart: Chart = { plots: [{ id: '1', type: 'bubble', axes: ['x', 'y'] }], series: [{ plot: '1', index: 0, values: { values: [3, null, 5] } }], axes: [{ id: 'x', type: 'value', crosses: 'y' }, { id: 'y', type: 'value', crosses: 'x' }] };
  const { xml, chart: again } = written({ chart, media: {} });
  expect(xml.match(/<c:bubbleSize>.*<\/c:bubbleSize>/s)![0].match(/<c:v>1<\/c:v>/g)).toHaveLength(3);
  expect(again.series[0]).not.toHaveProperty('sizes');
});

test('a three-dimensional ODF scatter plot becomes XY while surface and 3D bar plots keep depth', () => {
  const axes: Chart['axes'] = [
    { id: 'x', type: 'value', crosses: 'y' }, { id: 'y', type: 'value', crosses: 'x' },
    { id: 'z', type: 'series', crosses: 'x' },
  ];
  for (const type of ['scatter', 'surface', 'bar'] as const) {
    const plot: Plot = { id: '1', type, threeD: type !== 'surface', axes: ['x', 'y', 'z'] };
    const { chart, xml } = written({ chart: { plots: [plot], axes, series: [] }, media: {} });
    const count = type === 'scatter' ? 2 : 3;
    expect(chart.plots[0]!.axes).toHaveLength(count);
    expect(chart.axes.map(({ type }) => type)).toEqual(['value', 'value', 'series'].slice(0, count));
    expect(xml.match(/<c:axId /g)).toHaveLength(count * 2);
    expect(plot.axes).toHaveLength(3);
  }
});

test('a pie is written without the axes it may still have from what it was before', () => {
  const { xml } = written({ chart: { plots: [{ id: '1', type: 'pie', axes: ['c', 'v'] }], series: [], axes: [{ id: 'c', type: 'category', crosses: 'v' }, { id: 'v', type: 'value', crosses: 'c' }] }, media: {} });
  expect(xml).not.toMatch(/axId|catAx|valAx/);
});

test('labels are not said to be where Excel does not know them, for it takes the file for damaged', () => {
  const placed = (type: PlotType, position: LabelPosition, grouping?: Plot['grouping']): string | undefined => written({ chart: {
    plots: [{ id: '1', type, axes: ['c', 'v'], ...(grouping && { grouping }) }], axes: [{ id: 'c', type: 'category', crosses: 'v' }, { id: 'v', type: 'value', crosses: 'c' }],
    series: [{ plot: '1', index: 0, values: { values: [1, 2] }, labels: { showValue: true, position, points: { 1: { position } } } }],
  }, media: {} }).xml.match(/dLblPos val="\w+"/g)?.join(' ');
  expect([placed('bar', 'top', 'clustered'), placed('bar', 'outsideEnd', 'stacked'), placed('area', 'top')]).toEqual([undefined, undefined, undefined]);
  expect([placed('bar', 'outsideEnd', 'clustered'), placed('line', 'top')]).toEqual(['dLblPos val="outEnd" dLblPos val="outEnd"', 'dLblPos val="t" dLblPos val="t"']);
  // In OnlyOffice's row_height_nil.xlsx the column grouping is 'standard'. Excel treats it as clustered.
  expect(placed('bar', 'outsideEnd', 'standard')).toBe('dLblPos val="outEnd" dLblPos val="outEnd"');
  expect(placed('bar', 'outsideEnd', 'percentStacked')).toBeUndefined();
});

test('Excel 3D pies keep plot, series and slice label positions, while 3D columns have none', () => {
  const labels = (position: string) => `<c:dLbls><c:dLbl><c:idx val="0"/><c:dLblPos val="outEnd"/></c:dLbl>`
    + `<c:dLbl><c:idx val="1"/><c:dLblPos val="inEnd"/></c:dLbl><c:dLblPos val="${position}"/></c:dLbls>`;
  const plot = (kind: string) => chartOf(`<c:plotArea><c:${kind}><c:ser><c:idx val="0"/><c:order val="0"/>`
    + `<c:explosion val="10"/>${labels('ctr')}<c:val>${numbers('Sheet1!$B$2:$B$3', 1, 2)}</c:val></c:ser>`
    + `${labels('bestFit')}</c:${kind}></c:plotArea>`);
  const pie = written({ chart: plot('pie3DChart'), media: {} }).chart;
  expect(pie.plots[0]).toMatchObject({ type: 'pie', threeD: true, labels: { position: 'bestFit' } });
  expect(pie.series[0]?.labels).toMatchObject({
    position: 'center', points: { 0: { position: 'outsideEnd' }, 1: { position: 'insideEnd' } },
  });
  expect(written({ chart: plot('bar3DChart'), media: {} }).xml).not.toContain('dLblPos');
});

test('stock charts keep their high-low lines and series after insertion or deletion as in Excel 2021', () => {
  const chart = chartOf(bars());
  const plots: Plot[] = [{ id: 'prices', type: 'stock', axes: chart.plots[0]!.axes, highLowLines: {} }];
  const save = (total: number, visible = total) => {
    const series = Array.from({ length: total }, (_, index) => ({
      plot: 'prices', index, values: { values: [index + 1, index + 3] }, ...(index >= visible && { hidden: true }),
    }));
    return written({ chart: { ...chart, plots, series }, media: {} });
  };
  for (const n of [0, 1, 2, 3, 4, 5, 6]) {
    const { chart: after, xml } = save(n);
    expect(after.plots[0]!.type).toBe('stock');
    expect(xml).toContain('<c:hiLowLines/>');
    expect(after.series.map(({ values }) => values?.values[0])).toEqual(Array.from({ length: n }, (_, i) => i + 1));
  }
  expect(save(4, 2).xml.match(/<c:ser>/g)).toHaveLength(2);
  expect(save(5, 4).xml.match(/<c:ser>/g)).toHaveLength(4);
});

test('a leading # can name a category, and only #N/A can be among the numbers', () => {
  const chart = chartOf(bars()), [series] = chart.series;
  const one = { ...series!, categories: { values: [2025, '#Sales', 2026] }, values: { values: [3, '#Sales', '#N/A', '#DIV/0!', 5] } };
  const { chart: again, xml } = written({ chart: { ...chart, series: [one] }, media: {} });
  expect(xml).toContain('<c:cat><c:strLit>');
  expect(again.series[0]!.categories!.values).toEqual(['2025', '#Sales', '2026']);
  expect(again.series[0]!.values!.values).toEqual([3, 0, '#N/A', 0, 5]);
});

test('the numeric cache agrees with Excel even when the workbook has errors', () => {
  const chart = chartOf(bars()), [series] = chart.series;
  const values = [1, '#DIV/0!', '#N/A', '#NUM!', '#VALUE!', 3, '#REF!', '#NULL!', '#NAME?'];
  const { pack, chart: again } = written({ chart: { ...chart, workbook: { edited: true }, series: [{ ...series!, values: { values } }] }, media: {} });
  expect(again.series[0]!.values!.values).toEqual([1, 0, '#N/A', 0, 0, 3, 0, 0, 0]);
  const book = Package.read(pack.data(pack.names.find((name) => name.endsWith('.xlsx'))!)!);
  const sheet = new TextDecoder().decode(book.data('/xl/worksheets/sheet1.xml'));
  for (const error of values.filter((value) => typeof value === 'string')) expect(sheet).toContain(`t="e"><v>${error}</v>`);
});

test('dates among names are names as the cells show them, also in a workbook that counts from 1904', () => {
  const chart = chartOf(bars()), [series] = chart.series, categories = { formula: 'Sheet1!$A$2:$A$4', format: 'm/d/yyyy', values: [45658, '', 1] };
  const names = (date1904?: boolean) => written({ chart: { ...chart, ...(date1904 && { date1904 }), series: [{ ...series!, categories }] }, media: {} }).chart.series[0]!.categories?.values;
  expect([names(), names(true)]).toEqual([['1/1/2025', '', '1/1/1900'], ['1/2/2029', '', '1/2/1904']]);
});
