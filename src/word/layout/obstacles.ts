// What text has to go around, and the room it leaves. Everything here is in the coordinates of the page (or of the
// table cell that the objects stand in).
import { reachFrom } from '../../core/drawing/geometry/reach.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Painters } from '../../core/drawing/paint/load.ts';
import { transformPoint, type Matrix, type Rect } from '../../core/paint/scene.ts';
import type { Span } from '../../core/text/layout.ts';
import type { Anchor, InlineDrawing } from '../model.ts';
import { TOLERANCE } from './breaks.ts';
import { turnedRect, turnedSides, type Turn } from './turn.ts';

export interface Obstacle {
  readonly owner: object;                  // the block or embed it is there for
  readonly box: Rect;                      // with the margins kept free around it
  readonly itself?: Rect;                  // without them, if it is a drawing
  readonly wrap: 'square' | 'tight' | 'through' | 'topAndBottom';
  readonly side?: Anchor['wrapSide'];
  readonly overEmpty?: boolean;            // paragraphs with nothing in them may be under it
  readonly keepsFramesOff?: boolean;
  // instead of the box what is inside of this is kept free, or with 'tight' from its left to its right
  readonly outline?: readonly (readonly [x: number, y: number])[];
  readonly margin?: Sides;                 // to be kept free around the outline
  readonly leastBeside?: number;           // text goes beside it only where it has as much room
}

// What a drawing at `box` takes from the text around it.
export function aroundDrawing(drawing: InlineDrawing, box: Rect, wrap: Obstacle['wrap'], painters: Painters): Obstacle {
  const { wrapSide: side, wrapPolygon = wrap === 'tight' || wrap === 'through' ? ownOutline(drawing.drawing, painters) : undefined } = drawing.anchor!;
  const turn = drawing.drawing.frame?.rotation ?? 0;
  return {
    owner: drawing, wrap, itself: box, box: grown(box, keptFree(drawing)), ...(side && { side }),
    ...((wrap === 'tight' || wrap === 'through') && wrapPolygon && { outline: wrapPolygon.map((point) => turnedPoint(box, point, turn)), ...(drawing.margin && { margin: drawing.margin }) }),
  };
}

// The same as text sees it that is turned and goes around it.
export const turnedObstacle = ({ box, itself, outline, margin, ...obstacle }: Obstacle, turn: Turn, matrix: Matrix): Obstacle => ({
  ...obstacle, box: turnedRect(matrix, box), ...(itself && { itself: turnedRect(matrix, itself) }), ...(outline && { outline: outline.map(([x, y]) => transformPoint(matrix, x, y)) }), ...(margin && { margin: turnedSides(turn, margin) }),
});

// What a shape itself shows, where the file does not say what text goes around: OpenDocument has no words for that.
function ownOutline(drawing: Drawing, { drawings, presets }: Painters): Anchor['wrapPolygon'] {
  if (!drawings || drawing.type !== 'shape' || !drawing.geometry || !drawing.frame) return undefined;
  const { width, height, flipH, flipV } = drawing.frame;
  if (!(width > 0 && height > 0)) return undefined;
  const lines = drawings.resolveGeometry(drawing.geometry, width, height, presets).paths.flatMap(({ path }) => drawings.flatten(path, ROUGHLY)).filter(({ points }) => points.length > 2);
  // One line that comes back to where it began after each part encloses the same as all of them.
  const start = lines[0]?.points[0], all = lines.flatMap(({ points }) => [...points, points[0]!, start!]);
  return start && all.map(([x, y]) => [flipH ? 1 - x / width : x / width, flipV ? 1 - y / height : y / height]);
}
const ROUGHLY = 0.5;

// How far a drawing is seen beyond its box: what the file says that its line, its effects and its turn need, all of it if it says
// so (word-floats.docx F38), or else what the turn takes.
export const overhangOf = ({ overhang, drawing: { frame } }: InlineDrawing): Sides => (frame ? reachFrom(frame, overhang) : overhang) ?? NOTHING;
// And with its margins.
export function keptFree(drawing: InlineDrawing): Sides {
  const { margin = NOTHING } = drawing, { top, right, bottom, left } = overhangOf(drawing);
  return { top: margin.top + top, right: margin.right + right, bottom: margin.bottom + bottom, left: margin.left + left };
}
type Sides = NonNullable<InlineDrawing['margin']>;
const NOTHING: Sides = { top: 0, right: 0, bottom: 0, left: 0 };

export const grown = (box: Rect, by: Sides): Rect =>
  ({ x: box.x - by.left, y: box.y - by.top, width: box.width + by.left + by.right, height: box.height + by.top + by.bottom });

// Where a point of a drawing is, given in parts of its size, if the drawing is turned about its middle.
function turnedPoint({ x, y, width, height }: Rect, [across, down]: readonly [number, number], degrees: number): readonly [number, number] {
  const angle = (degrees * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const right = (across - 0.5) * width, below = (down - 0.5) * height;
  return [x + width / 2 + right * cos - below * sin, y + height / 2 + right * sin + below * cos];
}

// The obstacles of one page. They are found as the text is laid out, some of them only when it has gone past the place
// they take: then the page is laid out again with those known from the start.
export class Obstacles {
  readonly #fixed: readonly Obstacle[];    // those of the header, which are there before any text
  readonly #known = new Map<object, Obstacle>(); // from earlier attempts, by owner
  readonly #elsewhere = new Set<object>(); // owners that turned out to belong on the next page
  readonly #isOver: boolean;               // the text does not go around anything here, but over it
  #found: Obstacle[] = [];                 // in this attempt
  #text: Rect[] = [];                      // earlier columns, where there is text already
  #attempts = 0;
  #keepsFramesOff: boolean;
  #blamed: object | undefined;             // the owner because of which the last attempt was given up

  constructor(fixed: readonly Obstacle[] = [], isOver = false) {
    this.#fixed = fixed;
    this.#keepsFramesOff = fixed.some((obstacle) => obstacle.keepsFramesOff);
    this.#isOver = isOver;
  }

  get count(): number { return this.#found.length; }
  get empty(): boolean { return !this.#fixed.length && !this.#known.size && !this.#found.length; }
  get found(): readonly Obstacle[] { return this.#found; }
  back(count: number): void { this.#found.length = count; }
  settle(area: Rect): void { this.#text.push(area); }

  again(): void {
    this.#found = [];
    this.#text = [];
    this.#attempts++;
  }

  // False if text has been placed as if this were not there. Then everything is to begin again.
  add(obstacle: Obstacle, text: Rect): boolean {
    if (obstacle.keepsFramesOff) this.#keepsFramesOff = true;
    const known = this.#known.get(obstacle.owner), placed = [...this.#text, text];
    const settled = this.#isOver || this.#attempts > MOST_ATTEMPTS || (known ? sameBox(known.box, obstacle.box)
      : !placed.some((area) => overlaps(obstacle.box, area)));
    if (settled) this.#found.push(obstacle);
    else {
      this.#known.set(obstacle.owner, obstacle);
      this.#blamed = obstacle.owner;
    }
    return settled;
  }

  // Where a drawing stays although the paragraph it is anchored in is lower now, because the lines above that made way for the
  // drawing itself (word-floats2.docx G4).
  stays(owner: object): Rect | undefined { return this.#blamed === owner ? this.#known.get(owner)?.itself : undefined; }

  // Whether text went around something whose anchor has moved to the next page because of that. Then the page is to be
  // laid out once more, without it and without the paragraph it is anchored in.
  dismiss(): boolean {
    const here = new Set(this.#found.map((obstacle) => obstacle.owner));
    const gone = [...this.#known.keys()].filter((owner) => !here.has(owner));
    for (const owner of gone) {
      this.#known.delete(owner);
      this.#elsewhere.add(owner);
    }
    return gone.length > 0;
  }
  unwanted(floats: readonly { readonly drawing: object }[]): boolean {
    return floats.some(({ drawing }) => this.#elsewhere.has(drawing));
  }

  get #inForce(): readonly Obstacle[] {
    if (!this.#known.size) return this.#fixed.length ? [...this.#fixed, ...this.#found] : this.#found;
    const found = new Set(this.#found.map((obstacle) => obstacle.owner));
    return [...this.#fixed, ...this.#found, ...[...this.#known.values()].filter((obstacle) => !found.has(obstacle.owner))];
  }

  get #beside(): readonly Obstacle[] { return this.#isOver ? [] : this.#inForce; }

  near(x: number, width: number, top: number, height: number): boolean {
    return this.#beside.some(({ box }) => overlaps(box, { x, y: top, width, height }));
  }

  reachBelow(y: number): boolean { return this.#beside.some(({ box }) => bottomOf(box) > y + TOLERANCE); }

  // Gaps under `narrowest` are left empty. Paragraphs with nothing in them make do with less.
  free(x: number, width: number, top: number, height: number, narrowest: number, empty = false): ReturnType<typeof freeSpans> {
    return empty ? freeSpans(this.#beside.filter(({ overEmpty }) => !overEmpty), x, width, top, height, Math.min(narrowest, NARROWEST_EMPTY))
      : freeSpans(this.#beside, x, width, top, height, narrowest);
  }

  // Where a line has to begin that is to have nothing beside it on one side or both.
  below(side: 'left' | 'right' | 'all', x: number, width: number, top: number): number {
    const middle = x + width / 2;
    return this.#beside.map(({ box }) => box).filter((box) => overlaps(box, { x, y: top, width, height: 1 })
      && (side === 'all' || (side === 'left') === (box.x + box.width / 2 < middle)))
      .reduce((lowest, box) => Math.max(lowest, bottomOf(box)), top);
  }

  // Where the next of them ends, for something that did not fit beside them.
  nextBelow(x: number, width: number, top: number): number | undefined {
    const bottoms = this.#beside.filter(({ box }) => overlaps(box, { x, y: top, width, height: 1 })).map(({ box }) => bottomOf(box));
    return bottoms.length ? Math.min(...bottoms) : undefined;
  }

  // A place for a box where it covers nothing of others: further down, if it has to be.
  clearOf(box: Rect, owner: object): Rect { return clearOf(box, this.#inForce.filter((other) => other.owner !== owner)); }
  // A place for a drawing that may not cover others: at the same height, to the right of what is there already or, if it is aligned
  // to the right, to the left of it. They touch, whatever margins text keeps (word-stops-drawings.docx DR2, word-floats2.docx G3).
  // That it goes below them where there is no room on the page is a guess.
  besideOthers(box: Rect, owner: object, page: Rect, toLeft: boolean, mayOverlap = false): Rect {
    // In RTF either of two frames can forbid the overlap.
    if (mayOverlap && !this.#keepsFramesOff) return box;
    const before = [...this.#fixed, ...this.#found].filter((other) => !mayOverlap || other.keepsFramesOff);
    const others = before.map(({ itself, box: whole }) => itself ?? whole);
    let beside = box;
    for (let steps = others.length; steps >= 0; steps--) {
      const other = others.find((one) => overlaps(beside, one));
      if (!other) return beside;
      beside = { ...beside, x: toLeft ? other.x - box.width : other.x + other.width };
      if (beside.x < page.x || beside.x + box.width > page.x + page.width) break;
    }
    return mayOverlap ? clearOf(box, before) : this.clearOf(box, owner);
  }
  // The same as `clearOf`, but only of those that come before it in the text.
  clearOfEarlier(box: Rect): Rect { return clearOf(box, this.#found); }
}

function clearOf(box: Rect, others: readonly Obstacle[]): Rect {
  let clear = box;
  for (const other of others.toSorted((a, b) => a.box.y - b.box.y)) if (overlaps(clear, other.box)) clear = { ...clear, y: bottomOf(other.box) };
  return clear;
}

const MOST_ATTEMPTS = 6;

const sameBox = (a: Rect, b: Rect): boolean => Math.abs(a.x - b.x) < 0.1 && Math.abs(a.y - b.y) < 0.1
  && Math.abs(a.width - b.width) < 0.1 && Math.abs(a.height - b.height) < 0.1;
export const overlaps = (a: Rect, b: Rect): boolean => overlapsVertically(a, b.y, b.height) && a.x < b.x + b.width - 0.01
  && a.x + a.width > b.x + 0.01;

const NARROWEST_EMPTY = 18;
const MOST_STEPS = 1000;                   // down along an outline, however high it is

const bottomOf = (box: Rect): number => box.y + box.height;

// The stretches between `x` and `x + width` that are free from `top` to `top + height`, and where to look next if there is
// none, or if what is to go there is too wide for them.
function freeSpans(obstacles: readonly Obstacle[], x: number, width: number, top: number, height: number,
  narrowest: number): { spans: readonly Span[]; next?: number } {
  let spans: Span[] = [{ x, width }];
  let next = Infinity, least = narrowest;
  for (const obstacle of obstacles) {
    if (!overlapsVertically(obstacle.box, top, height)) continue;
    const taken = takenBy(obstacle, x, width, top, height);
    if (!taken.length) continue;
    least = Math.max(least, obstacle.leastBeside ?? 0);
    next = Math.min(next, bottomOf(obstacle.box), obstacle.outline ? top + Math.max(1, obstacle.box.height / MOST_STEPS) : Infinity); // an outline may leave more room there
    for (const stretch of taken) spans = spans.flatMap((span) => without(span, stretch));
  }
  const wide = spans.filter((span) => span.width >= Math.min(least, width) - 0.01);
  return next === Infinity ? { spans: [{ x, width }] } : { spans: wide, next };
}

const overlapsVertically = (box: Rect, top: number, height: number): boolean => box.y < top + height - 0.01
  && bottomOf(box) > top + 0.01;

type Stretch = readonly [from: number, to: number];

function takenBy(obstacle: Obstacle, x: number, width: number, top: number, height: number): readonly Stretch[] {
  const right = x + width, { box, wrap, outline, margin = NOTHING } = obstacle;
  if (wrap === 'topAndBottom') return box.x + box.width > x && box.x < right ? [[x, right]] : [];
  // Word keeps the margins free around an outline too, on all sides (word-floats.docx F23, F24).
  const parts: readonly Stretch[] = !outline ? [[box.x, box.x + box.width]]
    : crossed(outline, top - margin.bottom, top + height + margin.top).map(([start, end]) => [start - margin.left, end + margin.right]);
  if (!parts.length) return parts;
  const from = Math.min(...parts.map(([start]) => start)), to = Math.max(...parts.map(([, end]) => end));
  if (to <= x || from >= right) return [];
  const side = obstacle.side === 'largest' ? (from - x >= right - to ? 'left' : 'right') : obstacle.side;
  if (wrap === 'through' && (!side || side === 'both')) return parts;
  return [[side === 'right' ? -Infinity : from, side === 'left' ? Infinity : to]];
}

function without(span: Span, [from, to]: readonly [number, number]): Span[] {
  const end = span.x + span.width;
  if (to <= span.x || from >= end) return [span];
  const parts: Span[] = [];
  if (from > span.x) parts.push({ x: span.x, width: from - span.x });
  if (to < end) parts.push({ x: to, width: end - to });
  return parts;
}

// Where a polygon is between two heights, looked at from above: a stretch for each part of it, which may overlap. Between
// two corners that follow each other in height its sides are straight, and what is inside is between the first and second,
// the third and fourth…
function crossed(outline: NonNullable<Obstacle['outline']>, top: number, bottom: number): readonly Stretch[] {
  const sides = outline.map((from, i) => [from, outline[(i + 1) % outline.length]!] as const).filter(([a, b]) => a[1] !== b[1]);
  const heights = [top, ...outline.map(([, y]) => y).filter((y) => y > top && y < bottom).sort((a, b) => a - b), bottom];
  const found: Stretch[] = [];
  for (const [i, low] of heights.slice(0, -1).entries()) {
    const high = heights[i + 1]!, middle = (low + high) / 2;
    if (high <= low) continue;
    const at = ([[fromX, fromY], [toX, toY]]: (typeof sides)[number], y: number): number =>
      fromX + ((y - fromY) / (toY - fromY)) * (toX - fromX);
    const here = sides.filter(([a, b]) => (a[1] < middle) !== (b[1] < middle)).sort((a, b) => at(a, middle) - at(b, middle));
    for (let k = 0; k + 1 < here.length; k += 2) {
      const one = here[k]!, other = here[k + 1]!;
      found.push([Math.min(at(one, low), at(one, high)), Math.max(at(other, low), at(other, high))]);
    }
  }
  return found;
}
