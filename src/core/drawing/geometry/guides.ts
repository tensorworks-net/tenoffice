// Guides, the formulas by which a shape's outline follows its size and adjustments (§20.1.9.11): '*/ w adj 100000'. They
// count in EMU and in 60,000ths of a degree.
import { entryOf } from '../../entries.ts';
import type { Coordinate, CustomGeometry } from '../model.ts';
import { emu } from '../../units.ts';

const ANGLE = Math.PI / 10_800_000;

export const OPERATIONS = {
  val: (x) => x,
  '*/': (x, y, z) => (z ? (x * y) / z : 0),
  '+-': (x, y, z) => x + y - z,
  '+/': (x, y, z) => (z ? (x + y) / z : 0),
  '?:': (x, y, z) => (x > 0 ? y : z),
  abs: Math.abs,
  sqrt: (x) => Math.sqrt(Math.max(0, x)),
  max: (x, y) => Math.max(x, y),
  min: (x, y) => Math.min(x, y),
  mod: (x, y, z) => Math.hypot(x, y, z),
  pin: (low, x, high) => (x < low ? low : x > high ? high : x),
  sin: (x, angle) => x * Math.sin(angle * ANGLE),
  cos: (x, angle) => x * Math.cos(angle * ANGLE),
  tan: (x, angle) => x * Math.tan(angle * ANGLE),
  at2: (x, y) => Math.atan2(y, x) / ANGLE,
  cat2: (x, y, z) => x * Math.cos(Math.atan2(z, y)),
  sat2: (x, y, z) => x * Math.sin(Math.atan2(z, y)),
} satisfies Readonly<Record<string, Guide['formula']>>;
export type Operation = keyof typeof OPERATIONS;

interface Guide {
  readonly name: string;
  readonly formula: (x: number, y: number, z: number) => number;
  readonly operands: readonly Coordinate[];
}

const compiled = new WeakMap<object, readonly Guide[]>();

function compile(guides: NonNullable<CustomGeometry['guides']>): readonly Guide[] {
  let result = compiled.get(guides);
  if (!result) {
    result = guides.map(([name, text]) => {
      const [operator = '', ...operands] = text.trim().split(/\s+/);
      return { name, formula: entryOf<Guide['formula']>(OPERATIONS, operator) ?? (() => 0), operands: operands.map((operand) => (Number.isNaN(Number(operand)) ? operand : Number(operand))) };
    });
    compiled.set(guides, result);
  }
  return result;
}

const FIXED: Readonly<Record<string, number>> = {
  cd2: 10_800_000, cd4: 5_400_000, cd8: 2_700_000, '3cd4': 16_200_000, '3cd8': 8_100_000, '5cd8': 13_500_000, '7cd8': 18_900_000,
};

// The value of every guide and adjustment of a geometry at a size in points, and of whatever else a coordinate may be.
export class Guides {
  readonly values = new Map<string, number>();

  constructor(geometry: Pick<CustomGeometry, 'adjust' | 'guides'>, width: number, height: number) {
    const w = width / emu(1), h = height / emu(1);
    for (const [name, value] of Object.entries({
      ...FIXED, l: 0, t: 0, r: w, b: h, w, h, hc: w / 2, vc: h / 2, ss: Math.min(w, h), ls: Math.max(w, h), ...geometry.adjust,
    })) this.values.set(name, value);
    if (geometry.guides) {
      for (const { name, formula, operands: [x = 0, y = 0, z = 0] } of compile(geometry.guides)) this.values.set(name, formula(this.get(x), this.get(y), this.get(z)));
    }
  }

  get(coordinate: Coordinate): number {
    if (typeof coordinate === 'number') return coordinate;
    const value = this.values.get(coordinate);
    if (value !== undefined) return value;
    const part = /^(w|h|ss)d(\d+)$/.exec(coordinate); // wd2, a half of the width
    return part ? this.values.get(part[1]!)! / Number(part[2]) : 0;
  }
}
