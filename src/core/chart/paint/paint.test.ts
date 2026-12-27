// Whole charts, drawn with letters that are all half as wide as the font is large.
import { describe, expect, test } from 'vitest';
import type { Item, PathItem, Rect } from '../../paint/scene.ts';
import { itemBounds } from '../../paint/bounds.ts';
import type { Axis, Chart, DataLabels, Legend, Plot, Series, StyleSheet } from '../model.ts';
import { richText } from '../../text/text.ts';
import { data, environment, everyItem, painted, series, textsIn } from '../testing.ts';
import type { ChartElement } from './elements.ts';
import { boundsOfElement, elementsIn, hitTest } from './hit.ts';
import type { ChartEnvironment } from './environment.ts';
import { paintChart, type ChartLayout } from './paint.ts';

const NAMES = data('North', 'South', 'East');
const AXES: Chart['axes'] = [{ id: 'c', type: 'category', position: 'bottom', crosses: 'v' }, { id: 'v', type: 'value', position: 'left', crosses: 'c', majorGridlines: {}, betweenCategories: true }];
const chart = (plot: Partial<Plot> = {}, all: readonly Series[] = [series(0, 'Ann', NAMES, data(10, 20, 30)), series(1, 'Bob', NAMES, data(5, 15, 25))], more: Partial<Chart> = {}): Chart =>
  ({ plots: [{ id: '1', type: 'bar', grouping: 'clustered', axes: ['c', 'v'], ...plot }], series: all, axes: AXES, ...more });
const boundsOf = (layout: ChartLayout, element: ChartElement): Rect => {
  const found = boundsOfElement(layout, element);
  if (!found) throw new Error(`no ${JSON.stringify(element)}`);
  return found;
};
const bar = (layout: ChartLayout, index: number, point: number): Rect => boundsOf(layout, { element: 'series', series: index, point });

describe('columns', () => {
  const layout = painted(chart());

  test('are as high as their values, and stand on one line', () => {
    const [ten, twenty, thirty] = [0, 1, 2].map((point) => bar(layout, 0, point)) as [Rect, Rect, Rect];
    expect(twenty.height / ten.height).toBeCloseTo(2);
    expect(thirty.height / ten.height).toBeCloseTo(3);
    expect(ten.y + ten.height).toBeCloseTo(thirty.y + thirty.height);
  });

  test('beside each other, with one and a half times their width between the groups', () => {
    const a = bar(layout, 0, 0), b = bar(layout, 1, 0), next = bar(layout, 0, 1);
    expect(b.x).toBeCloseTo(a.x + a.width);
    expect(next.x - b.x - b.width).toBeCloseTo(1.5 * a.width);
  });

  test('stacked, and as parts of a hundred', () => {
    const stacked = painted(chart({ grouping: 'stacked', overlap: 100 })), low = bar(stacked, 0, 1), high = bar(stacked, 1, 1);
    expect(high.x).toBeCloseTo(low.x);
    expect(high.y + high.height).toBeCloseTo(low.y);
    const parts = painted(chart({ grouping: 'percentStacked', overlap: 100 }));
    expect(textsIn(parts)).toContain('100%');
    expect(bar(parts, 0, 0).height / (bar(parts, 0, 0).height + bar(parts, 1, 0).height)).toBeCloseTo(10 / 15);
  });

  test('lying ones start at the bottom', () => {
    const lying = painted(chart({ horizontal: true })), first = bar(lying, 0, 0), last = bar(lying, 0, 2);
    expect(first.y).toBeGreaterThan(last.y);
    expect(last.width / first.width).toBeCloseTo(3);
  });
});

describe('a chart is painted again', () => {
  const one = chart(), { fonts } = environment, usual: ChartEnvironment = { fonts, colors: { map: {} } };
  const paint = (more: Partial<ChartEnvironment> = {}, width = 400, what = one) => paintChart(what, width, 300, { ...usual, ...more });

  test('only when something it is painted from is another', () => {
    const colors = { ...usual.colors }, first = paint();
    expect(paint({ colors, images: () => undefined, paragraphs: () => [] })).toBe(first);
    expect(paint({}, 401)).not.toBe(first);
    expect(paint({}, 400, { ...one })).not.toBe(first);
    const again = paint();
    expect(paint({ formatNumber: String })).not.toBe(again);
    expect(paint({ colors: { map: { bg1: 'dk1' } } })).not.toBe(paint());
  });
  test('when the size of a picture in it becomes known', () => {
    const pictured = chart({}, undefined, { area: { fill: { type: 'image', media: 'a', tile: {} } as never } });
    const unknown = paint({ images: () => undefined }, 400, pictured), known = paint({ images: () => ({ width: 10, height: 10 }) }, 400, pictured);
    expect(known).not.toBe(unknown);
    expect(paint({ images: () => ({ width: 10, height: 10 }) }, 400, pictured)).toBe(known);
  });
});

describe('axes the other way round', () => {
  const reversed = (which: string): Chart['axes'] => AXES.map((axis) => (axis.id === which ? { ...axis, reversed: true } : axis));

  test('turn the columns of a group around, too', () => {
    const layout = painted(chart({}, undefined, { axes: reversed('c') })), ann = bar(layout, 0, 0), bob = bar(layout, 1, 0);
    expect(ann.x).toBeCloseTo(bob.x + bob.width);
    expect(bar(layout, 0, 1).x).toBeLessThan(ann.x);
  });

  test('and hang them from the top', () => {
    const layout = painted(chart({}, undefined, { axes: reversed('v') })), one = bar(layout, 0, 0), three = bar(layout, 0, 2);
    expect(one.y).toBeCloseTo(three.y);
    expect(three.height / one.height).toBeCloseTo(3);
  });
});

test('columns stand on one where the axis is logarithmic, and hang from there', () => {
  const logarithmic = AXES.map((axis) => (axis.type === 'value' ? { ...axis, logBase: 10 } : axis));
  const layout = painted(chart({}, [series(0, 'Ann', NAMES, data(0.1, 10, 100))], { axes: logarithmic }));
  const [tenth, ten, hundred] = [0, 1, 2].map((point) => bar(layout, 0, point)) as [Rect, Rect, Rect];
  expect(tenth.y).toBeCloseTo(ten.y + ten.height);
  expect(tenth.height).toBeCloseTo(ten.height);
  expect(hundred.height).toBeCloseTo(2 * ten.height);
});

test('second axes that are hidden, for they are the same as the first', () => {
  const second = AXES.map((axis) => ({ ...axis, id: `${axis.id}2`, crosses: axis.id === 'c' ? 'v2' : 'c2' })), values = data(1000, 2000, 3000);
  const with2 = (hidden: boolean): ChartLayout => painted({
    plots: [{ id: '1', type: 'bar', axes: ['c', 'v'] }, { id: '2', type: 'bar', axes: ['c2', 'v2'] }], axes: [...AXES, ...second.map((axis) => ({ ...axis, hidden }))],
    series: [series(0, 'Ann', NAMES, data(10, 20, 30)), { ...series(1, 'Bob', NAMES, values), plot: '2' }],
  });
  expect(bar(with2(true), 0, 2).height).toBeLessThan(5);
  expect(bar(with2(false), 0, 2).height).toBeGreaterThan(100);
});

describe('dates', () => {
  // 1 January, 1 February and 1 May 2024.
  const axes = AXES.map((axis) => (axis.id === 'c' ? { ...axis, type: 'date' as const, format: 'm/d/yyyy' } : axis));
  const layout = painted(chart({}, [series(0, 'Ann', data(45292, 45323, 45413), data(1, 2, 3))], { axes }));
  const middle = (point: number): number => { const { x, width } = bar(layout, 0, point); return x + width / 2; };

  test('stand as far apart as they are', () => expect((middle(2) - middle(1)) / (middle(1) - middle(0))).toBeCloseTo(3));
  test('in the order of time, whatever that of the cells', () => {
    const mixed = painted(chart({}, [series(0, 'Ann', data(45413, 45292, 45323), data(3, 1, 2))], { axes }));
    expect(bar(mixed, 0, 1).x).toBeCloseTo(bar(layout, 0, 0).x);
  });
  test('but not of rows that have neither a date nor a value', () => { // ShapeCrawler's 003 chart.pptx
    const alone = painted(chart({}, [series(0, 'Ann', data(null, 45292, null), data(null, 1, null))], { axes })), { x, width } = bar(alone, 0, 1);
    expect(width).toBeGreaterThan(50);
    expect(x + width / 2).toBeGreaterThan(150);
  });
});

test('the axes say what is where', () => {
  const texts = textsIn(painted(chart()));
  expect(texts).toEqual(expect.arrayContaining(['North', 'South', 'East', '0', '30']));
});

test('without its axis a title is still there, flat or with depth', () => {
  for (const threeD of [false, true]) {
    const without = (more: object): string[] => textsIn(painted(chart({ threeD }, undefined, { axes: AXES.map((axis) => ({ ...axis, hidden: true, ...more })) })));
    expect(without({})).toEqual([]);
    expect(without({ title: {} })).toEqual(['Axis Title', 'Axis Title']);
  }
});

test('a chart with one series has its name for a title, unless it was told not to', () => {
  const only = [series(0, 'Ann', NAMES, data(1, 2, 3))];
  expect(textsIn(painted(chart({}, only)))).toContain('Ann');
  expect(textsIn(painted(chart({}, only, { noAutoTitle: true })))).not.toContain('Ann');
});

test('groups of categories are below their names, or in front of them', () => {
  const grouped = { values: ['Q1', 'Q2', 'Q1'], levels: [['2008', null, '2009']] }, all = [series(0, 'Ann', grouped, data(1, 2, 3))];
  const said = (singleLevel: boolean): string[] => textsIn(painted(chart({}, all, { noAutoTitle: true, axes: AXES.map((axis) => (axis.id === 'c' ? { ...axis, singleLevel } : { ...axis, hidden: true })) })));
  expect([said(false).toSorted(), said(true).toSorted()]).toEqual([['2008', '2009', 'Q1', 'Q1', 'Q2'], ['2008 Q1', '2008 Q2', '2009 Q1']]);
  expect(textsIn(painted(chart({ type: 'pie' }, all, { axes: [], legend: {}, plots: [{ id: '1', type: 'pie', varyColors: true }] })))).toContain('2008 Q2');
});

test('3-D charts have tables of their values, too', () => {
  const layout = painted(chart({ threeD: true }, undefined, { dataTable: { keys: true, outline: true } })), table = boundsOf(layout, { element: 'dataTable' });
  expect(textsIn(layout)).toEqual(expect.arrayContaining(['North', 'Ann', '25']));
  expect(textsIn(layout).filter((text) => text === 'North')).toHaveLength(1);
  expect(table.y).toBeGreaterThan(boundsOf(layout, { element: 'series', series: 0 }).y);
  expect(table.y + table.height).toBeLessThan(302);
});

test('a title of spaces takes its room', () => {
  const top = (more: Partial<Chart>): number => bar(painted(chart({}, undefined, more)), 0, 2).y;
  expect(top({ title: { text: richText(' ') } })).toBe(top({ title: { text: richText('Sales') } }));
  expect(top({ title: { text: richText('Sales') } })).toBeGreaterThan(top({ noAutoTitle: true }));
});

test('a name from an empty cell is empty, and no name is a number', () => {
  const { name: _, ...unnamed } = series(0, '', NAMES, data(1, 2, 3)), empty: Series = { ...unnamed, name: data(null) };
  const said = (one: Series, more: Partial<Chart> = { title: {} }): string[] => textsIn(painted(chart({}, [one], { legend: {}, ...more })));
  expect(said(unnamed)).toEqual(expect.arrayContaining(['Chart Title', 'Series1']));
  expect(said(empty)).toContain('Chart Title');
  expect(said(empty)).not.toContain('Series1');
  expect(said(empty, {})).not.toContain('Chart Title');
});

test('a pie is titled by the one series it shows', () => {
  expect(textsIn(painted(chart({ type: 'pie' }, undefined, { axes: [] })))).toContain('Ann');
  expect(textsIn(painted(chart({ type: 'pie' }, undefined, { axes: [], title: {} })))).not.toContain('Chart Title');
  expect(textsIn(painted(chart({ type: 'doughnut' }, undefined, { axes: [], title: {} })))).toContain('Chart Title');
});

test('a title that lies beside an upright axis breaks into lines instead of taking the plot its room', () => {
  const titled = (angle: number): ChartLayout => painted(chart({}, undefined, { axes: AXES.map((axis) => (axis.id === 'v' ? { ...axis, title: { source: data('All that was sold in every quarter of the year'), body: { rotation: angle } } } : axis)) }));
  const lying = boundsOf(titled(0), { element: 'axisTitle', axis: 'v' }), upright = boundsOf(titled(-90), { element: 'axisTitle', axis: 'v' });
  expect(lying.width).toBeGreaterThan(30);
  expect(lying.width).toBeLessThan(100);
  expect(upright.width).toBeLessThan(30);
});

test('a title that takes no room from the plot stays inside the chart', () => {
  const axes = AXES.map((axis) => ({ ...axis, title: { source: data('Sold'), overlay: true } })), layout = painted(chart({}, undefined, { axes }));
  const across = boundsOf(layout, { element: 'axisTitle', axis: 'c' }), up = boundsOf(layout, { element: 'axisTitle', axis: 'v' });
  expect(across.y + across.height).toBeLessThan(303); // letters count with all their font could need
  expect(up.x).toBeGreaterThan(-3);
});

test('letters of a title may stand on each other', () => {
  const layout = painted(chart({}, undefined, { axes: AXES.map((axis) => (axis.id === 'v' ? { ...axis, title: { source: data('Sold'), body: { direction: 'stacked' } } } : axis)) }));
  const { width, height } = boundsOf(layout, { element: 'axisTitle', axis: 'v' });
  expect(height).toBeGreaterThan(2.5 * width);
  expect(height).toBeLessThan(100);
});

test('the legend takes its room from the plot', () => {
  const without = painted(chart()), beside = painted(chart({}, undefined, { legend: {} })), over = painted(chart({}, undefined, { legend: { overlay: true } }));
  const right = (layout: ChartLayout): number => { const { x, width } = bar(layout, 1, 2); return x + width; };
  expect(textsIn(beside)).toEqual(expect.arrayContaining(['Ann', 'Bob']));
  expect(right(beside)).toBeLessThanOrEqual(boundsOf(beside, { element: 'legend' }).x);
  expect(right(over)).toBeCloseTo(right(without));
  expect(textsIn(painted(chart({}, undefined, { legend: { entries: { 0: { hidden: true } } } })))).not.toContain('Ann');
});

test('a series with a number that cannot be has a color all the same', () => {
  for (const index of [-3, 1.5]) for (const style of [2, 34]) {
    expect(boundsOfElement(painted(chart({}, [series(index, 'Ann', NAMES, data(1, 2, 3))], { style })), { element: 'series', series: 0 })).toBeDefined();
  }
});

test('a hidden series is not drawn, and the others keep their colors', () => {
  const color = (layout: ChartLayout): unknown => [...everyItem(layout.scene)].find((item): item is PathItem => item.type === 'path' && JSON.stringify(item.source) === '{"element":"series","series":1,"point":0}')?.fill;
  const one = painted(chart({}, [{ ...series(0, 'Ann', NAMES, data(1, 2, 3)), hidden: true }, series(1, 'Bob', NAMES, data(5, 15, 25))]));
  expect(boundsOfElement(one, { element: 'series', series: 0 })).toBeUndefined();
  expect(color(one)).toBeDefined();
  expect(color(one)).toEqual(color(painted(chart())));
});

test.each(['top', undefined] as const)('a box that is as high as a row has all entries in it, also where one is longer than the others: %s', (position) => {
  const names = ['Ann', 'Bob', 'All of the others together'], layout = { x: 0.1, y: 0.02, width: 0.8, height: 0.07, xEdge: true, yEdge: true };
  const all = painted(chart({}, names.map((name, i) => series(i, name, NAMES, data(1, 2, 3))), { legend: { ...(position && { position }), layout } }), 400, 300);
  expect(textsIn(all)).toEqual(expect.arrayContaining(names));
  const boxes = names.map((_, entry) => boundsOf(all, { element: 'legendEntry', entry })), box = boundsOf(all, { element: 'legend' });
  expect(new Set(boxes.map(({ y, height }) => Math.round(y + height / 2))).size).toBe(1);
  expect(boxes[2]!.x + boxes[2]!.width).toBeLessThanOrEqual(box.x + box.width);
});

test('a legend at a corner that somebody gave is as large as its entries, and stays on the chart', () => {
  const box = boundsOf(painted(chart({}, undefined, { legend: { layout: { x: 0.98, y: 0.4, xEdge: true, yEdge: true } } }), 400, 300), { element: 'legend' });
  expect(box.x + box.width).toBeLessThanOrEqual(400);
  expect(box.width).toBeGreaterThan(20);
  expect(box.y).toBeCloseTo(120);
});

describe('the legend lists series', () => {
  const listed = (plot: Partial<Plot>, legend: Legend = {}, axes = AXES): string[] => {
    const texts = textsIn(painted(chart(plot, undefined, { legend, axes: axes.map((axis) => ({ ...axis, labels: 'none' as const })) })));
    return texts.filter((text) => text === 'Ann' || text === 'Bob');
  };
  const placed = (plot: Partial<Plot>, axes = AXES): boolean => {
    const layout = painted(chart(plot, undefined, { legend: {}, axes }));
    return boundsOf(layout, { element: 'legendEntry', entry: 0 }).y < boundsOf(layout, { element: 'legendEntry', entry: 1 }).y;
  };

  test('in a box of its own size, without breaking words that nearly fit', () => {
    const inBox = (width: number): string[] => textsIn(painted(chart({}, undefined, { legend: { layout: { x: 0.8, y: 0.4, width, height: 0.2, xEdge: true, yEdge: true } }, axes: AXES.map((axis) => ({ ...axis, hidden: true })) })));
    expect([inBox(0.2), inBox(0.07)]).toEqual([['Ann', 'Bob'], ['Ann', 'Bob']]);
  });
  test('in a row, those of bars that lie side by side from the last on', () => { // as in PowerPoint 2021
    const row = (plot: Partial<Plot>, axes?: Chart['axes']): string[] => listed(plot, { position: 'bottom' }, axes), reversed = AXES.map((axis) => (axis.type === 'category' ? { ...axis, reversed: true } : axis));
    expect([row({}), row({ horizontal: true }), row({ horizontal: true, grouping: 'stacked' }), row({ grouping: 'stacked', overlap: 100 }), row({ horizontal: true }, reversed)]).toEqual(
      [['Ann', 'Bob'], ['Bob', 'Ann'], ['Ann', 'Bob'], ['Ann', 'Bob'], ['Ann', 'Bob']]);
  });
  test('from above, and as they lie where they are stacked, or bars', () => {
    expect([placed({}), placed({ grouping: 'stacked', overlap: 100 }), placed({ horizontal: true }), placed({ horizontal: true, grouping: 'stacked' })]).toEqual([true, false, false, true]);
    const both = painted(chart({ grouping: 'stacked', overlap: 100 }, [series(0, 'Ann', NAMES, data(1, 2, 3)), series(1, 'Bob', NAMES, data(1, 2, 3)), { ...series(2, 'Cat', NAMES, data(1, 2, 3)), plot: '2' }], {
      plots: [{ id: '1', type: 'bar', grouping: 'stacked', overlap: 100, axes: ['c', 'v'] }, { id: '2', type: 'line', axes: ['c', 'v'] }], legend: {},
    }));
    expect([0, 1, 2].toSorted((a, b) => boundsOf(both, { element: 'legendEntry', entry: a }).y - boundsOf(both, { element: 'legendEntry', entry: b }).y)).toEqual([1, 0, 2]);
    expect([placed({ threeD: true }), placed({ threeD: true, grouping: 'stacked', overlap: 100 })]).toEqual([true, false]);
    expect(placed({ horizontal: true }, AXES.map((axis) => (axis.id === 'c' ? { ...axis, reversed: true } : axis)))).toBe(true);
  });
  test('but for those that were taken out', () => expect(listed({}, { entries: { 0: { hidden: true } } })).toEqual(['Bob']));
});

describe('names of categories', () => {
  const named = (name: string, count: number, axis: Partial<Axis> = {}): Item[] => {
    const all = data(...Array.from({ length: count }, (_, i) => `${name} ${i}`)), values = data(...Array.from({ length: count }, () => 1));
    return [...everyItem(painted(chart({}, [series(0, 'Ann', all, values)], { noAutoTitle: true, axes: AXES.map((one) => (one.id === 'c' ? { ...one, ...axis } : { ...one, labels: 'none' as const })) })).scene)];
  };
  // How much the texts are turned, and how many there are.
  const turns = (items: readonly Item[]): number[] => [...new Set(items.flatMap((item) => (item.type === 'group' && item.transform ? [Math.round((Math.atan2(item.transform[1], item.transform[0]) * 180) / Math.PI)] : [])))];
  const count = (items: readonly Item[]): number => items.filter((item) => item.type === 'text' && item.fill).length;

  test('lie flat if they fit, break into lines, and are turned after that', () => {
    expect([turns(named('A', 5)), count(named('A', 5))]).toEqual([[], 5]);
    expect([turns(named('Somewhere far', 6)), count(named('Somewhere far', 6))]).toEqual([[], 12]);
    expect(turns(named('Somewhereveryfar', 12))).toEqual([-45]);
    expect(turns(named('Somewhereveryfar', 30))).toEqual([-90]);
  });
  test('stand where they are in groups', () => {
    const names = { ...data(...Array.from({ length: 12 }, (_, i) => `Somewhereveryfar ${i}`)), levels: [['North', ...Array.from({ length: 11 }, (_, i) => (i === 5 ? 'South' : null))]] };
    expect(turns([...everyItem(painted(chart({}, [series(0, 'Ann', names, data(...Array.from({ length: 12 }, () => 1)))])).scene)])).toEqual([-90]);
  });
  test('go by what the axis says', () => {
    expect(count(named('A', 10, { labelEvery: 3 }))).toBe(4);
    expect(turns(named('A', 5, { body: { rotation: 30 } }))).toEqual([30]);
    expect(count(named('A', 5, { labels: 'none' }))).toBe(0);
  });
});

test('a plot area with a place of its own is there, with its labels around it', () => {
  const layout = painted(chart({}, undefined, { plotArea: { layout: { inner: true, xEdge: true, yEdge: true, x: 0.2, y: 0.1, width: 0.7, height: 0.6 } } })), area = boundsOf(layout, { element: 'plotArea' });
  expect([area.x, area.y, area.width, area.height].map(Math.round)).toEqual([80, 30, 280, 180]);
});

test('times in milliseconds are no days: they are names like any other', () => {
  const times = data(1_700_000_000_000, 1_700_000_060_000), axes: Chart['axes'] = [{ ...AXES[0]!, type: 'date' }, AXES[1]!];
  expect(textsIn(painted(chart({}, [series(0, 'Ann', times, data(1, 2))], { axes })))).toContain('1.7E+12');
});

test('labels at intervals that make no sense', () => {
  for (const labelEvery of [0, 0.5, -3]) {
    const axes: Chart['axes'] = [{ ...AXES[0]!, labelEvery }, AXES[1]!];
    expect(textsIn(painted(chart({}, undefined, { axes }))), String(labelEvery)).toEqual(expect.arrayContaining(['North', 'South', 'East']));
  }
});

test('numbers of any size have a place', () => {
  for (const type of ['bar', 'line', 'scatter', 'bubble', 'radar', 'histogram', 'boxWhisker', 'waterfall', 'treemap', 'pie'] as const) {
    const { scene } = painted(chart({ type }, [series(0, 'Ann', NAMES, data(1.7e308, -1.7e308, 5e-324), { trendlines: [{ type: 'linear' }] })]));
    expect(JSON.stringify(scene), type).not.toMatch(/\[[^\]]*null/); // what JSON makes of NaN and Infinity in paths
  }
});

test('there may be a great many points', () => {
  const many = { values: Array.from({ length: 150_000 }, (_, i) => i % 1000) }, trendlines = [{ type: 'linear' as const }];
  for (const type of ['bar', 'line', 'boxWhisker', 'histogram'] as const) expect(painted(chart({ type }, [series(0, 'Ann', undefined, many, { trendlines })])).scene.length, type).toBeGreaterThan(3);
}, 60_000);

test('the newer kinds look as the style that came with them says', () => {
  const style = (look: StyleSheet['looks'][string]): StyleSheet => ({ looks: { dataPoint: look }, colors: [{ rgb: '112233' }], variations: [] });
  const fillOf = (styleSheet: StyleSheet): unknown => {
    const layout = painted(chart({ type: 'funnel' }, [series(0, 'Ann', NAMES, data(3, 2, 1))], { styleSheet }));
    return [...everyItem(layout.scene)].find((item): item is PathItem => item.type === 'path' && item.source !== undefined && JSON.stringify(item.source).includes('"point":0'))?.fill;
  };
  const own = fillOf(style({ fill: { type: 'solid', color: { theme: 'phClr' } } }));
  expect(own).toMatchObject({ color: [0x11, 0x22, 0x33, 1] });
  expect(fillOf(style({ style: { fill: { index: 1, color: { theme: 'phClr' } } } }))).toEqual(own);
});

test('points above the end of the axis are cut off, and have no label if so asked', () => {
  const over = (labelsOverMax: boolean): string[] => textsIn(painted(chart({}, [series(0, 'Ann', NAMES, data(1, 2, 55), { labels: { showValue: true } })], {
    noAutoTitle: true, labelsOverMax, axes: AXES.map((axis) => ({ ...axis, labels: 'none' as const, ...(axis.id === 'v' && { max: 3 }) })),
  })));
  expect([over(true), over(false)]).toEqual([['1', '2', '55'], ['1', '2']]);
});

test('a single bubble stands on axes from zero', () => {
  const layout = painted(chart({ type: 'bubble' }, [series(0, 'Ann', data(3000), data(3000), { sizes: data(1) })], { axes: AXES.map((axis) => ({ ...axis, type: 'value' as const })) }));
  expect(textsIn(layout)).toEqual(expect.arrayContaining(['0', '3500']));
});

test('names of series that would lie on each other are left out', () => {
  const many = Array.from({ length: 12 }, (_, i) => series(i, `Row number ${i}`, NAMES, data(1, 2, 3))), axes: Chart['axes'] = [...AXES, { id: 's', type: 'series', crosses: 'c' }];
  const shown = (all: readonly Series[], width: number, height: number): number => textsIn(painted(chart({ threeD: true, grouping: 'standard', axes: ['c', 'v', 's'] }, all, { axes }), width, height)).filter((text) => text.startsWith('Row number')).length;
  expect(shown(many.slice(0, 2), 400, 300)).toBe(2);
  expect(shown(many, 200, 150)).toBeLessThan(12);
});

test('a zero slice of a pie draws the needle and label over a ring on the same scale', () => {
  const gauge = (value: number | null, blanks: 'gap' | 'zero') => painted({
    plots: [{ id: 'd', type: 'doughnut', firstAngle: 270, holeSize: 52 }, { id: 'p', type: 'pie', firstAngle: 270 }],
    series: [
      series(0, '', data('left', 'Dial', 'right', 'lower'), data(46, value, 54, 100), {
        plot: 'p', points: { 1: { fill: { type: 'none' }, line: { fill: { type: 'solid', color: { rgb: 'FF00FF' } }, width: 3 } } },
        labels: { points: { 1: { showCategory: true, position: 'outsideEnd' } } },
      }),
      series(1, '', undefined, data(25, 50, 25, 100), { plot: 'd', line: { fill: { type: 'none' } } }),
    ],
    axes: [], noAutoTitle: true, plotArea: { fill: { type: 'solid', color: { rgb: '00FFFF' } } }, blanks,
  }, 210, 165);
  const needle = (layout: ChartLayout) => [...everyItem(layout.scene)].find((item): item is PathItem => item.type === 'path' && item.stroke?.width === 3);
  // Excel 2021 PDF, chart 210 by 165 pt. The outside label reserves room in both plots.
  for (const layout of [gauge(0, 'gap'), gauge(null, 'zero')]) {
    const line = needle(layout)!;
    expect(line.path).toEqual([['M', expect.closeTo(97.33, 1), expect.closeTo(21.8, 1)], ['L', 105, 82.5]]);
    expect(line.fill).toBeUndefined();
    expect(textsIn(layout)).toContain('Dial');
    expect(boundsOf(layout, { element: 'plotArea' }).width).toBeCloseTo(122.375);
    expect(bar(layout, 1, 3).width).toBeCloseTo(122.375);
  }
  const missing = gauge(null, 'gap');
  expect(needle(missing)).toBeUndefined();
  expect(textsIn(missing)).not.toContain('Dial');
});

test('a pie paints the gradient of the plot area in the square behind its slices', () => {
  const stops = [{ at: 0, color: { rgb: 'FFFFFF' } }, { at: 1, color: { rgb: 'FFFF00' } }];
  const layout = painted(chart({ type: 'pie' }, [series(0, '', NAMES, data(1, 2, 3))], {
    axes: [], noAutoTitle: true, plotArea: { fill: { type: 'gradient', angle: 0, stops } },
  }), 210, 165);
  expect(boundsOf(layout, { element: 'plotArea' })).toEqual({ x: 33.5, y: 11, width: 143, height: 143 });
  const gradients = [...everyItem(layout.scene)].flatMap((item) => item.type === 'path' && item.fill?.type === 'linear' ? [[item.fill.from[0], item.fill.to[0]]] : []);
  expect(gradients).toEqual([[33.5, 176.5]]);
});

test('labels outside of a pie stay clear of the title, also beside a second pie', () => {
  for (const type of ['pie', 'ofPie'] as const) {
    const labels: DataLabels = { showValue: true, showCategory: true, separator: '\n', position: 'outsideEnd' };
    const layout = painted(chart({ type }, [series(0, 'Ann', NAMES, data(1, 1, 1), { labels })], { axes: [], title: { source: data('Sales') } })), title = boundsOf(layout, { element: 'title' });
    for (const point of [0, 1, 2]) expect(boundsOf(layout, { element: 'label', series: 0, point }).y, `${type} ${point}`).toBeGreaterThan(title.y + title.height - 1);
  }
});

describe('labels', () => {
  const labelled = (labels: Series['labels'], plot: Partial<Plot> = {}): ChartLayout => painted(chart(plot, [series(0, 'Ann', NAMES, data(10, 20, 30), labels && { labels })], { noAutoTitle: true }));
  test('stand on their columns, or in them', () => {
    const above = labelled({ showValue: true }), inside = labelled({ showValue: true, position: 'insideEnd' }), label = { element: 'label', series: 0, point: 1 } as const;
    expect(boundsOf(above, label).y + boundsOf(above, label).height).toBeLessThanOrEqual(bar(above, 0, 1).y + 4);
    expect(boundsOf(inside, label).y).toBeGreaterThanOrEqual(bar(inside, 0, 1).y - 4);
  });
  test('a point of its own keeps what the others say, unless it says it itself', () => {
    const points = { 0: { position: 'insideBase' as const }, 1: { showCategory: true } };
    const texts = textsIn(painted(chart({}, [series(0, 'Ann', NAMES, data(11, 22, 33), { labels: { showValue: true, points } })], { axes: AXES.map((axis) => ({ ...axis, hidden: true })), noAutoTitle: true })));
    expect(texts).toEqual(['11', 'South', '33']);
  });
  test('have lines to their slices, where they were moved away from them', () => {
    const lines = (labels: DataLabels): number => {
      const layout = painted(chart({ type: 'pie' }, [series(0, 'Ann', NAMES, data(1, 1, 1), { labels: { showValue: true, leaderLines: {}, ...labels } })], { axes: [] }));
      return [...everyItem(layout.scene)].filter((item) => item.type === 'path' && !item.fill && item.stroke).length;
    };
    expect([lines({ position: 'center' }), lines({ position: 'center', points: { 0: { layout: { x: 0.3, y: 0.2 } } } })]).toEqual([0, 1]);
  });
  test('that were moved take no room from a pie whose others are inside, and were outside before', () => {
    const pie = (labels: DataLabels): ChartLayout => painted(chart({ type: 'pie' }, [series(0, 'Ann', NAMES, data(1, 1, 1), { labels: { showValue: true, ...labels } })], { axes: [] }));
    const sizeOf = (labels: DataLabels): number => boundsOf(pie(labels), { element: 'series', series: 0, point: 0 }).width, moved = { position: 'bestFit' as const, layout: { x: 0, y: 0 } };
    const inside = sizeOf({ position: 'center' });
    expect(sizeOf({ position: 'center', points: { 0: moved } })).toBeCloseTo(inside);
    expect(sizeOf({ position: 'center', points: { 0: { position: 'bestFit' } } })).toBeLessThan(inside);
    expect(sizeOf({ position: 'outsideEnd', points: { 0: moved, 1: moved, 2: moved } })).toBeLessThan(inside);

    const placeOf = (labels: DataLabels): number => boundsOf(pie(labels), { element: 'label', series: 0, point: 0 }).x;
    expect(placeOf({ position: 'center', points: { 0: moved } })).toBeGreaterThan(placeOf({ position: 'bestFit' }) + 20);
  });
  test('say what is asked for', () => {
    expect(textsIn(labelled({ showValue: true, showCategory: true, separator: ' / ' }))).toContain('South / 20');
    expect(textsIn(labelled({ showPercent: true, showCategory: true, separator: ': ' }, { type: 'pie', axes: [] }))).toContain('East: 50%');
    // Where nothing is said of what is between them, a name and a share are below each other, and other things in a line
    expect(textsIn(labelled({ showPercent: true, showCategory: true }, { type: 'pie', axes: [] }))).toEqual(expect.arrayContaining(['East', '50%']));
    expect(textsIn(labelled({ showValue: true, showCategory: true }, { type: 'pie', axes: [] }))).toContain('East, 30');
    expect(textsIn(labelled({ showValue: true, points: { 1: { hidden: true } }, format: '0.0' })).filter((text) => /^\d+\.\d$/.test(text))).toEqual(['10.0', '30.0']);
  });
});

describe('every type of plot', () => {
  const SIZES = data(1, 2, 3), solid = { threeD: true } as const, deep: Chart['axes'] = [...AXES, { id: 's', type: 'series', crosses: 'c' }];
  test.each<[string, Partial<Plot>, Partial<Chart>?]>([
    ['line', { type: 'line' }], ['area', { type: 'area' }], ['pie', { type: 'pie' }], ['doughnut', { type: 'doughnut' }], ['pie of pie', { type: 'ofPie', second: 'pie' }], ['bar of pie', { type: 'ofPie', second: 'bar' }],
    ['scatter', { type: 'scatter' }], ['bubble', { type: 'bubble' }], ['radar', { type: 'radar' }], ['filled radar', { type: 'radar', radarStyle: 'filled' }],
    ['3-D columns', solid], ['3-D bars', { ...solid, horizontal: true }], ['cones', { ...solid, shape: 'cone' }], ['cylinders', { ...solid, shape: 'cylinder' }],
    ['columns in depth', { ...solid, grouping: 'standard', axes: ['c', 'v', 's'] }, { axes: deep }], ['3-D lines', { ...solid, type: 'line', axes: ['c', 'v', 's'] }, { axes: deep }],
    ['3-D areas', { ...solid, type: 'area' }], ['3-D pie', { ...solid, type: 'pie' }], ['surface', { ...solid, type: 'surface', axes: ['c', 'v', 's'] }, { axes: deep }],
    ['wireframe', { ...solid, type: 'surface', wireframe: true, axes: ['c', 'v', 's'] }, { axes: deep }], ['contour', { type: 'surface', axes: ['c', 'v', 's'] }, { axes: deep }],
    ['waterfall', { type: 'waterfall' }], ['treemap', { type: 'treemap' }], ['sunburst', { type: 'sunburst' }], ['histogram', { type: 'histogram' }], ['box and whisker', { type: 'boxWhisker' }], ['funnel', { type: 'funnel' }], ['map', { type: 'map' }],
  ])('%s draws its series, inside of the chart', (_, plot, more) => {
    const all = [series(0, 'Ann', plot.type === 'scatter' || plot.type === 'bubble' ? data(1, 2, 3) : NAMES, data(10, 20, 30), { sizes: SIZES }), series(1, 'Bob', NAMES, data(5, 15, 25), { sizes: SIZES })];
    const layout = painted(chart(plot, all, more)), items = [...everyItem(layout.scene)];
    const drawn = boundsOf(layout, { element: 'series', series: 0 });
    expect(drawn.width).toBeGreaterThan(20);
    expect(drawn.height).toBeGreaterThan(20);
    for (const item of items.filter(({ type }) => type !== 'group')) {
      const { x, y, width, height } = itemBounds(item);
      expect(x > -30 && y > -30 && x + width < 430 && y + height < 330, JSON.stringify(item).slice(0, 200)).toBe(true);
    }
  });

  test('the wall of the slice at the front of a pie in space hides the cut of its neighbor', () => { // 3D Pie-O12-PPT-Charts.pptx
    const order = (...values: number[]): unknown[] => [...everyItem(painted(chart({ ...solid, type: 'pie' }, [series(0, 'Ann', NAMES, data(...values))], { axes: [] })).scene)]
      .flatMap(({ source }) => (typeof source === 'object' && source && 'point' in source ? [source.point] : [])).slice(0, values.length);
    expect(order(59, 23, 18)).toEqual([2, 1, 0]);
    expect(order(18, 23, 59)).toEqual([0, 1, 2]);
  });

  test.each([ // in PowerPoint 2021: where the first pie and the second plot start and end, across
    ['pie', 100, 75, [31, 244, 350, 509]], ['pie', 200, 75, [31, 205, 378, 509]], ['pie', 100, 25, [31, 304, 441, 509]], ['pie', 100, 200, [31, 168, 236, 509]],
    ['bar', 100, 75, [44, 322, 392, 496]], ['bar', 500, 75, [31, 213, 441, 509]], ['bar', 100, 50, [61, 340, 409, 479]], ['bar', 100, 110, [114, 253, 287, 426]],
  ] as const)('a pie and the %s of its smaller slices, %i % apart, of %i %', (second, gapWidth, secondSize, expected) => {
    const layout = painted(chart({ type: 'ofPie', axes: [], second, gapWidth, secondSize, splitBy: 'position', splitAt: 2 }, [series(0, 'Ann', NAMES, data(2, 1, 1))], { axes: [], noAutoTitle: true }), 500, 300);
    const [first, ...others] = [boundsOf(layout, { element: 'series', series: 0, point: 0 }), boundsOf(layout, { element: 'series', series: 0, point: 1 }), boundsOf(layout, { element: 'series', series: 0, point: 2 })];
    const found = [first!.x + 20, Math.max(...others.map(({ x, width }) => x + width)) + 20, Math.min(...others.map(({ x }) => x)) + 20];
    [expected[0], expected[3], expected[2]].forEach((place, i) => expect(Math.abs(found[i]! - place), `${found} is not ${expected}`).toBeLessThan(1.5));
  });

  test('the names of the series in a contour are where the categories end', () => {
    const contour = painted(chart({ type: 'surface', axes: ['c', 'v', 's'] }, undefined, { axes: deep })), names = boundsOf(contour, { element: 'axis', axis: 's' }), categories = boundsOf(contour, { element: 'axis', axis: 'c' });
    expect(names.x + names.width / 2).toBeGreaterThan(categories.x + categories.width * 0.8);
  });

  test('a contour is as deep as it has series for its categories, with few bands however large it is, cut along the higher diagonal', () => { // as PowerPoint 2021 draws it
    const red = { fill: { type: 'solid', color: { rgb: 'FF0000' } } } as const, plot: Partial<Plot> = { type: 'surface', axes: ['c', 'v', 's'], bands: { 4: red } };
    const axes = deep.map((axis) => (axis.type === 'value' ? { ...axis, betweenCategories: false } : axis));
    const net = (width: number, height: number, ...rows: readonly number[][]): ChartLayout => painted(chart(plot, rows.map((row, i) => series(i, `S${i}`, NAMES, data(...row))), { axes, legend: {} }), width, height);
    const small = net(400, 300, [1, 5, 1], [5, 1, 5]), all = boundsOf(small, { element: 'series', series: 0 });
    expect(all.height / all.width).toBeCloseTo(2 / 3, 1);
    const bands = (layout: ChartLayout): string[] => textsIn(layout).filter((text) => /^\d+(\.\d)?-\d+(\.\d)?$/.test(text)).toSorted();
    expect([bands(small), bands(net(1200, 900, [1, 5, 1], [5, 1, 5]))]).toEqual([['0-1', '1-2', '2-3', '3-4', '4-5'], ['0-1', '1-2', '2-3', '3-4', '4-5']]);
    const highest = [...everyItem(small.scene)].filter((item) => item.type === 'path' && item.fill?.type === 'solid' && item.fill.color[0] > 2 * item.fill.color[1]).map(itemBounds);
    const isSeen = (x: number, y: number): boolean => highest.some((box) => box.x <= x + 0.5 && box.x + box.width >= x - 0.5 && box.y <= y + 0.5 && box.y + box.height >= y - 0.5);
    expect([0.25, 0.75].map((part) => isSeen(all.x + all.width * part, all.y + all.height / 2))).toEqual([true, true]); // the middle of each cell
  });

  test('the faces of a surface are lit from over the right shoulder', () => { // as gray ones are in PowerPoint 2021
    const gray = { fill: { type: 'solid', color: { rgb: '808080' } } } as const, axes = deep.map((axis) => (axis.type === 'value' ? { ...axis, betweenCategories: false, min: 0, max: 10, majorUnit: 10 } : axis));
    const faces = (threeD: boolean, view: Chart['view'], ...rows: readonly number[][]): number[] => [...everyItem(painted(chart({ type: 'surface', threeD, axes: ['c', 'v', 's'], bands: { 0: gray } }, rows.map((row, i) => series(i, `S${i}`, NAMES, data(...row))), { axes, view })).scene)]
      .flatMap((item) => (item.type === 'path' && item.fill?.type === 'solid' && item.fill.color[0] === item.fill.color[2] && item.fill.color[0] < 250 ? [item.fill.color[0]] : []));
    const flat = 128 * (0.392 + 0.747 / Math.sqrt(3)) + 57 / 3 ** 4;
    expect(faces(false, undefined, [5, 5, 5], [5, 5, 5])).toEqual(Array(4).fill(Math.round(flat)));
    for (const [threeD, view] of [[false, undefined], [true, { rotationX: 60, rotationY: 0, perspective: 30 }]] as const) {
      const [rising] = faces(threeD, view, [1, 5, 9], [1, 5, 9]), [falling] = faces(threeD, view, [9, 5, 1], [9, 5, 1]);
      expect(falling! - rising!, String(threeD)).toBeGreaterThan(50); // what goes down to the right looks into the light
    }
  });

  test('the nearer half of each cell of a surface covers the other one', () => {
    const axes = deep.map((axis) => (axis.type === 'value' ? { ...axis, betweenCategories: false, min: 0, max: 10, majorUnit: 10 } : axis)), plot: Partial<Plot> = { type: 'surface', threeD: true, axes: ['c', 'v', 's'], bands: { 0: { fill: { type: 'solid', color: { rgb: 'FF0000' } } } } };
    for (const [near, far] of [[[1, 5], [5, 1]], [[5, 1], [1, 5]]] as const) {
      const cell = painted(chart(plot, [series(0, 'near', NAMES, data(...near)), series(1, 'far', NAMES, data(...far))], { axes, view: { rotationX: 70, rotationY: 0, perspective: 30 } }));
      const halves = [...everyItem(cell.scene)].filter((item) => item.type === 'path' && item.fill?.type === 'solid' && item.fill.color[0] > 2 * item.fill.color[1]).map((item) => itemBounds(item)).slice(-2);
      expect(halves[1]!.y + halves[1]!.height, String(near)).toBeGreaterThan(halves[0]!.y + halves[0]!.height + 5);
    }
  });

  test('and none fails without data, or without room', () => {
    for (const type of ['bar', 'line', 'area', 'pie', 'doughnut', 'ofPie', 'scatter', 'bubble', 'radar', 'stock', 'surface', 'waterfall', 'treemap', 'sunburst', 'histogram', 'paretoLine', 'boxWhisker', 'funnel', 'map'] as const) {
      for (const threeD of [false, true]) {
        for (const all of [[], [series(0, 'Ann', undefined, data())], [series(0, 'Ann', NAMES, data(null, null, null))], [series(0, 'Ann', NAMES, data(0, 0, 0))], [series(0, 'Ann', NAMES, data(-1, 5, 1e300))]]) {
          for (const [width, height] of [[300, 200], [8, 5], [0, 0]] as const) expect(() => painted(chart({ type, ...(threeD && { threeD }) }, all, { legend: {} }), width, height), `${type} ${threeD} ${width}`).not.toThrow();
        }
      }
    }
  });
});

describe('what is at a point', () => {
  const layout = painted(chart({}, undefined, { legend: {}, title: { font: { size: 14 } } }));
  const middle = ({ x, y, width, height }: Rect): [number, number] => [x + width / 2, y + height / 2];
  test('a column, the title, an axis, an entry of the legend, or only the chart', () => {
    for (const element of [{ element: 'series', series: 1, point: 2 }, { element: 'title' }, { element: 'axis', axis: 'c' }, { element: 'legendEntry', entry: 1 }] satisfies ChartElement[]) {
      expect(hitTest(layout, ...middle(boundsOf(layout, element)))).toEqual(element);
    }
    expect(hitTest(layout, 2, 2)).toEqual({ element: 'chart' });
    expect(hitTest(layout, -20, -20)).toBeUndefined();
  });
  test('a series is found as a whole, too', () => {
    const { x, width } = boundsOf(layout, { element: 'series', series: 0 });
    expect(x).toBeCloseTo(bar(layout, 0, 0).x);
    expect(x + width).toBeCloseTo(bar(layout, 0, 2).x + bar(layout, 0, 2).width);
  });
});

test('shapes on a chart are where their corners say', () => {
  const layout = painted(chart({}, undefined, { shapes: [{ from: [0.25, 0.5], to: [0.75, 1], drawing: { type: 'shape', id: '1', geometry: { type: 'preset', name: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } } } as never }] }));
  const { x, y, width, height } = boundsOf(layout, { element: 'shape', shape: 0 });
  expect([x, y, width, height].map(Math.round)).toEqual([100, 150, 200, 150]);
});

test('the text of shapes on a chart is drawn, also where nobody says how that of shapes is', () => {
  const drawing = { type: 'shape', id: '1', geometry: { type: 'preset', name: 'rect' }, text: richText('Note') } as never;
  expect(textsIn(painted(chart({}, undefined, { shapes: [{ from: [0.25, 0.5], to: [0.75, 1], drawing }] })))).toContain('Note');
});

test('everything that can be selected can be listed, and all of it is somewhere', () => {
  const layout = painted(chart({}, undefined, { title: { text: { blocks: [] } }, legend: { position: 'right' } })), all = elementsIn(layout);
  expect(all.filter((element) => element.element === 'series').slice(0, 3)).toEqual([{ element: 'series', series: 0 }, { element: 'series', series: 0, point: 0 }, { element: 'series', series: 0, point: 1 }]);
  expect(all).toEqual(expect.arrayContaining([{ element: 'chart' }, { element: 'legend' }, { element: 'legendEntry', entry: 1 }, { element: 'axis', axis: 'v' }, { element: 'majorGridlines', axis: 'v' }]));
  expect(all.every((element) => boundsOfElement(layout, element))).toBe(true);
});

test('the table of values is below the labels of lying bars, whose names stay beside them', () => {
  const layout = painted(chart({ horizontal: true }, undefined, { dataTable: { keys: true, outline: true } })), at = (text: string): number[] => [...everyItem(layout.scene)].flatMap((item) => (item.type === 'text' && item.text === text ? [item.y] : []));
  expect(at('North')).toHaveLength(2);
  expect(Math.max(...at('North'))).toBeGreaterThan(at('30')[0]!);
});

test('a series of hidden columns, of which a file says only where they are, is not there', () => { // 0076-pptx.pptx
  const hidden: Series = series(0, 'Hidden', undefined, { formula: 'Sheet1!$B$2:$B$4', values: [] }), other = series(1, 'Shown', data('a', 'b'), { formula: 'Sheet1!$C$2:$C$4', values: [1, 2] });
  const names = (all: Series[], more: Partial<Chart> = {}): string[] => textsIn(painted(chart({}, all, { legend: {}, noAutoTitle: true, ...more }))).filter((text) => text === 'Hidden' || text === 'Shown');
  expect([names([hidden, other]), names([hidden, other], { visibleOnly: false }), names([hidden])]).toEqual([['Shown'], ['Hidden', 'Shown'], ['Hidden']]);
});
