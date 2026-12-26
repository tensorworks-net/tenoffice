import { describe, expect, it } from 'vitest';
import { ARTISTIC_EFFECTS, type ArtisticName } from '../../drawing/picture-effects.ts';
import type { PictureEffect } from '../../drawing/model.ts';
import type { Raster } from '../raster.ts';
import { applyEffects, boxOf, withoutBackground } from './index.ts';

type Color = readonly [red: number, green: number, blue: number, alpha?: number];
const raster = (width: number, height: number, at: (x: number, y: number) => Color): Raster => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) { const [red, green, blue, alpha = 255] = at(x, y); data.set([red, green, blue, alpha], i); }
  return { width, height, data };
};
const one = (color: Color, ...effects: readonly PictureEffect[]): number[] => [...applyEffects(raster(1, 1, () => color), effects).data.subarray(0, 3)];
const near = (found: readonly number[], wanted: readonly (number | undefined)[], by = 2): void => {
  expect(found.length).toBe(wanted.length);
  found.forEach((value, i) => expect(Math.abs(value - wanted[i]!), `${found.join()} is not ${wanted.join()}`).toBeLessThanOrEqual(by));
};
const gray = (value: number): Color => [value, value, value];

// What Office made of these colors, from documents that have both.
describe('corrections of pictures', () => {
  const light = (brightness: number, contrast: number): PictureEffect => ({ type: 'light', brightness, contrast });

  it.each([[51, 111], [64, 135], [102, 188], [127, 221], [128, 222], [153, 255]])('makes %i as light as Office does by 40 %%', (from, to) => near([one(gray(from), light(0.4, 0))[0]!], [to]));
  it.each([[51, 98], [64, 141], [102, 217], [128, 241]])('gives %i more contrast as well', (from, to) => near([one(gray(from), light(0.4, 0.4))[0]!], [to], 3));
  it.each([[51, 118], [64, 132], [102, 163], [128, 194]])('gives %i less contrast', (from, to) => near([one(gray(from), light(0.4, -0.4))[0]!], [to], 3));

  it('takes the colors away by the middle of the strongest and the weakest', () => {
    near(one([0, 0, 51], { type: 'saturation', amount: 0 }), gray(26), 1);
    near(one([51, 51, 102], { type: 'saturation', amount: 0 }), gray(77), 1);
  });
  it('makes colors stronger', () => {
    near(one([47, 98, 161], { type: 'saturation', amount: 3 }), [19, 95, 189], 4);
    near(one([60, 117, 189], { type: 'saturation', amount: 3 }), [23, 112, 220], 4);
  });
  it('makes the light colder and the colors stronger', () => {
    const both: readonly PictureEffect[] = [{ type: 'temperature', kelvin: 4700 }, { type: 'saturation', amount: 4 }];
    near(one([0, 0, 51], ...both), [0, 0, 64]);
    near(one([204, 204, 204], ...both), [173, 205, 250], 6);
    near(one([51, 153, 51], ...both), [14, 187, 44], 6);
  });
  it('softens and sharpens an edge', () => {
    const edge = (left: number, right: number): Raster => raster(12, 3, (x) => gray(x < 6 ? left : right)), row = ({ data }: Raster): number[] => [4, 5, 6, 7].map((x) => data[4 * (12 + x)]!);
    near(row(applyEffects(edge(255, 0), [{ type: 'sharpness', amount: -0.5 }])), [253, 201, 54, 2], 3);
    near(row(applyEffects(edge(0, 153), [{ type: 'sharpness', amount: 0.5 }])).slice(2), [178, 153], 3);
  });

  it('changes nothing with what changes nothing, or is hidden, or unknown', () => {
    const color: Color = [12, 100, 200];
    for (const effect of [light(0, 0), { type: 'saturation', amount: 1 }, { type: 'temperature', kelvin: 6500 }, { type: 'sharpness', amount: 0 }, { type: 'other', extra: '' }, { ...light(1, 0), hidden: true }] satisfies PictureEffect[]) {
      expect(one(color, effect)).toEqual(color);
    }
  });
});

describe('artistic effects', () => {
  const picture = raster(40, 30, (x, y) => (x > 12 && x < 28 && y > 8 && y < 22 ? [220, 60, 30] : [120 + 3 * x, 200 - y, 180, y < 3 ? 0 : 255])), before = picture.data.slice();

  it.each(Object.keys(ARTISTIC_EFFECTS) as ArtisticName[])('paints %s with any number, the same every time', (name) => {
    const made = applyEffects(picture, [{ type: 'artistic', name }]);
    expect([made.width, made.height, made.data.length]).toEqual([40, 30, 4800]);
    expect([...made.data]).not.toEqual([...before]);
    expect([...applyEffects(picture, [{ type: 'artistic', name }]).data]).toEqual([...made.data]);
    for (const amount of [-5, 0, 1000]) applyEffects(raster(3, 2, () => [10, 20, 30]), [{ type: 'artistic', name, amount }]);
    expect([...picture.data]).toEqual([...before]);
  });

  it('blurs by as many pixels as Office does', () => {
    const step = applyEffects(raster(121, 1, (x) => gray(x < 60 ? 0 : 200)), [{ type: 'artistic', name: 'artisticBlur', amount: 10 }]);
    const at = (share: number): number => Array.from({ length: 121 }, (_, x) => step.data[4 * x]!).findIndex((value) => value >= share * 200);
    expect(at(0.841) - at(0.159)).toBeGreaterThanOrEqual(10); // twice the standard deviation, 5.65
    expect(at(0.841) - at(0.159)).toBeLessThanOrEqual(12);
  });
});

describe('removing the background', () => {
  // A disc before a wall that gets darker, with a hole in it.
  const disc = raster(80, 60, (x, y) => { const far = Math.hypot(x - 40, y - 30); return far < 20 && far > 5 ? [200, 30, 40] : gray(235 - y / 2); });
  const alpha = ({ data, width }: Raster, x: number, y: number): number => data[4 * (y * width + x) + 3]!;

  it('takes away what is around it, and not what is in it', () => {
    const cut = withoutBackground(disc)!;
    expect([alpha(cut, 2, 2), alpha(cut, 70, 50), alpha(cut, 30, 30), alpha(cut, 40, 30)]).toEqual([0, 0, 255, 255]);
    const { left, top, right, bottom } = boxOf(cut);
    near([left * 80, top * 60, right * 80, bottom * 60], [20, 10, 20, 10], 2);
  });
  it('goes by the lines that somebody draws', () => {
    expect(alpha(withoutBackground(disc, { drop: [[0.49, 0.5, 0.51, 0.5]] })!, 40, 30)).toBe(0);
    const kept = withoutBackground(disc, { keep: [[0, 0, 0.1, 0]], drop: [[0.3, 0.5, 0.32, 0.5]] })!;
    expect([alpha(kept, 2, 2), alpha(kept, 30, 30)]).toEqual([255, 0]);
  });
  it('leaves nothing outside of the box', () => expect(alpha(withoutBackground(disc, { box: { left: 0.5, top: 0, right: 0, bottom: 0 } })!, 30, 30)).toBe(0));
  it('says when there is no background of that kind', () => {
    expect(withoutBackground(raster(40, 40, (x, y) => gray((x * 97 + y * 57) % 256)))).toBeUndefined();
    expect(withoutBackground(raster(40, 40, () => gray(255)))).toBeUndefined();
  });
  it('keeps what somebody else has cut out', () => {
    const cut = raster(80, 60, (x) => [0, 0, 0, x < 10 ? 77 : 255]), made = applyEffects(disc, [{ type: 'background', box: { left: 0, top: 0, right: 0, bottom: 0 } }], cut);
    expect([alpha(made, 5, 5), alpha(made, 15, 5)]).toEqual([77, 255]);
  });
});
