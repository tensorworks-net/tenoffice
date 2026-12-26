// What Office's "Corrections" and "Color" do to a picture: brightness, contrast, sharpness, saturation and the temperature of the
// light. Measured in documents that have a picture before and after (CR-084 of docx4j, 0001-pptx.pptx, 0043-pptx.pptx, 0410-docx.docx) and
// in the figures of [MS-ODRAWXML]; for each color of the first that is right to one or two steps of 255.
import type { Raster } from '../raster.ts';
import { blurred, clamp, each } from './pixels.ts';

type Curve = (value: number) => number;

// From 0 in one direction, from 1 back in another, and a soft bend where the two meet.
function bent(steep: number, flat: number, end: number, soft: number): Curve {
  const at = steep === flat ? 0 : (end - flat) / (steep - flat), off = (flat - steep) / (4 * soft);
  return (x) => {
    const near = soft - Math.abs(x - at);
    return clamp((x < at ? steep * x : end - flat * (1 - x)) + (near > 0 ? off * near ** 2 : 0));
  };
}

// The value for which a rising curve gives this one: 1 for all that it does not reach.
const back = (curve: Curve): Curve => (y) => {
  if (curve(1) <= y) return y > 0 ? 1 : 0;
  let low = 0, high = 1;
  for (let i = 0; i < 24; i++) { const middle = (low + high) / 2; if (curve(middle) < y) low = middle; else high = middle; }
  return (low + high) / 2;
};

const same: Curve = (value) => value;

// Darker is a line that turns up; lighter is the same line looked at from the other side, and so are the two of contrast.
export function brightness(amount: number): Curve {
  const dark = clamp(Math.abs(amount)), curve = bent((1 - dark) * (1 - 0.6 * dark), 1 - 0.61 * dark, 1 - dark, 0.055);
  return dark < 1e-4 ? same : amount < 0 ? curve : back(curve);
}

export function contrast(amount: number): Curve {
  const size = clamp(Math.abs(amount)), more = size * (1.2 + 2.5 * size), peak = more > 1 ? (1 + more) / (2 * more) : 1;
  const outward: Curve = (far) => (far >= peak ? 1 : Math.min(1, far * (1 + more * (1 - far)))), curve = amount < 0 ? back(outward) : outward;
  return size < 1e-4 ? same : (value) => 0.5 + Math.sign(value - 0.5) * curve(Math.min(1, 2 * Math.abs(value - 0.5))) / 2;
}

const through = (image: Raster, curves: readonly Curve[]): Raster => {
  const tables = curves.map((curve) => Uint8Array.from({ length: 256 }, (_, value) => Math.round(255 * curve(value / 255)))), result = { ...image, data: new Uint8Array(image.data) }, { data } = result;
  for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) data[i + k] = (tables[k] ?? tables[0]!)[data[i + k]!]!;
  return result;
};

export const withBrightness = (image: Raster, light: number, more: number): Raster => { const first = brightness(light), then = contrast(more); return through(image, [(value) => then(first(value))]); };

export const DAYLIGHT = 6500;              // kelvin, at which nothing changes

// Lower is colder, as Office has it. Each of the colors gets brighter or darker by itself, by how far the light is from daylight in mireds.
export function withTemperature(image: Raster, kelvin: number): Raster {
  const colder = 1e6 / kelvin - 1e6 / DAYLIGHT;
  return through(image, [brightness(-0.0013 * colder), brightness(0.00022 * colder), brightness((colder > 0 ? 0.00225 : 0.0019) * colder)]);
}

// In the circle of hues with their lightness in the middle between the strongest and the weakest color.
export function withSaturation(image: Raster, amount: number): Raster {
  const curve: Curve = amount <= 1 ? (value) => value * amount : bent(amount, 1 / (1 + 0.7 * (amount - 1)), 1, 0.085), result = { ...image, data: new Uint8Array(image.data) }, { data } = result;
  for (let i = 0; i < data.length; i += 4) {
    const most = Math.max(data[i]!, data[i + 1]!, data[i + 2]!), least = Math.min(data[i]!, data[i + 1]!, data[i + 2]!), sum = most + least;
    if (most === least) continue;
    const full = Math.min(sum, 510 - sum), now = (most - least) / full, scale = curve(now) / now;
    for (let k = 0; k < 3; k++) data[i + k] = clamp(Math.round(sum / 2 + (data[i + k]! - sum / 2) * scale), 0, 255);
  }
  return result;
}

const SOFT = 0.694;                        // pixels that a brush for 50 % blurs by

export function withSharpness(image: Raster, amount: number): Raster {
  if (amount <= 0) return blurred(image, 2 * SOFT * -amount);
  const { data } = blurred(image, SOFT);
  return each(image, (value, k, i) => value + 1.54 * amount * (value - data[4 * i + k]! / 255));
}
