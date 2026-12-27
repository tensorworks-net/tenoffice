import assert from 'node:assert/strict';
import type { Chart } from '../../src/core/chart/model.ts';
import type { Scene, TextItem } from '../../src/core/paint/scene.ts';
import type { Presentation } from '../../src/slides/model.ts';
import type { WordDocument } from '../../src/word/model.ts';
import type { Example, Stage } from './example.ts';
import { items, upstream } from './word-qa.ts';

const folder = 'libreoffice/chart2/qa/extras/data/';
const source = upstream + 'chart2/qa/extras/chart2import.cxx#L';

function words(scene: Scene): TextItem[] {
  return scene.flatMap((s) => s.type === 'text' ? [s] : s.type === 'group' ? words(s.items) : []);
}

// Both examples have external workbook paths with colons in the first segment.
// A relative path with such a segment needs ./ in the relationship (RFC 3986 §4.2).
function workbook(chart: Chart, stage: Stage) {
  assert.ok(chart.workbook && 'url' in chart.workbook && chart.workbook.url);
  if (stage === 'saved') assert.match(chart.workbook.url, /^\.\/[^/]*:/);
}

export const pieLabels: Example<WordDocument> = {
  file: folder + 'docx/testTdf122226.docx', issue: 'tdf#122226', source: source + 1785,
  title: 'In a pie chart the percentage appears on the next line under each category',
  async check(doc, stage, pages) {
    const { drawing } = items(doc, 'drawing')[0]!;
    assert.equal(drawing.type, 'chart');
    const { chart } = drawing, series = chart.series[0]!;
    assert.equal(chart.plots[0]?.type, 'pie');
    assert.deepEqual(series.values?.values, [114, 338, 134, 471, 774]);
    assert.ok(series.labels?.showCategory && series.labels.showPercent);
    workbook(chart, stage);
    const text = (await pages()).flatMap((page) => words(page.scene));
    for (const [i, value] of ['6%', '18%', '7%', '26%', '42%'].entries()) {
      const name = text.find((t) => t.text === series.categories?.values?.[i]);
      const percent = text.find((t) => t.text === value);
      assert.ok(name && percent && percent.y > name.y, 'Expected a new line for ' + value);
      assert.ok(Math.abs(percent.x + percent.width / 2 - name.x - name.width / 2) < 1, 'Label is not centered');
    }
  },
};

export const errorBars: Example<Presentation> = {
  file: folder + 'pptx/tdf127720.pptx', issue: 'tdf#127720', source: source + 328,
  title: 'A scatter series keeps both ranges of custom error bars and their cached values',
  check(doc, stage) {
    const shape = doc.slides[0]!.shapes.find((s) => s.type === 'chart');
    assert.ok(shape);
    const { chart } = shape, series = chart.series[0]!, bars = series.errorBars?.[0];
    assert.equal(chart.plots[0]?.type, 'scatter');
    workbook(chart, stage);
    assert.deepEqual(series.categories?.values, [0, 21, 100]);
    assert.equal(series.values?.values.length, 3);
    assert.ok(bars && bars.direction === 'y' && bars.type === 'both' && bars.amount === 'custom');
    for (const range of [bars.minus, bars.plus]) {
      assert.equal(range?.formula, "'final data, plot'!$F$5:$F$7");
      assert.deepEqual(range?.values, [0.028554431885782286, 0.013479121500612711, 0.09873247470840091]);
    }
  },
};
