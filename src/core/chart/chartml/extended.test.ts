// The kinds of charts since Office 2016, which have a format of their own, and the style parts beside them.
import { expect, test } from 'vitest';
import { requiredBy } from '../../drawing/ooxml/frame.ts';
import type { Package } from '../../package/opc.ts';
import { xml } from '../../package/xml.ts';
import type { PlotType } from '../model.ts';
import { open, packed, painted, written } from '../testing.ts';

const space = (series: string, axes = '', data = '<cx:strDim type="cat"><cx:f>S!$A$2:$A$4</cx:f><cx:lvl ptCount="3"><cx:pt idx="0">a</cx:pt><cx:pt idx="1">b</cx:pt><cx:pt idx="2">c</cx:pt></cx:lvl></cx:strDim>'
  + '<cx:numDim type="val"><cx:f dir="row">S!$B$2:$B$4</cx:f><cx:lvl ptCount="3" formatCode="General"><cx:pt idx="0">10</cx:pt><cx:pt idx="1">-4</cx:pt><cx:pt idx="2">6</cx:pt></cx:lvl></cx:numDim>'): string =>
  `<cx:chartSpace><cx:chartData><cx:data id="0">${data}</cx:data></cx:chartData><cx:chart><cx:title pos="t" align="ctr" overlay="0"/><cx:plotArea><cx:plotAreaRegion>${series}</cx:plotAreaRegion>${axes}</cx:plotArea><cx:legend pos="t" align="ctr" overlay="0"/></cx:chart></cx:chartSpace>`;
const AXES = '<cx:axis id="0"><cx:catScaling gapWidth="0.5"/><cx:tickLabels/></cx:axis><cx:axis id="1"><cx:valScaling max="20"/><cx:majorGridlines/><cx:tickLabels/></cx:axis>';
const NAMED = '<cx:tx><cx:txData><cx:f>S!$B$1</cx:f><cx:v>Cash</cx:v></cx:txData></cx:tx>';

const same = (xml: string, more?: (pack: Package, part: string) => void) => {
  const first = open(packed(xml, more)), again = written(first);
  expect(again.chart).toEqual(first.chart);
  return { ...again, chart: first.chart };
};

test('a waterfall', () => {
  const { chart, xml } = same(space(`<cx:series layoutId="waterfall" uniqueId="{1}">${NAMED}<cx:dataPt idx="2"><cx:spPr><a:noFill/></cx:spPr></cx:dataPt><cx:dataLabels pos="outEnd"><cx:visibility seriesName="0" categoryName="0" value="1"/></cx:dataLabels><cx:dataId val="0"/>`
    + '<cx:layoutPr><cx:visibility connectorLines="0"/><cx:subtotals><cx:idx val="2"/></cx:subtotals></cx:layoutPr></cx:series>', AXES));
  expect(chart.series).toMatchObject([{
    name: { formula: 'S!$B$1', values: ['Cash'] }, categories: { values: ['a', 'b', 'c'] }, values: { formula: 'S!$B$2:$B$4', byRow: true, values: [10, -4, 6] },
    subtotals: [2], connectorLines: false, points: { 2: { fill: { type: 'none' } } }, labels: { showValue: true, position: 'outsideEnd' },
  }]);
  expect(chart.plots).toMatchObject([{ type: 'waterfall' }]);
  expect(chart.axes).toMatchObject([{ type: 'category', gapWidth: 0.5 }, { type: 'value', max: 20, majorGridlines: {} }]);
  expect(xml).toMatch(/^<\?xml[^>]*>\s*<cx:chartSpace/);
});

test('a histogram with the line of a pareto chart, which names its owner', () => {
  const { chart } = same(space(`<cx:series layoutId="clusteredColumn" uniqueId="{1}"><cx:dataId val="0"/><cx:layoutPr><cx:binning intervalClosed="r" underflow="auto"><cx:binSize val="5"/></cx:binning></cx:layoutPr><cx:axisId val="1"/></cx:series>`
    + '<cx:series layoutId="paretoLine" ownerIdx="0" uniqueId="{2}"><cx:axisId val="2"/></cx:series>', `${AXES}<cx:axis id="2"><cx:valScaling min="0" max="1"/><cx:units unit="percentage"/><cx:tickLabels/></cx:axis>`));
  expect(chart.plots.map(({ type }) => type)).toEqual(['histogram', 'paretoLine']);
  expect(chart.series[0]!.bins).toEqual({ size: 5, underflow: 'auto', closed: 'right' });
  expect(chart.series[1]!.owner).toBe(0);
});

test('only numbers are among the values: PowerPoint does not open it otherwise', () => {
  const { chart, media } = same(space('<cx:series layoutId="funnel" uniqueId="{1}"><cx:dataId val="0"/></cx:series>', AXES)), [one] = chart.series;
  const again = written({ chart: { ...chart, series: [{ ...one!, values: { values: [3, 'word', '#N/A', '', null, 4, '#Sales'] } }] }, media }).chart;
  expect(again.series[0]!.values!.values).toEqual([3, 0, null, 0, null, 4, 0]);
});

test('the words of a title may be only in the text that says how it looks', () => {
  const titled = (inside: string): string => space('<cx:series layoutId="funnel" uniqueId="{1}"><cx:dataId val="0"/></cx:series>', AXES).replace('<cx:title pos="t" align="ctr" overlay="0"/>', `<cx:title pos="t">${inside}</cx:title>`);
  const look = (run: string): string => `<cx:txPr><a:bodyPr/><a:p><a:pPr><a:defRPr b="1"/></a:pPr>${run}</a:p></cx:txPr>`;
  expect(JSON.stringify(same(titled(look('<a:r><a:t>Treemap</a:t></a:r>'))).chart.title!.text)).toContain('Treemap');
  expect(same(titled(look('<a:endParaRPr/>'))).chart.title!.text).toBeUndefined();
});

test('boxes, treemaps and maps have settings of their own', () => {
  expect(same(space('<cx:series layoutId="boxWhisker" uniqueId="{1}"><cx:dataId val="0"/><cx:layoutPr><cx:visibility meanLine="1" meanMarker="0" nonoutliers="1" outliers="0"/><cx:statistics quartileMethod="inclusive"/></cx:layoutPr></cx:series>', AXES)).chart.series[0])
    .toMatchObject({ meanLine: true, meanMarker: false, innerPoints: true, outliers: false, quartiles: 'inclusive' });
  expect(same(space('<cx:series layoutId="treemap" uniqueId="{1}"><cx:dataId val="0"/><cx:layoutPr><cx:parentLabelLayout val="banner"/></cx:layoutPr></cx:series>')).chart.series[0]!.parentLabels).toBe('banner');
  expect(same(space('<cx:series layoutId="regionMap" uniqueId="{1}"><cx:dataId val="0"/><cx:layoutPr><cx:regionLabelLayout val="showAll"/><cx:geography projectionType="miller" cultureLanguage="en-US"/></cx:layoutPr></cx:series>')).chart.series[0]!.regions)
    .toMatchObject({ labels: 'all', extra: expect.stringContaining('projectionType="miller"') as string });
});

test('the style beside it says what it looks like', () => {
  const style = '<cs:chartStyle xmlns:cs="http://schemas.microsoft.com/office/drawing/2012/chartStyle" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" id="1">'
    + '<cs:chartArea><cs:lnRef idx="0"/><cs:fillRef idx="0"/><cs:effectRef idx="0"/><cs:fontRef idx="minor"><a:srgbClr val="FFFFFF"/></cs:fontRef><cs:spPr><a:solidFill><a:srgbClr val="112233"/></a:solidFill></cs:spPr><cs:defRPr sz="1200"/></cs:chartArea>'
    + '<cs:dataPoint><cs:lnRef idx="0"/><cs:fillRef idx="1"><cs:styleClr val="auto"/></cs:fillRef><cs:effectRef idx="0"/><cs:fontRef idx="minor"/></cs:dataPoint></cs:chartStyle>';
  const colors = '<cs:colorStyle xmlns:cs="http://schemas.microsoft.com/office/drawing/2012/chartStyle" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" meth="withinLinear" id="14"><a:schemeClr val="accent2"/><cs:variation/><cs:variation><a:lumMod val="60000"/></cs:variation></cs:colorStyle>';
  const { chart } = same(space('<cx:series layoutId="waterfall" uniqueId="{1}"><cx:dataId val="0"/></cx:series>', AXES), (pack, part) => {
    for (const [name, type, xml] of [['style1', 'chartStyle', style], ['colors1', 'chartColorStyle', colors]] as const) {
      pack.set(`/xl/charts/${name}.xml`, `application/vnd.ms-office.${type.toLowerCase()}+xml`, xml);
      pack.relate(part, type, `/xl/charts/${name}.xml`, { uri: `http://schemas.microsoft.com/office/2011/relationships/${type}` });
    }
  });
  expect(chart.styleSheet).toMatchObject({
    looks: { chartArea: { fill: { type: 'solid', color: { rgb: '112233' } }, font: { size: 12, color: { rgb: 'FFFFFF' } } }, dataPoint: { style: { fill: { index: 1, color: { theme: 'phClr' } } } } },
    colors: [{ theme: 'accent2' }], variations: [[], [['lumMod', 0.6]]], method: 'withinLinear',
  });
  const [background] = painted(chart).scene;
  expect(JSON.stringify(background)).toContain('[17,34,51,1]');
});

// PowerPoint 2021 does not open a file with such a chart otherwise.
test('without a style and colors it gets the usual ones, which are not read again', () => {
  const { pack, chart } = same(space(`<cx:series layoutId="funnel">${NAMED}</cx:series>`)), beside = pack.relationships('/xl/charts/chartEx1.xml').map(({ target }) => target);
  expect(chart).not.toHaveProperty('parts');
  expect(chart).not.toHaveProperty('styleSheet');
  expect(beside.map((name) => pack.xml(name)?.name)).toEqual(['cs:chartStyle', 'cs:colorStyle']);
  expect(pack.xml(beside[0]!)!.children).toHaveLength(31);
  expect(new TextDecoder().decode(pack.data(beside[1]!))).toContain('<a:schemeClr val="accent6"/><cs:variation/>');
});

test('dates that are categories are written as they are shown', () => {
  const first = open(packed(space('<cx:series layoutId="funnel" uniqueId="{1}"><cx:dataId val="0"/></cx:series>', AXES))), [series] = first.chart.series;
  const chart = { ...first.chart, series: [{ ...series!, categories: { values: [37500, 37501.5, null], format: 'd mmm yyyy' } }] };
  expect(written({ ...first, chart }).chart.series[0]!.categories!.values).toEqual(['1 Sep 2002', '2 Sep 2002', null]);
});

test('funnels and maps ask for the later version of Office that brought them', () => {
  const frame = xml('graphicFrame', null, xml('a:graphic', null, xml('a:graphicData', null, xml('cx:chart'))));
  const needed = (type: PlotType): string | undefined => requiredBy(frame, { type: 'chart', id: '1', chart: { plots: [{ id: '1', type }], series: [], axes: [] } });
  expect([needed('waterfall'), needed('funnel'), needed('map')]).toEqual(['cx1', 'cx2', 'cx4']);
});
