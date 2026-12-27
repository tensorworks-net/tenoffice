// What somebody meant who has drawn a line, an arrow, a rectangle, an ellipse, a triangle or a diamond by hand, in one stroke or in
// several. All measures are shares of how large it is. Whatever is none of these clearly enough stays as it was drawn.
import { distance, type Point } from '../../../geometry/path.ts';
import type { Frame } from '../../../model.ts';
import { line, shape, type NewDrawing, type NewShape } from '../../insert.ts';
import { middle } from '../../transform.ts';
import { comeBack } from './trace.ts';

type Way = readonly Point[];

const CLOSED = 0.2, OVER = 0.6;            // how near the end is to the beginning, and how much may stick out there
const NEAR = 0.032, FARTHEST = 0.12;       // how far the hand is from the shape, on average and at most
const PLACES = 128;

export function recognized(strokes: readonly Way[], look: NewShape = {}): NewDrawing | undefined {
  const ways = strokes.filter((way) => way.length > 1);
  return ways.length ? asLine(ways, look) ?? asOutline(chained(ways), look) : undefined;
}

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const lengthOf = (way: Way): number => way.reduce((sum, at, i) => (i ? sum + distance(way[i - 1]!, at) : 0), 0);
const angleOf = ([x, y]: Point): number => (Math.atan2(y, x) * 180) / Math.PI;
const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

// Strokes put end to end, always the nearest next.
function chained(ways: readonly Way[]): Way {
  const [first, ...rest] = ways.toSorted((a, b) => lengthOf(b) - lengthOf(a));
  let way = [...first!];
  while (rest.length) {
    const ends = rest.flatMap((other, i) => ([[false, way.at(-1)!, other[0]!], [true, way.at(-1)!, other.at(-1)!]] as const).map(([turned, a, b]) => ({ i, turned, away: distance(a, b) })));
    const { i, turned } = ends.reduce((best, end) => (end.away < best.away ? end : best)), [next] = rest.splice(i, 1);
    way = [...way, ...(turned ? next!.toReversed() : next!)];
  }
  return way;
}

// So many places, each as far from the next.
function evenly(ring: Way, count: number): Point[] {
  const around = [...ring, ring[0]!], step = lengthOf(around) / count, places: Point[] = [ring[0]!];
  let left = step;
  for (let i = 1; i < around.length && places.length < count; i++) {
    let from = around[i - 1]!;
    for (let long = distance(from, around[i]!); long >= left && long > 0 && places.length < count; long = distance(from, around[i]!)) {
      from = [from[0] + ((around[i]![0] - from[0]) * left) / long, from[1] + ((around[i]![1] - from[1]) * left) / long];
      places.push(from);
      left = step;
    }
    left -= distance(from, around[i]!);
  }
  return places;
}

// ---- lines and arrows ----

const BENT = 0.07;                         // how far a line is from straight, in its length
const LEVEL = 4;                           // degrees from level or upright that nobody means
const HEAD = [0.05, 0.6] as const;         // how large the head of an arrow is

function asLine(ways: readonly Way[], look: NewShape): NewDrawing | undefined {
  const [longest, ...others] = ways.toSorted((a, b) => lengthOf(b) - lengthOf(a)), way = longest!;
  // In one stroke the hand goes to the tip and then back for the head.
  const tip = way.reduce((best, at, i) => (distance(at, way[0]!) > distance(way[best]!, way[0]!) ? i : best), 0), shaft = way.slice(0, tip + 1), long = distance(way[0]!, way[tip]!);
  if (tip < 1 || !isStraight(shaft, long)) return undefined;
  const [start, end] = [shaft[0]!, shaft.at(-1)!], heads = [...others, ...(lengthOf(way.slice(tip)) > HEAD[0] * long ? [way.slice(tip)] : [])];
  const at = (one: Point, other: Point): Point[] => heads.flat().filter((place) => distance(place, one) < distance(place, other)), [before, behind] = [at(start, end), at(end, start)];
  const [isBefore, isBehind] = [isHead(before, start, end), isHead(behind, end, start)];
  if ((before.length && !isBefore) || (behind.length && !isBehind)) return undefined;
  const { fill: _, text: __, ...rest } = look, turned = leveled(start, end), arrow = isBefore && isBehind ? 'both' : isBefore ? 'start' : isBehind ? 'end' : undefined, { line: own, ...more } = rest;
  const made = line(...turned, { preset: arrow ? 'straightConnector1' : 'line', arrow, ...more });
  return own ? { ...made, line: { ...own, ...made.line } } : made;
}

function isStraight(way: Way, long: number): boolean {
  const [dx, dy] = minus(way.at(-1)!, way[0]!);
  return lengthOf(way) < 1.2 * long && way.every((at) => { const [x, y] = minus(at, way[0]!); return Math.abs(x * dy - y * dx) < BENT * long * long; });
}

// To both sides of the tip and back from it.
function isHead(places: Way, tip: Point, other: Point): boolean {
  const long = distance(tip, other), [ux, uy] = minus(other, tip).map((value) => value / long) as [number, number];
  let left = 0, right = 0;
  for (const place of places) {
    const [x, y] = minus(place, tip), back = x * ux + y * uy, aside = x * uy - y * ux;
    if (Math.hypot(x, y) > HEAD[1] * long || back < -HEAD[0] * long) return false;
    if (Math.abs(aside) < 5 * back) [left, right] = [Math.min(left, aside), Math.max(right, aside)];
  }
  return left < -HEAD[0] * long && right > HEAD[0] * long;
}

function leveled(start: Point, end: Point): [Point, Point] {
  const angle = Math.abs(angleOf(minus(end, start))), [x, y] = middle({ x: Math.min(start[0], end[0]), y: Math.min(start[1], end[1]), width: Math.abs(end[0] - start[0]), height: Math.abs(end[1] - start[1]) });
  if (Math.min(angle, 180 - angle) < LEVEL) return [[start[0], y], [end[0], y]];
  if (Math.abs(angle - 90) < LEVEL) return [[x, start[1]], [x, end[1]]];
  return [start, end];
}

// ---- outlines ----

function asOutline(way: Way, look: NewShape): NewDrawing | undefined {
  const xs = way.map(([x]) => x), ys = way.map(([, y]) => y), size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), closed = size && comeBack(way, CLOSED * size, OVER * size);
  if (!closed) return undefined;
  const places = evenly(closed, PLACES), corners = cornersOf(places, size);
  const three = asPolygon(places, corners, 3, size), four = asPolygon(places, corners, 4, size), round = asEllipse(places, size);
  // Four corners come near anything that three do, so they have to come much nearer.
  const angular = three && four ? (three.away < 1.4 * four.away + 0.004 ? three : four) : three ?? four;
  if (round && (!angular || round.away < angular.away)) return round.away < NEAR ? shape('ellipse', round.frame, look) : undefined;
  if (!angular || angular.away > NEAR || angular.farthest > FARTHEST) return undefined;
  return angular.corners.length === 3 ? triangle(angular.corners, look) : quadrangle(angular.corners, look);
}

const UPRIGHT = 12;                        // degrees that a shape may be turned without being meant to

interface Oval {
  readonly frame: Frame;
  readonly away: number;
}

// The ellipse with the same area, middle and direction: from the moments of what is inside of the outline.
function asEllipse(places: Way, size: number): Oval | undefined {
  let area = 0, mx = 0, my = 0, xx = 0, xy = 0, yy = 0;
  const [ox, oy] = places[0]!;
  for (const [i, place] of places.entries()) {
    const [ax, ay] = minus(place, [ox, oy]), [bx, by] = minus(places[(i + 1) % places.length]!, [ox, oy]), part = ax * by - bx * ay;
    area += part / 2; mx += (part * (ax + bx)) / 6; my += (part * (ay + by)) / 6;
    xx += (part * (ax * ax + ax * bx + bx * bx)) / 12; yy += (part * (ay * ay + ay * by + by * by)) / 12;
    xy += (part * (2 * ax * ay + ax * by + bx * ay + 2 * bx * by)) / 24;
  }
  if (Math.abs(area) < 0.02 * size * size) return undefined;
  const x = mx / area, y = my / area, a = xx / area - x * x, b = yy / area - y * y, c = xy / area - x * y, half = (a + b) / 2, off = Math.hypot((a - b) / 2, c);
  if (half <= off) return undefined;
  const wide = 2 * Math.sqrt(half + off), high = 2 * Math.sqrt(half - off), turned = (Math.atan2(2 * c, a - b) * 90) / Math.PI, cos = Math.cos((turned * Math.PI) / 180), sin = Math.sin((turned * Math.PI) / 180);
  const away = mean(places.map((place) => {
    const [dx, dy] = minus(place, [x + ox, y + oy]), u = dx * cos + dy * sin, v = dy * cos - dx * sin, share = Math.hypot(u / wide, v / high);
    return (Math.abs(share - 1) * Math.hypot(u, v)) / (share || 1);
  })) / size;
  const isRound = wide < 1.15 * high, isLevel = isRound || Math.abs(turned) < UPRIGHT, isTall = !isLevel && Math.abs(turned) > 90 - UPRIGHT;
  const [width, height] = isTall ? [2 * high, 2 * wide] : [2 * wide, 2 * high];
  return { away, frame: { x: x + ox - width / 2, y: y + oy - height / 2, width, height, ...(!isLevel && !isTall && { rotation: Math.round(turned) }) } };
}

interface Polygon {
  readonly corners: readonly Point[];
  readonly away: number;
  readonly farthest: number;
}

// Places where the outline bends, the sharpest last: what is left when always the one goes that is missed the least.
function cornersOf(places: Way, size: number): number[] {
  const left = places.map((_, i) => i), height = (i: number): number => {
    const a = places[left.at(i - 1)!]!, b = places[left[(i + 1) % left.length]!]!, long = distance(a, b), [x, y] = minus(places[left[i]!]!, a), [dx, dy] = minus(b, a);
    return (long ? Math.abs(x * dy - y * dx) / long : Math.hypot(x, y)) * Math.hypot(long, size / 8); // of two, the one on the longer stretch
  };
  while (left.length > 4) left.splice(left.map((_, i) => height(i)).reduce((least, value, i, all) => (value < all[least]! ? i : least), 0), 1);
  const [last] = left.map((_, i) => height(i)).map((value, i) => [value, i] as const).sort((a, b) => a[0] - b[0]);
  return [left[last![1]]!, ...left.filter((_, i) => i !== last![1])]; // the one that a triangle can do without first
}

const ENDS = 0.12;                         // of each side that is rounded by the hand

// A polygon whose sides are the lines nearest to what is between its corners.
function asPolygon(places: Way, found: readonly number[], count: number, size: number): Polygon | undefined {
  const corners = found.slice(found.length - count).sort((a, b) => a - b), sides = corners.map((from, i) => {
    const to = corners[(i + 1) % count]!, long = (to - from + places.length) % places.length, room = Math.ceil(ENDS * long);
    return nearestLine(Array.from({ length: Math.max(2, long + 1 - 2 * room) }, (_, k) => places[(from + room + k) % places.length]!));
  });
  const exact = sides.map((side, i) => meeting(sides.at(i - 1)!, side));
  if (!exact.every((at, i): at is Point => at !== undefined && distance(at, places[corners[i]!]!) < 0.2 * size)) return undefined;
  const away = places.map((place) => Math.min(...exact.map((a, i) => toSide(place, a, exact[(i + 1) % count]!))) / size);
  return { corners: exact, away: mean(away), farthest: Math.max(...away) };
}

interface Line { readonly at: Point; readonly way: Point }

function nearestLine(places: Way): Line {
  const at: Point = [mean(places.map(([x]) => x)), mean(places.map(([, y]) => y))];
  let xx = 0, xy = 0, yy = 0;
  for (const place of places) { const [x, y] = minus(place, at); xx += x * x; xy += x * y; yy += y * y; }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  return { at, way: [Math.cos(angle), Math.sin(angle)] };
}

function meeting(a: Line, b: Line): Point | undefined {
  const across = a.way[0] * b.way[1] - a.way[1] * b.way[0], [x, y] = minus(b.at, a.at), far = (x * b.way[1] - y * b.way[0]) / across;
  return Math.abs(across) > 0.17 ? [a.at[0] + a.way[0] * far, a.at[1] + a.way[1] * far] : undefined; // ten degrees
}

function toSide(place: Point, a: Point, b: Point): number {
  const [dx, dy] = minus(b, a), [x, y] = minus(place, a), share = Math.min(1, Math.max(0, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - dx * share, y - dy * share);
}

// ---- which one ----

const SQUARE = 18;                         // degrees that the corners of a rectangle may be off

function quadrangle(corners: Way, look: NewShape): NewDrawing | undefined {
  const xs = corners.map(([x]) => x).sort((a, b) => a - b), ys = corners.map(([, y]) => y).sort((a, b) => a - b), width = xs[3]! - xs[0]!, height = ys[3]! - ys[0]!, center: Point = [mean(xs), mean(ys)];
  const sides = corners.map((corner, i) => minus(corners[(i + 1) % 4]!, corner)), turns = sides.map((side, i) => Math.abs(((angleOf(side) - angleOf(sides.at(i - 1)!) + 540) % 360) - 180));
  // Its corners are in the middle of the sides of the box around it.
  const isDiamond = Math.abs(xs[2]! - xs[1]!) < 0.3 * width && Math.abs(ys[2]! - ys[1]!) < 0.3 * height && Math.abs((xs[1]! + xs[2]!) / 2 - (xs[0]! + xs[3]!) / 2) < 0.15 * width && Math.abs((ys[1]! + ys[2]!) / 2 - (ys[0]! + ys[3]!) / 2) < 0.15 * height;
  if (isDiamond) return shape('diamond', { x: xs[0]!, y: ys[0]!, width, height }, look);
  if (turns.some((turn) => Math.abs(turn - 90) > SQUARE)) return undefined;
  // How far each side is turned from the nearest of level and upright.
  const lengths = sides.map(([x, y]) => Math.hypot(x, y)), off = sides.map((side) => ((angleOf(side) + 405) % 90) - 45), angle = off.reduce((sum, value, i) => sum + value * lengths[i]!, 0) / lengths.reduce((sum, value) => sum + value, 0);
  if (Math.abs(angle) < UPRIGHT) {
    const [left, right, top, bottom] = [(xs[0]! + xs[1]!) / 2, (xs[2]! + xs[3]!) / 2, (ys[0]! + ys[1]!) / 2, (ys[2]! + ys[3]!) / 2];
    return shape('rect', { x: left, y: top, width: right - left, height: bottom - top }, look);
  }
  const isFirst = Math.abs(((angleOf(sides[0]!) - angle + 540) % 180) - 90) > 45, [one, other] = [(lengths[0]! + lengths[2]!) / 2, (lengths[1]! + lengths[3]!) / 2], [wide, high] = isFirst ? [one, other] : [other, one];
  return shape('rect', { x: center[0] - wide / 2, y: center[1] - high / 2, width: wide, height: high, rotation: Math.round(angle) }, look);
}

// On the side that is most nearly level, or else on the longest, with the tip wherever it is over that side.
function triangle(corners: Way, look: NewShape): NewDrawing | undefined {
  const sides = corners.map((a, i) => {
    const b = corners[(i + 1) % 3]!, tip = corners[(i + 2) % 3]!, [from, to] = a[0] <= b[0] ? [a, b] : [b, a], long = distance(from, to), [ux, uy] = minus(to, from).map((value) => value / long) as [number, number], [x, y] = minus(tip, from);
    return { from, long, angle: angleOf([ux, uy]), ux, uy, share: (x * ux + y * uy) / long, high: x * uy - y * ux }; // above the side
  });
  const level = sides.filter(({ angle, share }) => Math.abs(angle) < UPRIGHT && share > -0.1 && share < 1.1).sort((a, b) => Math.abs(a.angle) - Math.abs(b.angle)).at(0);
  const { from, long, angle, ux, uy, share, high } = level ?? sides.reduce((best, side) => (side.long > best.long ? side : best)), height = Math.abs(high), isBelow = high < 0;
  const center: Point = [from[0] + (ux * long) / 2 + (uy * high) / 2, from[1] + (uy * long) / 2 - (ux * high) / 2], tip = Math.min(1, Math.max(0, share));
  const frame: Frame = { x: center[0] - long / 2, y: center[1] - height / 2, width: long, height, ...(!level && { rotation: Math.round(angle) }), ...(isBelow && { flipV: true }) };
  return shape(Math.abs(tip - 0.5) < 0.08 ? { preset: 'triangle' } : { preset: 'triangle', adjust: { adj: Math.round(tip * 100_000) } }, frame, look);
}
