import { describe, expect, it } from 'vitest';
import { createRaster, type Raster } from '../raster.ts';
import { COLOR_BLOCKS, FIRST, GROUPS, LEVEL, NEXT } from './adaptive.ts';
import { decodeJxr, encodeJxr } from './index.ts';
import { toCoefficients, toPixels } from './transform.ts';

const random = (seed: number) => (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;

// Waves, a hard edge, and noise.
function picture(width: number, height: number, alpha: (x: number, y: number) => number = () => 255): Raster {
  const raster = createRaster(width, height), next = random(7);
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = x > width / 3 && x < width / 2, noise = y > height / 2 ? next() * 30 : 0;
      for (const value of [inside ? 250 : 128 + 90 * Math.sin(x / 9 + y / 17) + noise, inside ? 20 : 128 + 90 * Math.cos(x / 14) + noise, (x * 2 + y * 3) % 256, alpha(x, y)]) raster.data[at++] = value;
    }
  }
  return raster;
}

function difference(a: Raster, b: Raster, channels = [0, 1, 2, 3]): { most: number; mean: number } {
  let most = 0, sum = 0;
  for (let i = 0; i < a.data.length; i++) {
    if (!channels.includes(i & 3)) continue;
    const apart = Math.abs(a.data[i]! - b.data[i]!);
    most = Math.max(most, apart);
    sum += apart;
  }
  return { most, mean: sum / (a.data.length / 4) / channels.length };
}

describe('JPEG XR', () => {
  it('has a meaning for whatever bits come next', () => {
    const all = [LEVEL, FIRST, NEXT, GROUPS, COLOR_BLOCKS].flatMap(({ codes }) => codes);
    for (const { lengths } of all) expect([...lengths].reduce((sum, length) => sum + 2 ** -length, 0)).toBe(1);
  });

  it('undoes its transform exactly', () => {
    const next = random(3), samples = Int32Array.from({ length: 16 }, () => Math.round((next() - 0.5) * 4000)), before = [...samples];
    toCoefficients(samples, 0, 1, 4);
    expect([...samples]).not.toEqual(before);
    toPixels(samples, 0, 1, 4);
    expect([...samples]).toEqual(before);
  });

  it.each([[1, 1], [5, 3], [16, 16], [17, 40], [130, 97]])('gives a picture of %i by %i back nearly as it was', (width, height) => {
    const before = picture(width, height), data = encodeJxr(before), after = decodeJxr(data)!;
    expect([after.width, after.height]).toEqual([width, height]);
    expect(difference(before, after).mean).toBeLessThan(2);
    expect(difference(before, after).most).toBeLessThan(24);
    expect(data.length).toBeLessThan(400 + width * height * 2);
  });

  it('keeps transparency', () => {
    const before = picture(60, 50, (x, y) => (x < 20 ? 0 : x < 40 ? 128 : 255 - y)), after = decodeJxr(encodeJxr(before))!;
    expect(difference(before, after, [3]).most).toBeLessThan(6);
    expect(after.data[3]).toBe(0);
  });

  it('writes the same when it writes what it has read', () => {
    const once = decodeJxr(encodeJxr(picture(64, 48)))!, twice = decodeJxr(encodeJxr(once))!;
    expect(difference(once, twice).mean).toBeLessThan(1);
  });

  it('gives what is there of a damaged picture, or nothing', () => {
    const whole = encodeJxr(picture(80, 60)), next = random(11);
    for (let i = 0; i < 60; i++) {
      const data = whole.slice(0, i % 2 ? undefined : Math.floor(next() * whole.length));
      for (let k = 0; k < i % 7; k++) data[Math.floor(next() * data.length)] = Math.floor(next() * 256);
      const result = decodeJxr(data);
      if (result) expect(result.data.length).toBe(result.width * result.height * 4);
    }
    expect(decodeJxr(new Uint8Array(0))).toBeUndefined();
  });
});
