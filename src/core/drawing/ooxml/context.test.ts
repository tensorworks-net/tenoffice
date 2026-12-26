import { expect, test } from 'vitest';
import { Package } from '../../package/opc.ts';
import { chartsOf, hasVml, MediaWriter } from './context.ts';
import { writeDrawing } from './drawing.ts';

const TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';

test('what reads charts is loaded for files with charts only, whatever their parts are called', async () => {
  const file = new Package();
  file.set('/ppt/slides/slide1.xml', 'application/xml', '<x/>');
  expect(await chartsOf(file)).toBeUndefined();
  file.set('/ppt/parts/p7.xml', TYPE, '<x/>');
  expect(await chartsOf(file)).toHaveProperty('readChart');
});

test('drawings of old versions are known by their name or their type', () => {
  const file = new Package();
  expect(hasVml(file)).toBe(false);
  file.set('/xl/drawings/vmlDrawing1.vml', 'application/vnd.openxmlformats-officedocument.vmlDrawing', '<x/>');
  expect(hasVml(file)).toBe(true);
});

test('a chart is not left out without a word where nothing can write it', () => {
  const file = new Package(), context = { package: file, source: '/ppt/slides/slide1.xml', media: new MediaWriter(file, {}, '/ppt') };
  expect(() => writeDrawing({ type: 'chart', id: '2', chart: { plots: [], series: [], axes: [] } }, 'p', context)).toThrow('charts');
});
