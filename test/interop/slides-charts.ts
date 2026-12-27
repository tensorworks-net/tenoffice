// LibreOffice’s chart2dump checks these charts against reference/axisgeometrytest and
// reference/axislabeltest. The series in their local tables run across rows.
import assert from 'node:assert/strict';
import type { Presentation } from '../../src/slides/model.ts';
import type { Example } from './example.ts';
import { qa } from './slides-qa.ts';

const path = 'chart2/qa/extras/chart2dump/';
const file = (name: string) => 'libreoffice/' + path + 'data/' + name + '.odp';
const source = (line: number) => qa.replace('sd/qa/unit/', path) + 'chart2dump.cxx#L' + line;
const quarters = ['1. quarter', '2. quarter', '3. quarter', '4. quarter'];

function axis(doc: Presentation, labels = quarters) {
  const item = doc.slides[0]!.shapes.find((shape) => shape.type === 'chart');
  assert.ok(item, 'The chart is missing');
  assert.equal(item.chart.series.length, 4);
  for (const series of item.chart.series) {
    assert.deepEqual(series.categories?.values, labels);
    assert.equal(series.categories?.levels, undefined);
    assert.deepEqual(series.values?.values, [4399120, 3149650, 1599800, 2504850]);
  }
  const result = item.chart.axes.find((one) => one.type === 'category');
  assert.ok(result);
  return result;
}

export const slideCharts: readonly Example<Presentation>[] = [
  {
    file: 'openoffice/test/testgui/data/pvt/complex_150p.odp', issue: 'Apache OpenOffice presentation benchmark',
    source: 'https://github.com/apache/openoffice/blob/085a44c2023a98250ef1ad97f49ab703c89f5773/test/testgui/source/pvt/gui/Benchmark.java#L280',
    title: 'Both 3D scatter plots keep the X and Y axes and all three series in PowerPoint', office: true,
    check(doc, stage) {
      assert.equal(doc.slides.length, 150);
      for (const number of [10, 29]) {
        const frame = doc.slides[number - 1]!.shapes.find((shape) => shape.type === 'chart');
        assert.ok(frame);
        const { plots, axes, series } = frame.chart;
        assert.deepEqual(plots.map((plot) => plot.type), ['scatter']);
        assert.deepEqual(axes.map((axis) => axis.type), stage === 'office' ? ['value', 'value'] : ['value', 'value', 'series']);
        assert.deepEqual(plots[0]!.axes, axes.map((axis) => axis.id));
        assert.deepEqual(series.map((s) => [s.values?.values.length, s.values?.values[0]]), [[4, 9.1], [4, 3.2], [4, 4.54]]);
      }
    },
  },
  {
    file: file('default_formated_axis'), issue: 'testDefaultFormattedAxis', source: source(558), office: true,
    title: 'Four quarter labels occupy four categories on the horizontal axis',
    check(doc) {
      const { font } = axis(doc);
      assert.equal(font?.size, 10);
      assert.deepEqual(font.color, { rgb: '000000' });
    },
  },
  {
    file: file('axis_special_positioning'), issue: 'testAxisSpecialPositioning', source: source(563), office: true,
    title: 'The quarter axis crosses the value axis at its maximum',
    check(doc) { assert.equal(axis(doc).crossesAt, 'max'); },
  },
  {
    file: file('formated_axis_lines'), issue: 'testFormattedAxisLines', source: source(568), office: true,
    title: 'The four quarters keep their red axis line one millimeter wide',
    check(doc) {
      const { line } = axis(doc);
      assert.ok(line?.fill?.type === 'solid');
      assert.deepEqual(line.fill.color, { rgb: 'FF0000' });
      assert.ok(Math.abs(line.width! - 72 / 25.4) < 0.001);
    },
  },
  {
    file: file('rotated_axis_labels'), issue: 'testRotatedAxisGeometry', source: source(573), office: true,
    title: 'All four labels retain their 45 degree counterclockwise rotation',
    check(doc) { assert.equal(axis(doc).body?.rotation, -45); },
  },
  {
    file: file('formated_axis_labels'), issue: 'testFormattedAxisLabels', source: source(648), office: true,
    title: 'Three identical quarter labels stay separate and keep their 12 point green text',
    check(doc) {
      const { font } = axis(doc, ['1. quarter', '2. quarter', '2. quarter', '2. quarter']);
      assert.equal(font?.size, 12);
      assert.deepEqual(font.color, { rgb: '7FFF00' });
    },
  },
];
