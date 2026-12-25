// From where a chart in three dimensions is seen. Its scene has a camera (dr3d:vpn, dr3d:vup) and is turned by a matrix
// (dr3d:transform, §10.5) of which the columns are where its own axes point to: that is `View3D`'s angles in other words.
import type { View3D } from '../chart/model.ts';
import { number, round, type Attributes } from './values.ts';

type Vector = readonly [x: number, y: number, z: number];

const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const degrees = (sine: number, cosine: number): number => round((Math.atan2(sine, cosine) * 180) / Math.PI, 1);
const vectors = (text: string | undefined): Vector[] => {
  const numbers = [...(text ?? '').matchAll(/-?[\d.]+(?:e-?\d+)?/gi)].map(([found]) => number(found) ?? 0);
  return Array.from({ length: Math.floor(numbers.length / 3) }, (_, i) => [numbers[i * 3]!, numbers[i * 3 + 1]!, numbers[i * 3 + 2]!] as const);
};

// The camera that LibreOffice gives all charts
const TOWARD: Vector = [0.416199821709347, 0.173649045905254, 0.892537795986984], UP: Vector = [-0.0733876362771618, 0.984807599917971, -0.157379306090273];

export function readView(area: Attributes, rightAngles: boolean, pie: boolean): View3D {
  if (!area['dr3d:transform'] && !area['dr3d:vpn']) return { rightAngles };
  const toward = vectors(area['dr3d:vpn'])[0] ?? [0, 0, 1], up = vectors(area['dr3d:vup'])[0] ?? [0, 1, 0], right = cross(up, toward);
  const [x = [1, 0, 0], y = [0, 1, 0], z = [0, 0, 1]] = vectors(area['dr3d:transform']?.replace('matrix', ''));
  // A pie lies in the plane of x and y, so that z is what stands up.
  if (pie) return { rotationX: degrees(dot(toward, z), dot(up, z)), rightAngles };
  const [rotationX, around] = rightAngles
    ? [degrees(-dot(up, z), dot(up, y)), degrees(dot(toward, x), dot(right, x))]
    : [degrees(dot(toward, y), dot(up, y)), degrees(-dot(right, z), dot(right, x))];
  return { rotationX, rotationY: around < 0 ? round(around + 360, 1) : around, rightAngles };
}

export function writeView({ rotationX, rotationY, rightAngles }: View3D, pie: boolean): Record<string, string> {
  const [up, around] = [rotationX ?? (pie ? 30 : 15), rotationY ?? 20].map((angle) => (angle * Math.PI) / 180) as [number, number];
  const [sinX, cosX, sinY, cosY] = [Math.sin(up), Math.cos(up), Math.sin(around), Math.cos(around)];
  const axes: readonly [Vector, Vector] = pie ? [[1, 0, 0], [0, sinX, -cosX]] : rightAngles ? [[cosY, 0, sinY], [-sinX * sinY, cosX, sinX * cosY]] : [[cosY, -sinX * sinY, cosX * sinY], [0, cosX, sinX]];
  const right = cross(UP, TOWARD), seen = ([x, y, z]: Vector): Vector => [0, 1, 2].map((i) => round(right[i]! * x + UP[i]! * y + TOWARD[i]! * z, 12)) as unknown as Vector;
  return {
    'dr3d:transform': `matrix (${[...axes, cross(...axes)].flatMap(seen).join(' ')} 0cm 0cm 0cm)`,
    'dr3d:vrp': '(22754.0383863584 13253.3437095935 31734.872606677)', 'dr3d:vpn': `(${TOWARD.join(' ')})`, 'dr3d:vup': `(${UP.join(' ')})`,
    'dr3d:projection': rightAngles ? 'parallel' : 'perspective', 'dr3d:distance': '4.2cm', 'dr3d:focal-length': '8cm', 'dr3d:shadow-slant': '0', 'dr3d:shade-mode': 'flat', 'dr3d:ambient-color': '#b3b3b3', 'dr3d:lighting-mode': 'true',
  };
}
