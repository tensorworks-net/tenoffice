import { expect, test } from 'vitest';
import type { Chart } from '../../chart/model.ts';
import { Records, RecordWriter, writeBof } from '../biff/records.ts';
import { writeShort } from '../biff/text.ts';
import { colorOf } from './looks.ts';
import { savedByNewer } from './newer.ts';
import { C } from './records.ts';
import {
  axes, axis, chartOf, color, columns, fontX, frame, NAMESPACE, property, record, series, shape, text, words, xml, type Record,
} from './testing.ts';

// ---- what is automatic ----

test('a legend that says nothing of its frame has one', () => {
  const legend = (...inside: Record[]) =>
    chartOf([axes(columns(record(C.Legend, (out) => out.zeros(16).u8(3).u8(1).u16(0), ...inside)))]).legend;
  expect(legend()).toEqual({
    fill: { type: 'solid', color: { rgb: 'FFFFFF' } }, line: { fill: { type: 'solid', color: { rgb: '000000' } }, width: 0.25 },
    position: 'right',
  });
  expect(legend(frame(0, 5))).toEqual({ fill: { type: 'none' }, line: { fill: { type: 'none' } }, position: 'right' });
});

test('the title and the legend have one font, what is around the plots may have another', () => {
  const usual = (of: number, index: number): Record[] => [record(C.DefaultText, (out) => out.u16(of)), text(0, fontX(index))];
  const read = (plots: number): Chart => chartOf([
    series(0, 'A'), ...usual(2, 12), ...usual(3, plots), axes(axis(0), axis(1), text(2), columns()), text(1), text(4),
  ], [[1]]);
  const { font: whole, axes: [across, up], title, series: [one] } = read(9);
  expect(whole).toEqual({ size: 12 });
  expect(title?.font).toEqual({ size: 12 });         // and not a larger one, as today
  expect([across!.font, up!.font, up!.title?.font, one!.labels?.font]).toEqual(Array(4).fill({ size: 9 }));
  expect(read(12).axes[0]!.font).toBeUndefined(); // as the whole chart has it
});

test('a color that is black and has the number of another is the other', () => {
  const needs = { color: (index: number) => (index === 10 ? { rgb: 'FF0000' } : undefined) };
  expect(colorOf(0, 10, needs)).toEqual({ rgb: 'FF0000' });
  expect(colorOf(0x030201, 10, needs)).toEqual({ rgb: '010203' });
  expect(colorOf(0, 77, needs)).toEqual({ rgb: '000000' });
});

// ---- series ----

test('series are in the order they stand in, each with the color of its number', () => {
  const { series: found } = chartOf([series(1, 'moved'), series(0, 'first'), series(2, 'last'), axes(columns())], [[1], [2], [3]]);
  expect(found.map(({ name, index, fill }) => [name!.values[0], index, fill])).toEqual(
    [['moved', 1, '993366'], ['first', 0, '9999FF'], ['last', 2, 'FFFFCC']]
      .map(([name, index, rgb]) => [name, index, { type: 'solid', color: { rgb } }]));
  const same = chartOf([series(0, 'a'), series(0, 'b'), axes(columns())], [[1], [2]]).series;
  expect(same.map(({ index }) => index)).toEqual([0, 1]);
});

test('amounts of error bars may stand among the values', () => {
  const bars = (direction: number): Record => series(0, '', record(C.SerParent, (out) => out.u16(1)),
    record(C.SerAuxErrBar, (out) => out.u8(direction).u8(4).u8(1).u8(1).f64(0).u16(2)));
  const { series: [one] } = chartOf([series(0, 'a'), bars(3), bars(4), axes(columns())], [[5, 6], [0.1, 0.2], [0.3, 0.4]]);
  expect(one!.errorBars).toMatchObject([
    { direction: 'y', type: 'both', amount: 'custom', plus: { values: [0.1, 0.2] }, minus: { values: [0.3, 0.4] } },
  ]);
});

test('labels may be those of the whole plot', () => {
  const format = record(C.DataFormat, (out) => out.zeros(8), record(C.AttachedLabel, (out) => out.u16(1)));
  expect(chartOf([series(0, 'a'), axes(columns(format))], [[1]]).series[0]!.labels).toMatchObject({ showValue: true });
});

test('a color is as exact as it is said to be', () => {
  const area = record(C.AreaFormat, (out) => out.u32(0xc0c0c0).u32(0).u16(1).u16(0).u16(22).u16(9));
  const exact = record(C.GelFrame, (out) => out.u16(0x13).u16(0xf00b).u32(6).u16(0x181).u32(0x0297bdc4)); // an FOPT with a color
  const line = record(C.LineFormat, (out) => out.u32(0).u16(5).u16(0).u16(0).u16(8));
  expect(chartOf([record(C.Frame, (out) => out.u32(0), line, area), axes(columns())]).area!.fill).toEqual({ type: 'solid', color: { rgb: 'C0C0C0' } });
  expect(chartOf([record(C.Frame, (out) => out.u32(0), line, area, exact), axes(columns())]).area!.fill).toEqual({ type: 'solid', color: { rgb: 'C4BD97' } });
});

// ---- what Excel 2007 and later say in XML ----

test('what newer versions say about looks stands in place of the records', () => {
  const inside = [
    frame(1, 0), series(0, 'said', shape('')), words('sz="1400"'), property(4, 4, 3, (out) => out.u32(10)),
    axes(axis(0, fontX(9), words('sz="700"'), record(C.AxisLine, (out) => out.u16(0)), record(C.LineFormat, (out) => out.zeros(10).u16(8)),
      shape(`<a:ln w="38100">${color('accent2')}</a:ln>`), shape(`<a:ln>${color('accent3')}</a:ln>`, 1)), axis(1, fontX(9)), columns()),
  ];
  const [box, one, ...rest] = inside, looked = (content: string): Record[] => [
    { ...box!, inside: [...box!.inside, shape(content)] },
    { ...one!, inside: one!.inside.map((node) => (node.type === C.DataFormat ? { ...node, inside: [shape('')] } : node)) }, ...rest,
  ];
  const newer = chartOf(looked(color('accent1')), [[1]], { isNewer: true });
  expect(newer).toMatchObject({ style: 10, font: { size: 14 }, area: { fill: { type: 'solid', color: { theme: 'accent1' } } } });
  expect(newer.area!.line).toBeUndefined();
  expect(newer.series[0]!.fill).toBeUndefined(); // automatic, as of today
  expect(newer.axes[0]).toMatchObject({ font: { size: 7 }, line: { width: 3, fill: { color: { theme: 'accent2' } } } });
  expect(newer.axes[1]!.font).toEqual({ size: 9 });
  const older = chartOf(looked(color('accent1')), [[1]]);
  expect(older).toMatchObject({ area: { fill: { color: { rgb: '000000' } } }, series: [{ fill: { color: { rgb: '9999FF' } } }] });
  expect(older.style).toBeUndefined();
  expect(chartOf(looked('<a:broken'), [[1]], { isNewer: true }).area!.fill).toEqual({ type: 'solid', color: { rgb: '000000' } });
});

test('text of its own has its letters in the records, and their looks may be in XML', () => {
  const rich = (first: string, second: string): Record => record(C.RichTextStream, (out) => xml(out.u16(0x8a6).zeros(10),
    `<a:richFrt ${NAMESPACE}><a:bodyPr/><a:p><a:pPr><a:defRPr sz="1800"/></a:pPr><a:r><a:rPr b="1"/><a:t>${first}</a:t></a:r></a:p>`
      + `<a:p><a:r><a:t>${second}</a:t></a:r></a:p></a:richFrt>`));
  const title = (letters: Record) => chartOf([
    axes(columns()), record(C.Text, (out) => out.u8(2).u8(2).u16(1).zeros(20).u16(0).u16(0x4d).u16(0).u16(0),
      record(C.SeriesText, (out) => writeShort(out.u16(0), 'Ab\ncde')), letters, property(25, 2, 0x2f, (out) => out.u16(1)),
      record(C.ObjectLink, (out) => out.u16(1).u16(0).u16(0))),
  ], [], { isNewer: true }).title!;
  expect(title(rich('xx', 'xxx'))).toMatchObject({
    overlay: true, font: { size: 18 },
    text: { blocks: [{ content: [{ text: 'Ab', props: { bold: true } }] }, { content: [{ text: 'cde' }] }] },
  });
  expect(title(rich('xx', 'x')).font).toEqual({ color: { rgb: '000000' } }); // it is of another text
  expect(JSON.stringify(title(rich('xx', 'x')).text)).toContain('cde');
});

test('who saved a file last is in its beginning', () => {
  const by = (version: number): boolean => {
    const records = new RecordWriter();
    writeBof(records, 0x20);
    records.out.setU16(16, 6 | (version << 8));
    const read = new Records(records.out.copy());
    read.move();
    return savedByNewer(read);
  };
  expect([0, 3, 4, 7].map(by)).toEqual([false, false, true, true]);
});

test('what is drawn from data has thicker lines than what is around it, and surfaces have the colors of the palette', () => {
  const surface = record(C.ChartFormat, (out) => out.zeros(20), record(C.Surf, (out) => out.u16(1)));
  const drawn = { type: 'solid', color: { rgb: '000000' } }, bars = chartOf([series(0, 'a'), axes(axis(0), columns())], [[1]]);
  expect(bars.series[0]!.line).toEqual({ fill: drawn, width: 1 });
  expect(bars.axes[0]!.line).toEqual({ fill: drawn, width: 0.25 });
  const { bands } = chartOf([series(0, 'a'), axes(surface)], [[1]]).plots[0]!;
  expect(bands![1]).toEqual({ fill: { type: 'solid', color: { rgb: '993366' } }, line: { fill: drawn, width: 1 } });
  expect(chartOf([series(0, 'a'), axes(surface)], [[1]], { isNewer: true }).plots[0]!.bands).toBeUndefined();
});
