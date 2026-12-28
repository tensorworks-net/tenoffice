// Colors in formulas. They are changed by hue, saturation and light in whole numbers from 0 to 240, as Windows does it.
import { fromHsl, toHsl } from '../../core/color.ts';
import type { Scope } from './evaluate.ts';
import { errorOf, integerOf, type Value } from './value.ts';

type Three = readonly [number, number, number];
const FULL = 240;

const byte = (value: number): number => Math.max(0, Math.min(255, Math.round(value)));
export const colorText = (channels: Three): string => `#${channels.map((channel) => byte(channel).toString(16).padStart(2, '0')).join('')}`.toUpperCase();

// A color by itself, or by its number among those of the drawing.
export function colorOf(value: Value, scope: Pick<Scope, 'color'>): Three {
  const text = typeof value === 'string' && value.startsWith('#') ? value : scope.color(integerOf(value));
  if (!/^#[\dA-Fa-f]{6}$/.test(text)) throw errorOf('#VALUE!');
  const all = parseInt(text.slice(1), 16);
  return [all >> 16, (all >> 8) & 255, all & 255];
}

const part = (value: number, by: number): number => Math.floor((value + Math.floor(by / 2)) / by); // rounded, as whole numbers are divided there

export function toParts([red, green, blue]: Three): Three {
  const most = Math.max(red, green, blue), least = Math.min(red, green, blue), sum = most + least, range = most - least, light = part(sum * FULL, 510);
  if (!range) return [160, 0, light];
  const saturation = part(range * FULL, light <= FULL / 2 ? sum : 510 - sum), [r, g, b] = [red, green, blue].map((one) => part((most - one) * (FULL / 6), range)) as unknown as Three;
  const hue = red === most ? b - g : green === most ? FULL / 3 + r - b : FULL * 2 / 3 + g - r;
  return [(hue + FULL) % FULL, saturation, light];
}

const within = (value: number): number => Math.max(0, Math.min(FULL, Math.round(value)));

export function fromParts(parts: Three): string {
  const hue = ((Math.round(parts[0]) % FULL) + FULL) % FULL, saturation = within(parts[1]), light = within(parts[2]), SIXTH = FULL / 6;
  if (!saturation) { const gray = part(light * 255, FULL); return colorText([gray, gray, gray]); }
  const high = light <= FULL / 2 ? part(light * (FULL + saturation), FULL) : light + saturation - part(light * saturation, FULL), low = 2 * light - high;
  const channel = (at: number): number => {
    const place = (at + FULL) % FULL;
    const level = place < SIXTH ? low + part((high - low) * place, SIXTH) : place < FULL / 2 ? high : place < FULL * 2 / 3 ? low + part((high - low) * (FULL * 2 / 3 - place), SIXTH) : low;
    return part(level * 255, FULL);
  };
  return colorText([channel(hue + FULL / 3), channel(hue), channel(hue - FULL / 3)]);
}

// Lighter by so many parts, or darker if it is less than nothing. Where less than a hundred are left in that direction, it
// is by so many hundredths of what is left.
export function moved(color: Three, by: number): string {
  const [hue, saturation, light] = toParts(color), left = by > 0 ? FULL - light : light;
  return fromParts([hue, saturation, Math.floor(light + by * Math.min(1, left / 100))]);
}

// So many hundredths of the way to white, or to black if it is less than nothing. This is done as Office does it, without
// parts, and cut off instead of rounded.
export function lighter([red, green, blue]: Three, by: number): string {
  const [hue, saturation, light] = toHsl([red / 255, green / 255, blue / 255]), share = Math.max(-100, Math.min(100, by)) / 100;
  const [r, g, b] = fromHsl([hue, saturation, share > 0 ? light + share * (1 - light) : light * (1 + share)]).map((one) => Math.floor(one * 255 + 1e-6)) as unknown as Three;
  return colorText([r, g, b]);
}
