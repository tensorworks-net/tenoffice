// What Excel itself makes of the charts of old files, as measured with workbooks that it converted.
import { expect, test } from 'vitest';
import type { Writer } from '../biff/bytes.ts';
import { C } from './records.ts';
import { axes, axis, chartOf, columns, fontX, plotOf, property, record, series, shape, text, type Record } from './testing.ts';

const place = (...rect: number[]) => (out: Writer): Writer => rect.reduce((all, one) => all.u32(one), out);
const layout = { x: 0.1, y: 0.2, xEdge: true, yEdge: true }, size = { width: 0.5, height: 0.25 };
const RECT = place(400, 800, 2000, 1000);
const line = (rgb: number, style: number, flags: number, index = 8): Record =>
  record(C.LineFormat, (out) => out.u32(rgb).u16(style).u16(0).u16(flags).u16(index));
const lineOf = (what: number, ...rest: Record[]): Record[] => [record(C.AxisLine, (out) => out.u16(what)), ...rest];
const tick = (labels: number, flags = 0x20): Record =>
  record(C.Tick, (out) => out.u8(2).u8(0).u8(labels).zeros(21).u16(flags).u16(0x4d).u16(0));
const lines = (...inside: Record[]): Record => plotOf(C.Line, (out) => out.u16(0), ...inside);
const pie = (flags = 0, ...inside: Record[]): Record => plotOf(C.Pie, (out) => out.u16(0).u16(0).u16(flags), ...inside);
const third = (flags: number, height = 60, turned = 15, distance = 30): Record => record(C.Chart3d,
  (out) => out.u16(20).u16(turned).u16(distance).u16(height).u16(100).u16(150).u16(flags));
const numbered = (count: number): Record[] => Array.from({ length: count }, (_, i) => series(i, ''));
const box = (rgb: string) => ({ fill: { type: 'solid', color: { rgb } }, line: { fill: { type: 'solid', color: { rgb: '000000' } }, width: 0.25 } });

test('parts stay where an old file says they were, and newer files say where they put one', () => {
  const title = record(C.Text, (out) => RECT(out.u8(2).u8(2).u16(1).u32(0)).u16(0).u16(8).u16(0).u16(0),
    record(C.Pos, (out) => out.u16(2).u16(2).zeros(16)), record(C.ObjectLink, (out) => out.u16(1).u16(0).u16(0)));
  const legend = (...inside: Record[]): Record => record(C.Legend, (out) => RECT(out).u8(3).u8(1).u16(0), ...inside);
  const group = (...inside: Record[]): Record => record(C.AxisParent, (out) => RECT(out.u16(0)), axis(0), axis(1), ...inside);
  const old = chartOf([title, group(columns(legend()))]);
  expect(old.plotArea?.layout).toEqual({ ...layout, ...size, inner: true });
  expect(old.legend).toMatchObject({ position: 'right', layout: { ...layout, ...size } });
  expect(old.title?.layout).toEqual(layout);
  expect(chartOf([group(columns(third(0x14)))]).plotArea?.layout).toEqual({ ...layout, ...size }); // with all there is around it

  const sized = (mode: number, flags: number) => chartOf([axes(columns(record(C.Legend, (out) => RECT(out).u8(7).u8(1).u16(flags),
    record(C.Pos, (out) => out.u16(5).u16(mode).zeros(16)))))]).legend!.layout; // not if it is as large as its entries, unless they are in a row
  expect([sized(2, 0x12), sized(1, 0x12), sized(2, 0x02)]).toEqual([layout, { ...layout, ...size }, { ...layout, ...size }]);

  const newer = chartOf([title, group(columns(legend()))], [], { isNewer: true });
  expect([newer.plotArea?.layout, newer.legend?.layout, newer.title?.layout]).toEqual([undefined, undefined, undefined]);
  const nowhere = record(C.CrtLayout12, (out) => out.zeros(16).u16(4 << 1).zeros(42));
  expect(chartOf([axes(columns(legend(nowhere)))], [], { isNewer: true }).legend).toMatchObject({ position: 'left' });
  const there = record(C.CrtLayout12A, (out) => out.zeros(16).u16(1).zeros(8).u16(2).u16(2).u16(1).u16(1).f64(0.1).f64(0.2).f64(0.5).f64(0.25).u16(0));
  expect(chartOf([group(columns()), there], [], { isNewer: true }).plotArea?.layout).toEqual({ ...layout, ...size, inner: true });
});

test('an axis whose line is not there is not shown at all, and the names around a radar are by themselves', () => {
  const [gone, thin, none] = [line(0, 5, 0), line(0, 0, 4), line(0, 5, 4)].map((one) => axis(0, ...lineOf(0, one), tick(3)));
  const first = (one: Record) => chartOf([axes(one, axis(1), columns())]).axes[0]!;
  expect(first(gone!)).toMatchObject({ hidden: true, line: { fill: { type: 'none' } } });
  expect([first(thin!).hidden, first(none!).hidden]).toEqual([undefined, undefined]);
  expect(first(none!).line).toMatchObject({ fill: { type: 'none' } });
  const radar = (names: number) => chartOf([axes(axis(0, tick(3)), axis(1), plotOf(C.Radar, (out) => out.u16(names).u16(0)))]).axes[0]!.labels;
  expect([radar(1), radar(0)]).toEqual(['nextTo', 'none']);
});

test('an axis without ticks has those of its time', () => {
  const ticks = (biff: 5 | 8) => chartOf([axes(axis(0), axis(1), columns())], [], { biff }).axes[1]!.majorTicks;
  expect([ticks(8), ticks(5)]).toEqual(['cross', 'outside']);
  const between = (one: Record) => chartOf([axes(one, axis(1), columns())]).axes[1]!.betweenCategories;
  const across = axis(0, record(C.ValueRange, (out) => out.zeros(40).u16(0x1f)));
  expect([between(axis(0)), between(axis(0, record(C.CatSerRange, (out) => out.u16(1).u16(1).u16(1).u16(0)))), between(across)])
    .toEqual([true, false, false]);
});

test('dates placed by month or year are counted in these', () => {
  const dates = (base: number) => chartOf([axes(axis(0, record(C.CatSerRange, (out) => out.u16(1).u16(1).u16(1).u16(1)),
    record(C.AxcExt, (out) => out.u16(110).u16(1322).u16(1).u16(1).u16(1).u16(0).u16(base).u16(1323).u16(0x10))), axis(1), columns())]).axes;
  expect(dates(1)[0]).toMatchObject({ type: 'date', max: 40238, baseTimeUnit: 'months' }); // the first of March of 2010
  expect(dates(1)[1]).toMatchObject({ crossesAt: 40269 });
  expect(dates(2)[0]!.min).toBe(40179);
  expect(dates(0)[0]!.min).toBe(110);
});

test('the label of units is wrapped for programs that do not know it', () => {
  const wrapped = (type: number, write: (out: Writer) => unknown = () => undefined, length = 0): Record =>
    record(C.FrtWrapper, (out) => write(out.u16(C.FrtWrapper).u16(0).u16(type).u16(length)));
  const units = record(C.YMult, (out) => out.zeros(4).u16(2).f64(0).u16(2));
  const { axes: [, up] } = chartOf([axes(axis(0), axis(1, units, wrapped(C.Text, (out) => out.u8(2).u8(2).u16(1).zeros(20).u16(4).u16(0x4d).u16(0).u16(0), 32),
    wrapped(C.Begin), wrapped(C.FontX, (out) => out.u16(7), 2), wrapped(C.ObjectLink, (out) => out.u16(12).u16(0).u16(0), 6), wrapped(C.End)), columns())]);
  expect(up!.displayUnits).toMatchObject({ unit: 'thousands', label: { font: { size: 7 } } });
});

test('error bars across have their amounts among the categories', () => {
  const bars = (direction: number): Record => series(0, '', record(C.SerParent, (out) => out.u16(1)),
    record(C.SerAuxErrBar, (out) => out.u8(direction).u8(4).u8(direction - 1).u8(1).f64(0).u16(2)));
  const { series: [one] } = chartOf([series(0, 'a'), bars(1), bars(2), axes(columns())], [[5], [6], [7]], { categories: [[1], [0.1], [0.3]] });
  expect(one!.errorBars).toMatchObject([{ direction: 'x', type: 'both', plus: { values: [0.1] }, minus: { values: [0.3] } }]);
  expect(one!.errorBars![0]!.noEndCap).toBeUndefined(); // as the second of them
});

test('automatic looks go through the palette, and then through patterns and dashes', () => {
  const [areas, drawn] = [columns(), lines()].map((plot) => chartOf([...numbered(57), axes(plot)], Array(57).fill([1])).series);
  const solid = (rgb: string) => ({ type: 'solid', color: { rgb } });
  expect([areas![39]!.fill, areas![40]!.fill]).toEqual([solid('333333'), solid('000000')]);
  expect(areas![56]!.fill).toMatchObject({ type: 'pattern', preset: 'pct50', foreground: { rgb: '9999FF' }, background: { rgb: 'FFFFFF' } });
  expect([drawn![30]!.line, drawn![31]!.line]).toEqual([solid('333399'), solid('000000')].map((fill) => ({ fill, width: 1 })));
  expect(drawn![55]!.line).toEqual({ fill: solid('000080'), width: 1, dash: 'lgDash' });
  const ribbons = chartOf([series(0, 'a'), axes(axis(0), axis(1), axis(2), lines(third(0x15)))], [[1]]).series[0]!;
  expect(ribbons).toMatchObject({ fill: solid('9999FF') });
});

test('a point that is automatic is so whatever its series is like', () => {
  const red = line(0xff, 0, 0, 10), point = record(C.DataFormat, (out) => out.u16(1).u16(0).u16(0).u16(0), line(0, 0, 1, 77));
  const { type, write, inside } = series(0, 'a');
  const own = record(type, write, ...inside.map((one) => (one.type === C.DataFormat ? { ...one, inside: [red] } : one)), point);
  const [one] = chartOf([own, axes(lines())], [[1, 2]]).series;
  expect(one!.line!.fill).toEqual({ type: 'solid', color: { rgb: 'FF0000' } });
  expect(one!.points![1]!.line!.fill).toEqual({ type: 'solid', color: { rgb: '000080' } });
});

test('a pie of a pie has a slice for the others, and points chosen by hand', () => {
  const varied = { ...plotOf(C.BopPop, (out) => out.u8(1).u8(0).u16(3).u16(0).u16(0).u16(75).u16(100).f64(0).u16(0),
    record(C.BopPopCustom, (out) => out.u16(11).u8(2).u8(0xaa))), write: (out: Writer) => out.zeros(16).u16(1).u16(0) };
  const { plots: [plot], series: [one] } = chartOf([series(0, 'a'), axes(varied)], [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]);
  expect(plot).toMatchObject({ type: 'ofPie', splitBy: 'custom', splitPoints: [1, 3, 5, 7, 9] });
  expect(Object.keys(one!.points!)).toHaveLength(11);
});

test('walls have an automatic look, and that of the floor is gray', () => {
  const wall = lineOf(3, line(0, 0, 1), record(C.AreaFormat, (out) => out.u32(0).u32(0).u16(1).u16(1).u16(8).u16(8)));
  const read = chartOf([axes(axis(0, ...wall), axis(1, ...wall), columns(third(0x15)))]);
  expect(read).toMatchObject({ backWall: box('FFFFFF'), sideWall: box('FFFFFF'), floor: box('C0C0C0') });
});

test('Excel 5 keeps the perspective height even when it says automatic', () => {
  // Varied just the height in Chart3d and converted each chart to XLSX in Excel 2021.
  const view = (flags: number, height: number) => chartOf([axes(axis(0), axis(1), columns(third(flags, height)))], [], { biff: 5 }).view;
  for (const height of [12, 38, 60, 100]) {
    expect(view(0x17, height)).toMatchObject({ perspective: 30, height });
    expect(view(0x15, height)).toMatchObject({ perspective: 30, height });
    expect(view(0x14, height)).toEqual({ rotationX: 15, rotationY: 20, rightAngles: true });
  }
});

test('Excel 97 charts in perspective are as high as wide by themselves, and newer ones say what is automatic', () => {
  const view = (flags: number, ...more: Record[]) => chartOf([axes(axis(0), axis(1), columns(third(flags), ...more))], [], { isNewer: more.length > 0 }).view;
  expect(view(0x15)).toEqual({ rotationX: 15, rotationY: 20, perspective: 30, height: 100 });
  expect(view(0x11)).toEqual({ rotationX: 15, rotationY: 20, perspective: 30, height: 60 });
  expect(view(0x14)).toEqual({ rotationX: 15, rotationY: 20, rightAngles: true });
  const automatic = property(0x37, 3, 0x65, (out) => out.u32(0).f64(60)), other = property(0x37, 2, 0x50, (out) => out.u16(1));
  expect(view(0x10, automatic)).toEqual({ rotationX: 15, rotationY: 20, rightAngles: true });
  expect(view(0x14, other)).toEqual({ rotationX: 15, rotationY: 20, perspective: 30, height: 60 });
  expect(chartOf([axes(pie(0, third(0, 100)))]).view).toEqual({ rotationX: 15, rotationY: 20, perspective: 30 });
});

test('a surface seen from above is flat', () => {
  const surface = (turned: number, distance: number) =>
    chartOf([axes(plotOf(C.Surf, (out) => out.u16(1), third(0x15, 60, turned, distance)))]).plots[0]!.threeD;
  expect([surface(90, 0), surface(15, 30)]).toEqual([undefined, true]);
});

test('trend lines have labels, and pies lines to theirs', () => {
  const trend = series(1, '', record(C.SerParent, (out) => out.u16(1)),
    record(C.SerAuxTrend, (out) => out.u8(0).u8(1).f64(NaN).u8(1).u8(0).f64(0).f64(0)));
  const said = (flags: number): Record => record(C.Text, (out) => RECT(out.u8(2).u8(2).u16(1).u32(0)).u16(flags).u16(8).u16(0).u16(0),
    record(C.Pos, (out) => out.u16(2).u16(2).u16(40).u16(0).u16(8).zeros(10)), fontX(7), record(C.ObjectLink, (out) => out.u16(4).u16(1).u16(0xffff)));
  const trendsOf = (flags: number) => chartOf([series(0, 'a'), trend, axes(columns()), said(flags)], [[1, 2]]).series[0]!.trendlines;
  expect(trendsOf(0x10)).toMatchObject([{ type: 'linear', showEquation: true, label: { font: { size: 7 }, layout } }]);
  expect(trendsOf(0x50)).toEqual([expect.not.objectContaining({ showEquation: true })]); // a label that was deleted
  const labels = record(C.DataFormat, (out) => out.zeros(8), record(C.AttachedLabel, (out) => out.u16(1)));
  const led = (flags: number) => chartOf([series(0, 'a'), axes(pie(flags, labels))], [[1]]).series[0]!.labels?.leaderLines;
  expect([led(0), led(2)]).toEqual([undefined, {}]);
});

test('markers have a size also where they are automatic, which newer files say of all', () => {
  const marker = (symbol: number, flags: number, high: number): Record =>
    record(C.MarkerFormat, (out) => out.u32(0).u32(0).u16(symbol).u16(flags).u16(8).u16(8).u32(high * 20));
  const of = (plot: Record, isNewer: boolean, ...said: Record[]) => {
    const { type, write, inside } = series(0, 'a');
    const one = record(type, write, ...inside.map((node) => (node.type === C.DataFormat ? { ...node, inside: said } : node)));
    return chartOf([one, axes(plot)], [[1]], { isNewer }).series[0]!.marker;
  };
  expect(of(lines(), false, marker(2, 1, 9))).toMatchObject({ symbol: 'auto', size: 9, fill: { color: { rgb: '000080' } } });
  expect(of(lines(), false, marker(0, 1, 3))!.size).toBe(5); // that is the size of no symbol
  expect(of(columns(), false, marker(2, 1, 9))).toBeUndefined();
  const looks = [shape(''), shape('', 1)], symbol = (value: number): Record => property(0x13, 6, 0x22, (out) => out.u16(value));
  expect(of(lines(), true, marker(2, 0, 7), symbol(0x2d), ...looks)).toBeUndefined();
  expect(of(lines(), true, marker(2, 0, 7), symbol(0x25), ...looks)).toEqual({ symbol: 'square', size: 7 });
});

test('a low legend gets the room that its rows need today, if it has as many entries', () => {
  const of = (count: number, high: number) => {
    const all = Array.from({ length: count }, (_, i) => series(i, `Series ${i}`)), rect = (out: Writer) => out.u32(400).u32(3360).u32(2000).u32(high);
    return chartOf([...all, axes(columns(record(C.Legend, (out) => rect(out).u8(3).u8(1).u16(0), text(0, fontX(15)))))], all.map(() => [1])).legend!.layout!;
  };
  // Of 300 points, with letters of 15: 48 points for three rows, which take 54.9 now, and end at the edge of the chart.
  expect(of(3, 640).height! * 300).toBeCloseTo(54.93);
  expect(of(3, 640).y! + of(3, 640).height!).toBeCloseTo(1);
  expect(of(2, 640)).toMatchObject({ y: 0.84, height: 0.16 }); // which are two rows with room
});

test('Microsoft Graph counts shares in percent, Excel from 0 to 1', () => {
  const up = (flags: number, max: number, unit: number) => chartOf([axes(axis(0), axis(1, record(C.ValueRange, (out) => out.f64(0).f64(max).f64(unit).zeros(16).u16(0x118))),
    plotOf(C.Bar, (out) => out.u16(0).u16(150).u16(flags)))]).axes[1];
  expect(up(6, 100, 20)).toMatchObject({ max: 1, majorUnit: 0.2 });
  expect(up(6, 1, 0.2)).toMatchObject({ max: 1, majorUnit: 0.2 });
  expect(up(2, 100, 20)).toMatchObject({ max: 100, majorUnit: 20 });
});

test('newer files have other bases of logarithms, and limits for them', () => {
  const range = record(C.ValueRange, (out) => out.f64(-1).f64(3).zeros(24).u16(0x13c));
  const more = [[0, 2], [0x56, 0.5], [0x55, 1024]].map(([number, value]) => property(4, 3, number!, (out) => out.u32(0).f64(value!)));
  const up = (isNewer: boolean) => chartOf([axes(axis(0), axis(1, range, ...more), columns())], [], { isNewer }).axes[1];
  expect(up(false)).toMatchObject({ logBase: 10, min: 0.1, max: 1000 });
  expect(up(true)).toMatchObject({ logBase: 2, min: 0.5, max: 1024 });
});

test('what is behind the properties of newer files is none of them', () => {
  const garbage = property(5, 2, 0x5b, (out) => out.u16(0).u8(4).zeros(3)); // looks like the beginning of one that is not whole
  expect(chartOf([series(0, 'a'), axes(columns()), garbage], [[1]], { isNewer: true }).series).toHaveLength(1);
  expect(chartOf([axes(columns(record(C.Legend, (out) => out.zeros(20), property(1, 2, 0x2f, (out) => out.u16(1)))))], [], { isNewer: true }).legend!.overlay)
    .toBe(true);
});

test('records of Excel 5 are shorter', () => {
  const read = chartOf([series(0, 'a'), axes(plotOf(C.Pie, (out) => out.u16(90).u16(0)))], [[1, 2]], { biff: 5 });
  expect(read.plots[0]).toMatchObject({ type: 'pie', firstAngle: 90 });
  expect(chartOf([series(0, 'a'), axes(plotOf(C.Scatter, () => undefined))], [[1]], { biff: 5 }).plots[0]!.type).toBe('scatter');
});

test('text has the fonts and colors of its place', () => {
  const legend = (type: number, write: (out: Writer) => unknown, ...inside: Record[]): Record => record(type, write, ...inside);
  const entry = legend(C.LegendException, (out) => out.u16(1).u16(0), text(0, fontX(6)));
  const read = chartOf([...numbered(2).map((one, i) => (i ? { ...one, inside: [...one.inside, entry] } : one)), axes(columns(
    legend(C.Legend, (out) => out.zeros(16).u8(3).u8(1).u16(0)))),
  record(C.Dat, (out) => out.u16(7), legend(C.Legend, (out) => out.zeros(20), text(0, fontX(9))))], [[1], [2]]);
  expect(read.legend!.entries).toEqual({ 1: { font: { size: 6 } } });
  expect(read.dataTable).toMatchObject({ font: { size: 9 } });
  const colored = record(C.Text, (out) => out.u8(2).u8(2).u16(1).u32(0xff).zeros(16).u16(0).u16(10).u16(0).u16(0), fontX(12));
  expect(chartOf([record(C.DefaultText, (out) => out.u16(2)), colored, axes(columns())]).font).toEqual({ size: 12, color: { rgb: 'FF0000' } });
});

test('titles are as large as other text, and no bolder', () => {
  const said = [record(C.DefaultText, (out) => out.u16(2)), text(0, fontX(12))], ofAxis = text(3);
  const { title, axes: [across] } = chartOf([...said, axes(axis(0), axis(1), ofAxis, columns()), text(1)]);
  expect([title!.font, across!.title!.font]).toEqual([{ size: 12 }, { size: 12 }]);
});

test('trend lines come last in the legend, and error bars are not in it', () => {
  const hidden = record(C.LegendException, (out) => out.u16(0xffff).u16(1)), child = (number: number, what: Record, ...more: Record[]): Record =>
    series(number, '', record(C.SerParent, (out) => out.u16(1)), what, ...more);
  const bars = child(1, record(C.SerAuxErrBar, (out) => out.u8(3).u8(2).u8(1).u8(1).f64(1).u16(0)));
  const trend = child(2, record(C.SerAuxTrend, (out) => out.u8(0).u8(1).f64(NaN).u16(0).f64(0).f64(0)), hidden);
  const legend = record(C.Legend, (out) => out.zeros(16).u8(3).u8(1).u16(0));
  const read = chartOf([series(0, 'a'), bars, trend, series(3, 'b'), axes(columns(legend))], [[1], [], [], [2]]);
  expect(read.legend!.entries).toEqual({ 2: { hidden: true } });
});

test('empty cells behind the last value have their place', () => {
  const { type, inside } = series(0, 'a'), one = record(type, (out) => out.zeros(4).u16(3).u16(3).zeros(4), ...inside);
  expect(chartOf([one, axes(columns())], [[1]]).series[0]!.values!.values).toEqual([1, null, null]);
});

test('a pie has a frame behind it', () => {
  const area = record(C.AreaFormat, (out) => out.u32(0xff).u32(0).u16(1).u16(0).u16(10).u16(8));
  const framed = chartOf([axes(record(C.PlotArea), record(C.Frame, (out) => out.u32(0), line(0, 5, 0), area), pie())], []);
  expect(framed.plotArea!.fill).toEqual({ type: 'solid', color: { rgb: 'FF0000' } });
});
