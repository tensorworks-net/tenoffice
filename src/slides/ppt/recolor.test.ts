import { expect, test } from 'vitest';
import type { Chart } from '../../core/chart/model.ts';
import type { Picture } from '../../core/drawing/model.ts';
import { ArtPictures } from '../../core/ole/art/index.ts';
import { bytes, concat, recordAt, writeRecord } from '../../core/ole/records.ts';
import { T } from './names.ts';
import { recolor, recolorChart } from './recolor.ts';

const SCHEME = ['FFFFFF', '000000', '808080', '000000', 'AA5500', '3333CC', 'CCCCFF', 'B2B2B2'], ACCENT1 = 4, COLOR = 0, BRUSH = 1;
const wide = (rgb: string): number[] => [0, 2, 4].map((at) => parseInt(rgb.slice(at, at + 2), 16) * 257);
// RecolorInfoAtom: each entry says which color becomes the scheme's one of that number.
const entry = (from: string, index: number, kind: number): Uint8Array => {
  const whole = new Uint8Array(44);
  whole.set(concat([bytes('u2 u2 u2 u2 u1 u1 u2', 1, 0, 0, 0, index, 0, kind), ...(kind === BRUSH ? [bytes('u2', 0)] : []), bytes('u2 u2 u2', ...wide(from))]));
  return whole;
};
const record = (...entries: Uint8Array[]) => recordAt(writeRecord(T.Recolor, concat([bytes('u2 u2 u2 u2 u2 u2', 1, entries.length, 0, 0, 0, 0), ...entries])), 0)!;

test('the colors of a metafile become those of the scheme, pens and brushes by lists of their own', () => {
  const call = (number: number, ...parameters: Uint8Array[]): Uint8Array => { const data = concat(parameters); return concat([bytes('u4 u2', 3 + data.length / 2, number), data]); };
  const PEN = 0x2fa, FILL = 0x2fc, RED = 0x0000ff, color = (data: Uint8Array, at: number): number => new DataView(data.buffer, data.byteOffset).getUint32(at, true);
  const wmf = concat([new Uint8Array(18), call(PEN, bytes('u2 u2 u2 u4', 0, 1, 0, RED)), call(FILL, bytes('u2 u4 u2', 0, RED, 0)), call(0)]), pictures = new ArtPictures(undefined);
  const media = pictures.put({ type: 'image/x-wmf', data: wmf }), picture: Picture = { type: 'picture', id: '1', image: { type: 'image', media } };
  const changed = recolor(picture, record(entry('FF0000', ACCENT1, COLOR), entry('FF0000', 0, BRUSH)), SCHEME, pictures), data = pictures.media[changed.image.media!]!.data;
  expect([color(data, 18 + 12), color(data, 18 + 16 + 8)].map((value) => value.toString(16))).toEqual(['55aa', 'ffffff']);
  expect(color(pictures.media[media]!.data, 18 + 12)).toBe(RED); // others may show the same picture
  expect(recolor(picture, record(entry('00FF00', ACCENT1, COLOR)), SCHEME, pictures)).toBe(picture);
});

test('so do the colors of a chart that the picture shows', () => {
  const chart = { series: [{ fill: { type: 'solid', color: { rgb: 'FF0000' } } }, { fill: { type: 'solid', color: { rgb: '00FF00' } } }] } as unknown as Chart;
  expect(recolorChart(chart, record(entry('FF0000', ACCENT1, BRUSH)), SCHEME)).toEqual({ series: [{ fill: { type: 'solid', color: { rgb: 'AA5500' } } }, { fill: { type: 'solid', color: { rgb: '00FF00' } } }] });
});
