import { expect, test } from 'vitest';
import { Package } from '../../package/opc.ts';
import { chartsOf, hasVml, MediaReader, MediaWriter } from './context.ts';
import { writeDrawing } from './drawing.ts';

const TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';

test('movies and sounds missing from the content types get one when saved', () => {
  const source = new Package(), target = new Package(), data = Uint8Array.of(7, 8, 9);
  const types = { 'film.AVI': 'video/x-msvideo', 'track.mp3': 'audio/mpeg', 'clip.mp4': 'video/mp4', 'other.bin': 'application/octet-stream' };
  for (const id of Object.keys(types)) source.set('/ppt/media/' + id, '', data);
  source.set('/ppt/media/named.mov', 'video/mov', data);
  const reader = new MediaReader(Package.read(source.write()));
  for (const part of source.names) reader.add(part);
  const writer = new MediaWriter(target, reader.media, '/ppt');
  for (const id of Object.keys(reader.media)) writer.add(id);
  const saved = Package.read(target.write());
  for (const [id, type] of Object.entries({ ...types, 'named.mov': 'video/mov' })) {
    expect(saved.type('/ppt/media/' + id)).toBe(type);
    expect(saved.data('/ppt/media/' + id)).toEqual(data);
  }
});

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
