import assert from 'node:assert/strict';
import { elementOf } from '../../src/core/chart/paint/elements.ts';
import type { Item, Scene } from '../../src/core/paint/scene.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import type { Example } from './example.ts';

function atPoint(scene: Scene, series: number, point: number): Item[] {
  return scene.flatMap((item): Item[] => {
    if (item.type === 'group') return atPoint(item.items, series, point);
    const part = elementOf(item);
    return part && 'point' in part && part.series === series && part.point === point ? [item] : [];
  });
}

// The upstream case checks that the chart opens. In Excel 2021 PDFs of newly
// generated gauges, a zero-width pie slice prints its outline as a radius.
export const sheetGauge: readonly Example<Workbook>[] = [{
  file: 'libreoffice/chart2/qa/extras/data/xlsx/tdf111173.xlsx', issue: 'tdf#111173',
  source: 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/chart2/qa/extras/chart2import.cxx#L1779',
  title: 'The gauge prints its needle nine degrees left of vertical with the label 540',
  async check(book, stage, pages) {
    const shape = book.sheets[0]!.drawings?.find(({ drawing }) => drawing.type === 'chart')?.drawing;
    assert.ok(shape?.type === 'chart');
    const { plots, series } = shape.chart;
    assert.deepEqual(plots.map(({ type }) => type), ['doughnut', 'pie']);
    assert.equal(plots[1]?.firstAngle, 270);
    const index = series.findIndex((s) => s.plot === plots[1]?.id);
    assert.deepEqual(series[index]?.values?.values.slice(0, 4), [45, 0, 55, 100]);
    assert.equal(series[index]?.categories?.values[1], 540);
    const items = (await pages()).flatMap(({ scene }) => atPoint(scene, index, 1));
    const needle = items.find((item) => item.type === 'path' && item.stroke?.width === 3);
    assert.ok(needle?.type === 'path' && !needle.fill);
    const [rim, center] = needle.path;
    assert.ok(rim?.[0] === 'M' && center?.[0] === 'L');
    const degrees = Math.atan2(rim[1] - center[1], center[2] - rim[2]) * 180 / Math.PI;
    assert.ok(Math.abs(degrees + 9) < 0.01);
    assert.ok(items.some((item) => item.type === 'text' && item.text === '540'));
  },
}];
