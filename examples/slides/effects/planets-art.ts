// The pictures for planets.ts, calculated: noise on a sphere, saved as PNG with what Node has.
import { crc32, deflateSync } from 'node:zlib';
import type { Geometry, GeometryCommand } from '@tensorworks-net/tenoffice/slides';

type Rgb = readonly [number, number, number];
type Surface = (x: number, y: number, z: number) => Rgb; // of a point on a sphere of size 1

const hash = (x: number, y: number, z: number): number => { const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return n - Math.floor(n); };
const mix = (a: number, b: number, share: number): number => a + (b - a) * share, smooth = (t: number): number => t * t * (3 - 2 * t);
function noise(x: number, y: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = smooth(x - i), v = smooth(y - j), w = smooth(z - k);
  const row = (b: number, c: number): number => mix(hash(i, b, c), hash(i + 1, b, c), u);
  return mix(mix(row(j, k), row(j + 1, k), v), mix(row(j, k + 1), row(j + 1, k + 1), v), w);
}
const cloud = (x: number, y: number, z: number, detail = 6): number => { let sum = 0, size = 0.5; for (let i = 0; i < detail; i++) { sum += noise(x, y, z) * size; size /= 2; x = x * 2 + 5; y = y * 2 + 9; z = z * 2 + 3; } return sum; };
const between = (from: number, to: number, value: number): number => smooth(Math.min(1, Math.max(0, (value - from) / (to - from))));
const blend = (a: Rgb, b: Rgb, share: number): Rgb => [mix(a[0], b[0], share), mix(a[1], b[1], share), mix(a[2], b[2], share)];
const scale = (colors: readonly Rgb[], at: number): Rgb => { const place = Math.min(0.9999, Math.max(0, at)) * (colors.length - 1), i = Math.floor(place); return blend(colors[i]!, colors[i + 1]!, place - i); };

export const SURFACES = {
  Venus: (x, y, z) => scale([[150, 88, 38], [214, 150, 72], [244, 205, 132], [252, 232, 184]], cloud(x * 1.6 + cloud(x, y * 4, z) * 2, y * 5, z * 1.6) * 1.15),
  Earth: (x, y, z) => {
    const land = cloud(x * 1.9 + 3, y * 1.9 + 1, z * 1.9), sea = blend([8, 32, 92], [24, 96, 168], between(0.3, 0.5, land)), ground = blend([44, 110, 52], [186, 158, 98], between(0.4, 0.62, cloud(x * 5, y * 5, z * 5)));
    const solid = blend(blend(sea, ground, between(0.495, 0.515, land)), [246, 250, 255], between(0.82, 0.9, Math.abs(y) + land * 0.12));
    return blend(solid, [255, 255, 255], between(0.5, 0.72, cloud(x * 2.6 + cloud(x * 3, y * 3, z * 3) * 1.4, y * 5, z * 2.6 + 7)) * 0.92);
  },
  Mars: (x, y, z) => blend(scale([[92, 36, 22], [168, 72, 38], [214, 112, 62], [236, 164, 108]], cloud(x * 2.4, y * 2.4 + 4, z * 2.4) * 1.55 - 0.28), [250, 240, 232], between(0.88, 0.93, -y + cloud(x * 6, y * 6, z * 6) * 0.08)),
  Jupiter: (x, y, z) => {
    const stirred = y + (cloud(x * 3, y * 9, z * 3) - 0.5) * 0.13, bands = scale([[176, 118, 78], [240, 222, 196], [198, 140, 96], [250, 238, 218], [160, 98, 64], [236, 210, 178]], (Math.sin(stirred * 17) + Math.sin(stirred * 31) * 0.5) / 3 + 0.5);
    return blend(bands, [192, 72, 42], between(1, 0.75, Math.hypot((x - 0.32) / 0.27, (y - 0.3) / 0.13)) * 0.9);
  },
  Neptune: (x, y, z) => blend(scale([[22, 40, 140], [44, 84, 214], [78, 132, 246]], cloud(x * 1.2, y * 7, z * 1.2) * 1.3 - 0.1), [226, 238, 255], between(0.6, 0.75, cloud(x * 2, y * 16, z * 2 + 4)) * 0.8),
} satisfies Record<string, Surface>;

export function sphere(surface: Surface, size: number): Uint8Array<ArrayBuffer> {
  const rows = new Uint8Array(size * (size * 3 + 1));
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
    const a = (column + 0.5) / size * 2 - 1, b = (row + 0.5) / size * 2 - 1, far = Math.max(1, Math.hypot(a, b)), x = a / far, y = b / far;
    rows.set(surface(x, y, Math.sqrt(Math.max(0, 1 - x * x - y * y))).map(Math.round), row * (size * 3 + 1) + 1 + column * 3);
  }
  return png(size, size, rows);
}

// `rows`: three bytes for each point, and a zero before each row.
function png(width: number, height: number, rows: Uint8Array): Uint8Array<ArrayBuffer> {
  const part = (name: string, data: Uint8Array): Buffer => { const body = Buffer.concat([Buffer.from(name), data]), ends = Buffer.alloc(8); ends.writeUInt32BE(data.length, 0); ends.writeUInt32BE(crc32(body), 4); return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]); };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2], 8);
  return Uint8Array.from(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(rows)), part('IEND', new Uint8Array())]));
}

// Many small circles as one shape.
export const stars = (seed: number, count: number): Geometry => ({ custom: { paths: [{ width: 15000, height: 5400, stroke: false, commands: Array.from({ length: count }, (_, i): GeometryCommand[] => {
  const size = Math.round(5 + hash(i, seed, 3) ** 4 * 14), x = Math.round(hash(i, seed, 1) * 14900) + size, y = Math.round(hash(i, seed, 2) * 5300);
  return [['moveTo', x - size, y], ['arcTo', size, size, 180, 360], ['close']];
}).flat() }] } });
