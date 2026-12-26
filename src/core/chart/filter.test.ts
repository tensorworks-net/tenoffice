// Categories that the filter of a chart hides: what is left to be drawn, and how a file has it.
import { describe, expect, test } from 'vitest';
import type { Chart, ChartData, Series } from './model.ts';
import { withoutHidden } from './filter.ts';
import { elementsIn } from './paint/hit.ts';
import { data, open, packed, painted, series, textsIn, written } from './testing.ts';

const cells = (formula: string, own: ChartData): ChartData => ({ formula, ...own });
const NAMES = cells('Sheet1!$A$2:$A$5', data('Ann', 'Bob', 'Cid', 'Dee')), AXES: Chart['axes'] = [{ id: 'c', type: 'category', crosses: 'v' }, { id: 'v', type: 'value', crosses: 'c' }];
const RED = { fill: { type: 'solid', color: { rgb: 'FF0000' } } } as const, BLUE = { fill: { type: 'solid', color: { rgb: '0000FF' } } } as const;
const columns = (more: Partial<Chart> = {}, one: Partial<Series> = {}): Chart => ({
  plots: [{ id: '1', type: 'bar', grouping: 'clustered', axes: ['c', 'v'] }], axes: AXES,
  series: [series(0, 'Sales', NAMES, cells('Sheet1!$B$2:$B$5', data(1, 2, 3, 4)), { points: { 1: RED, 3: BLUE }, ...one })], ...more,
});
const pointsOf = (chart: Chart): (number | undefined)[] => elementsIn(painted(chart)).flatMap((one) => (one.element === 'series' && one.point !== undefined ? [one.point] : []));

describe('what is drawn', () => {
  test('is the rest, whose points are counted among all', () => {
    const chart = columns({ hiddenCategories: [1] });
    expect(textsIn(painted(chart)).filter((text) => /^[A-Z]/.test(text) && text !== 'Sales')).toEqual(['Ann', 'Cid', 'Dee']);
    expect(pointsOf(chart)).toEqual([0, 2, 3]);
  });
  test('a pie, its legend and what this says of single entries', () => {
    const pie = columns({ plots: [{ id: '1', type: 'pie', varyColors: true }], axes: [], legend: { entries: { 1: { hidden: true }, 2: { hidden: true } } }, hiddenCategories: [1] });
    const layout = painted(pie), entries = elementsIn(layout).flatMap((one) => (one.element === 'legendEntry' ? [one.entry] : []));
    expect(textsIn(layout)).not.toContain('Cid');
    expect(entries).toEqual([0, 3]);
    expect(withoutHidden(pie).legend!.entries).toEqual({ 1: { hidden: true } });
  });
  test('groups are named at the first of their members that is left', () => {
    const groups = { ...NAMES, levels: [['x', null, 'y', null]] };
    expect(withoutHidden(columns({ hiddenCategories: [0, 3] }, { categories: groups })).series[0]!.categories!.levels).toEqual([['x', 'y']]);
  });
  test('the same chart, where nothing is hidden', () => {
    const chart = columns();
    expect(withoutHidden(chart)).toBe(chart);
  });
});

describe('a file', () => {
  const chart = columns({ hiddenCategories: [1, 3] }, { labels: { showValue: true, points: { 3: { showValue: true, position: 'center' } } } });
  const { xml, chart: again } = written({ chart, media: {} }), [read] = again.series;

  test('has the cells of the rest, and where all are', () => {
    expect(xml).toContain('<c:f>(Sheet1!$B$2,Sheet1!$B$4)</c:f>');
    expect(xml).toContain('<c15:fullRef><c15:sqref>Sheet1!$B$2:$B$5</c15:sqref></c15:fullRef>');
    expect(xml).not.toContain('Bob');
  });
  test('is read as it was, but for what the hidden cells hold', () => {
    expect(again.hiddenCategories).toEqual([1, 3]);
    expect(read).toMatchObject({ values: { formula: 'Sheet1!$B$2:$B$5', values: [1, null, 3, null] }, categories: { formula: NAMES.formula, values: ['Ann', null, 'Cid', null] } });
  });
  test('knows how the hidden points looked', () => {
    expect(xml).toMatch(/<c15:categoryFilterException><c15:sqref>Sheet1!\$B\$5<\/c15:sqref><c15:spPr>.*0000FF.*<\/c15:spPr><c15:dLbl>/);
    expect(read!.points).toMatchObject({ 1: RED, 3: BLUE });
    expect(read!.labels!.points).toMatchObject({ 3: { showValue: true, position: 'center' } });
  });
  test('keeps the values of a series that has more of them than there are categories', () => {
    const more = written({ chart: { ...chart, series: [...chart.series, series(1, 'More', undefined, data(5, 6, 7, 8, 9, 10))] }, media: {} }).chart;
    expect(more.series[1]!.values!.values).toEqual([5, null, 7, null, 9, 10]);
    expect(more.series[0]!.values!.values.slice(0, 4)).toEqual([1, null, 3, null]);
    expect(more.hiddenCategories).toEqual([1, 3]);
  });
  test('of bubbles has the sizes behind the last value', () => {
    const [down, across, sizes] = [cells('Sheet1!$A$2:$A$4', data(1, 2, 3)), cells('Sheet1!$B$2:$B$4', data(4, 5, 6)), cells('Sheet1!$C$2:$C$5', data(7, 8, 9, 2))];
    const chart = columns({ plots: [{ id: '1', type: 'bubble', axes: ['c', 'v'] }], hiddenCategories: [0] }, { categories: down, values: across, sizes });
    const { chart: same } = written({ chart, media: {} });
    expect([same.series[0]!.sizes!.values, same.hiddenCategories]).toEqual([[null, 8, 9, 2], [0]]);
  });
  test('where the values are in a row, and in groups of names', () => {
    const across = columns({ hiddenCategories: [0] }, {
      categories: { ...cells("'My sheet'!$B$1:$E$2", data('a', 'b', 'c', 'd')), levels: [['x', null, 'y', null]] }, values: cells("'My sheet'!$B$3:$E$3", data(1, 2, 3, 4)),
    });
    const { xml: text, chart: same } = written({ chart: across, media: {} });
    expect(text).toContain("<c:f>'My sheet'!$C$1:$E$2</c:f>");
    expect(same.series[0]).toMatchObject({ values: { formula: "'My sheet'!$B$3:$E$3", values: [null, 2, 3, 4] }, categories: { levels: [[null, 'x', 'y', null]] } });
  });
  test('of a series that is hidden, says where its cells are in a place of its own', () => {
    const two = columns({}, { hidden: true }), { xml: text, chart: same } = written({ chart: { ...two, series: [...two.series, series(1, 'Costs', NAMES, cells('Sheet1!$C$2:$C$5', data(4, 3, 2, 1)))] }, media: {} });
    expect(text.slice(text.indexOf('<c15:ser>'))).not.toContain('<c:f>');
    expect(same.series[0]).toMatchObject({ hidden: true, values: { formula: 'Sheet1!$B$2:$B$5', values: [1, 2, 3, 4] } });
  });
  // What Excel writes for four categories without the third, and a second series that is hidden.
  test('of Excel has what is beside the cells before them', () => {
    const uri = 'uri="{02D57815-91ED-43cb-92C2-25804820EDAC}"', points = (...values: number[]): string => `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${values.map((value, i) => `<c:pt idx="${i}"><c:v>${value}</c:v></c:pt>`).join('')}</c:numCache>`;
    const shown = `<c:extLst><c:ext ${uri}><c15:fullRef><c15:sqref>Sheet1!$B$2:$B$5</c15:sqref></c15:fullRef></c:ext></c:extLst><c:f>(Sheet1!$B$2:$B$3,Sheet1!$B$5)</c:f>${points(4.3, 2.5, 4.5)}`;
    const hidden = `<c:extLst><c:ext ${uri}><c15:fullRef><c15:sqref>Sheet1!$C$2:$C$5</c15:sqref></c15:fullRef><c15:formulaRef><c15:sqref>(Sheet1!$C$2:$C$3,Sheet1!$C$5)</c15:sqref></c15:formulaRef></c:ext></c:extLst>${points(2.4, 4.4, 2.8)}`;
    const first = open(packed(`<c:chartSpace><c:chart><c:plotArea><c:barChart><c:ser><c:idx val="0"/><c:order val="0"/><c:val><c:numRef>${shown}</c:numRef></c:val></c:ser><c:extLst><c:ext ${uri}><c15:filteredBarSeries>`
      + `<c15:ser><c:idx val="1"/><c:order val="1"/><c:val><c:numRef>${hidden}</c:numRef></c:val></c15:ser></c15:filteredBarSeries></c:ext></c:extLst></c:barChart></c:plotArea></c:chart></c:chartSpace>`));
    expect(first.chart.hiddenCategories).toEqual([2]);
    expect(first.chart.series).toMatchObject([{ values: { formula: 'Sheet1!$B$2:$B$5', values: [4.3, 2.5, null, 4.5] } }, { hidden: true, values: { formula: 'Sheet1!$C$2:$C$5', values: [2.4, 4.4, null, 2.8] } }]);
    const { xml } = written(first);
    expect(xml).toContain(shown);
    expect(xml).toContain(hidden);
  });
  test('whose references cannot be compared stays as it is', () => {
    const odd = '<c:val><c:numRef><c:f>Sheet1!Sales</c:f><c:numCache><c:ptCount val="1"/><c:pt idx="0"><c:v>5</c:v></c:pt></c:numCache><c:extLst><c:ext uri="{02D57815-91ED-43cb-92C2-25804820EDAC}">'
      + '<c15:fullRef><c15:sqref>Sheet1!All</c15:sqref></c15:fullRef></c:ext></c:extLst></c:numRef></c:val>';
    const first = open(packed(`<c:chartSpace><c:chart><c:plotArea><c:barChart><c:ser><c:idx val="0"/><c:order val="0"/>${odd}</c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`));
    expect(first.chart.hiddenCategories).toBeUndefined();
    expect(written(first).xml).toContain('<c15:sqref>Sheet1!All</c15:sqref>');
  });
});
