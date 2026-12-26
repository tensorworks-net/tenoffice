// The colors of newer style sheets as red, green and blue from 0 to 1, by the formulas of CSS Color 4. Browsers put colors on
// the clipboard as a page gave them, and many pages now give all of theirs as oklch(). What no screen can show is brought to the nearest.
import { fromHsl } from '../color.ts';

type Triple = readonly [number, number, number];
type Matrix = readonly [Triple, Triple, Triple];

const times = (matrix: Matrix, [a, b, c]: Triple): Triple => matrix.map(([x, y, z]) => x * a + y * b + z * c) as unknown as Triple;
const byLight = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const lightOf = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const shown = (light: Triple): Triple => light.map(byLight) as unknown as Triple;

const LMS_OF_OKLAB: Matrix = [[1, 0.3963377774, 0.2158037573], [1, -0.1055613458, -0.0638541728], [1, -0.0894841775, -1.291485548]];
const RGB_OF_LMS: Matrix = [[4.0767416621, -3.3077115913, 0.2309699292], [-1.2684380046, 2.6097574011, -0.3413193965], [-0.0041960863, -0.7034186147, 1.707614701]];
const RGB_OF_XYZ_D50: Matrix = [[3.1338561, -1.6168667, -0.4906146], [-0.9787684, 1.9161415, 0.033454], [0.0719453, -0.2289914, 1.4052427]];
const RGB_OF_P3: Matrix = [[1.2249401763, -0.2249401763, 0], [-0.0420569547, 1.0420569547, 0], [-0.0196375546, -0.0786360455, 1.0982736]];
const D50: Triple = [0.96422, 1, 0.82521];

const fromOklab = (lab: Triple): Triple => shown(times(RGB_OF_LMS, times(LMS_OF_OKLAB, lab).map((v) => v ** 3) as unknown as Triple));
function fromLab([l, a, b]: Triple): Triple {
  const y = (l + 16) / 116, back = (f: number): number => (f > 6 / 29 ? f ** 3 : (116 * f - 16) / (24389 / 27));
  return shown(times(RGB_OF_XYZ_D50, [back(y + a / 500) * D50[0], back(y) * D50[1], back(y - b / 200) * D50[2]]));
}
const fromPolar = ([l, chroma, hue]: Triple): Triple => [l, chroma * Math.cos((hue * Math.PI) / 180), chroma * Math.sin((hue * Math.PI) / 180)];
function fromHwb([hue, white, black]: Triple): Triple {
  const all = white + black, gray = white / all;
  return all >= 1 ? [gray, gray, gray] : fromHsl([hue, 1, 0.5]).map((v) => v * (1 - all) + white) as unknown as Triple;
}

// What 100% is of each number, and how the three become a color. A hue is an angle.
const ANGLE = 360;
const SPACES: Readonly<Record<string, { readonly whole: Triple; readonly toRgb: (given: Triple) => Triple }>> = {
  oklab: { whole: [1, 0.4, 0.4], toRgb: fromOklab },
  oklch: { whole: [1, 0.4, ANGLE], toRgb: (given) => fromOklab(fromPolar(given)) },
  lab: { whole: [100, 125, 125], toRgb: fromLab },
  lch: { whole: [100, 150, ANGLE], toRgb: (given) => fromLab(fromPolar(given)) },
  hwb: { whole: [ANGLE, 1, 1], toRgb: fromHwb },
  srgb: { whole: [1, 1, 1], toRgb: (given) => given },
  'srgb-linear': { whole: [1, 1, 1], toRgb: shown },
  'display-p3': { whole: [1, 1, 1], toRgb: (given) => shown(times(RGB_OF_P3, given.map(lightOf) as unknown as Triple)) },
};
const TURNS: Readonly<Record<string, number>> = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };

// 'oklch' with ['0.7', '0.1', '30deg'], or 'color' with ['srgb', '1', '0', '0'].
export function colorIn(kind: string, parts: readonly string[]): Triple | undefined {
  const [name, given] = kind === 'color' ? [parts[0], parts.slice(1, 4)] : [kind, parts.slice(0, 3)], space = name !== undefined && Object.hasOwn(SPACES, name) ? SPACES[name] : undefined;
  if (!space || given.length < 3) return undefined;
  const numbers = given.map((part, i) => {
    const [, number = '', unit = ''] = /^([+-]?[\d.]+(?:e[+-]?\d+)?)(%|[a-z]*)$/.exec(part) ?? [], value = Number(number || Number.NaN);
    return unit === '%' ? (value / 100) * space.whole[i]! : value * (unit ? (Object.hasOwn(TURNS, unit) ? TURNS[unit]! : Number.NaN) : kind === 'hwb' && i ? 0.01 : 1);
  }) as unknown as Triple;
  return numbers.every(Number.isFinite) ? space.toRgb(numbers).map((v) => Math.min(1, Math.max(0, v))) as unknown as Triple : undefined;
}
