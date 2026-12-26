import { expect, test } from 'vitest';
import type { SetOp } from '../../core/document/op.ts';
import { createPresentation } from '../index.ts';
import { fits, setProperties, stampProperties } from './index.ts';

const misfit = (place: string, value: unknown): boolean => !fits(place ? place.split('/') : [], value);

test('a new presentation fits as it is, and so does all of it at its place', () => {
  const presentation = createPresentation();
  expect(misfit('', presentation)).toBe(false);
  for (const [key, value] of Object.entries(presentation)) expect(misfit(key, value), key).toBe(false);
});

test('so does what is said about it', () => {
  const presentation = createPresentation(), { ops } = setProperties(presentation, undefined, { title: 'Plan', custom: { Room: 5 } });
  for (const { path, set } of [...ops, ...stampProperties(presentation, undefined, 'Ann').ops] as readonly SetOp[]) expect(misfit(path.join('/'), set), path.join('/')).toBe(false);
});

test('slides can be taken away, but what every slide has cannot', () => {
  expect(misfit('slides/*', undefined)).toBe(false);
  for (const place of ['slides', 'slides/*/id', 'slides/*/layout', 'slides/*/shapes', 'width', 'layouts', 'themes/x/fills']) expect(misfit(place, undefined), place).toBe(true);
});

test('a chart may show any number, however large', () => {
  for (const value of [12226668130, -1e300]) expect(misfit('slides/*/shapes/*/chart/series/*/values', { values: [value] })).toBe(false);
  for (const value of [Infinity, NaN]) expect(misfit('slides/*/shapes/*/chart/series/*/values', { values: [value] })).toBe(true);
});

test('what cannot be laid out does not fit', () => {
  for (const [place, value] of Object.entries({
    'slides/*/shapes': 5, 'slides/*/shapes/*/type': 'group', 'slides/*/shapes/*/frame/width': 'wide', 'slides/*/shapes/*/frame/x': 1e300, 'slides/*/shapes/*/fill': { type: 'solid' }, 'slides/*/shapes/*/text': 'letters',
    'slides/*/shapes/*/children/*': { type: 'group', id: '1' }, 'slides/*/shapes/*/table/rows/*/cells': [{}], 'slides/*/shapes/*/chart/series/*/values': [1, 2], 'slides/*/shapes/*/extra': '<a>', 'slides/*/shapes/*/text/props/size': '12',
    'slides/*/background': {}, 'masters/m/colorMap': 'none', 'slides/*/timing/root/type': 'party', 'show/type': 'party', 'print/perPage': 5, 'slides/*/shapes/*/chart/plots/*/type': 'cake', 'slides/*/shapes/*/chart/series/*/trendlines': [{ type: 'guess' }],
    'slides/*/shapes/*/text/paragraph/level': 5000, 'slides/*/timing/root/children/*/duration': 'long', 'slides/*/comments/*/text': null, 'media/x/data': 'bytes',
  })) expect(misfit(place, value), place).toBe(true);
});
