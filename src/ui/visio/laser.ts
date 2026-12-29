// The laser pointer: where it went while it was pressed, each press a trail of its own, that is widest at its head and thins away behind
// it, and is gone a moment after it stops. Nothing of it is in the drawing. Others may point as well, whose places come from elsewhere.
import { h } from '../kit/dom.ts';

export interface LaserPoint { readonly x: number; readonly y: number; readonly at: number } // points on the page, and when
type Trail = readonly LaserPoint[];

const LIFE = 1200, WIDE = 6;               // milliseconds, pixels at the head
const COLOR = '#ef3b3b';

// What is still to be seen of trails.
export const kept = (trails: readonly Trail[], now: number): Trail[] => trails.map((points) => points.filter(({ at }) => now - at < LIFE)).filter(({ length }) => length > 0);

interface Piece { readonly from: readonly [number, number]; readonly via: readonly [number, number]; readonly to: readonly [number, number]; readonly width: number }

// One trail as curves through the middles between its places, each as wide as the trail is there: full for most of its life, and
// narrower towards its tail.
export function piecesOf(trail: Trail, now: number): Piece[] {
  const last = trail.length - 1, at = (i: number): readonly [number, number] => [trail[i]!.x, trail[i]!.y], middle = (i: number): readonly [number, number] => [(trail[i]!.x + trail[i + 1]!.x) / 2, (trail[i]!.y + trail[i + 1]!.y) / 2];
  const width = (i: number): number => WIDE * Math.sqrt(Math.max(0, 1 - (now - trail[i]!.at) / LIFE)) * (0.1 + 0.9 * (last ? i / last : 1) ** 0.6);
  if (last < 0) return [];
  if (!last) return [{ from: at(0), via: at(0), to: at(0), width: width(0) }];
  return [
    { from: at(0), via: middle(0), to: middle(0), width: width(0) },
    ...trail.slice(1, -1).map((_, i): Piece => ({ from: middle(i), via: at(i + 1), to: middle(i + 1), width: width(i + 1) })),
    { from: middle(last - 1), via: middle(last - 1), to: at(last), width: width(last) },
  ].filter((piece) => piece.width > 0.05);
}

type PlaceOf = (point: readonly [number, number]) => readonly [number, number];

export class Laser {
  readonly canvas = h('canvas', { class: 'to-laser', 'aria-hidden': 'true' });
  readonly #placeOf: PlaceOf; // of a point of the page on the canvas
  #trails: Trail[] = [];
  #frame = 0;

  constructor(placeOf: PlaceOf) { this.#placeOf = placeOf; this.canvas.hidden = true; }

  // `isNew`: the pointer was pressed there, so a trail begins.
  add(x: number, y: number, isNew = false, now = performance.now()): void {
    const last = this.#trails.at(-1), point = { x, y, at: now };
    if (isNew || !last) this.#trails.push([point]);
    else if (Math.hypot(last.at(-1)!.x - x, last.at(-1)!.y - y) > 0.2) this.#trails[this.#trails.length - 1] = [...last, point];
    this.#frame ||= requestAnimationFrame(this.#draw);
  }

  readonly #draw = (): void => {
    const now = performance.now(), { canvas } = this, { clientWidth: width = 0, clientHeight: height = 0 } = canvas.parentElement ?? {}, density = devicePixelRatio;
    this.#trails = kept(this.#trails, now);
    this.#frame = this.#trails.length ? requestAnimationFrame(this.#draw) : 0;
    canvas.hidden = !this.#trails.length;
    if (canvas.hidden) return;
    if (canvas.width !== Math.round(width * density) || canvas.height !== Math.round(height * density)) Object.assign(canvas, { width: Math.round(width * density), height: Math.round(height * density) });
    const context = canvas.getContext('2d')!;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.setTransform(density, 0, 0, density, 0, 0);
    Object.assign(context, { strokeStyle: COLOR, lineCap: 'round', lineJoin: 'round' });
    for (const trail of this.#trails) {
      for (const { from, via, to, width: wide } of piecesOf(trail, now)) {
        context.lineWidth = wide;
        context.beginPath();
        context.moveTo(...this.#placeOf(from));
        context.quadraticCurveTo(...this.#placeOf(via), ...this.#placeOf(to));
        context.stroke();
      }
    }
  };

  stop(): void { cancelAnimationFrame(this.#frame); this.canvas.remove(); }
}
