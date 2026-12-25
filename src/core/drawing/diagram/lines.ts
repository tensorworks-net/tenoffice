// What stands between the boxes of a diagram: arrows in the space between two of them, and lines from one to the other.
// Placed last, in the coordinates of the diagram.
import { entryOf } from '../../entries.ts';
import { pointBounds } from '../../paint/bounds.ts';
import type { CustomGeometry, Frame, GeometryCommand, Line } from '../model.ts';
import { isMoved, type Box } from './boxes.ts';
import { constrain, valueOf, within } from './constraints.ts';
import { isNode } from './place.ts';
import { isTree } from './tree.ts';

export interface Connection {
  readonly frame: Frame;
  readonly geometry?: CustomGeometry;      // of a line; an arrow's comes from `arrow`
  readonly arrow?: { readonly preset: string; readonly adjust?: Readonly<Record<string, number>> };
  readonly ends?: Pick<Line, 'head' | 'tail'>;
}

type Point = readonly [x: number, y: number];

// How long the way of a connection is, unless it is to be as long as others.
export function lengthBetween(box: Box): number | undefined {
  const ends = placesOf(box);
  return ends && Math.hypot(ends[1].at[0] - ends[0].at[0], ends[1].at[1] - ends[0].at[1]);
}

function placesOf(box: Box): readonly [End, End] | undefined {
  const { dim, begPts = 'auto', endPts = 'auto' } = box.parameters, ends = endsOf(box), sides = dim === '1D' && !hasCenter(box.parent);
  return ends && nearest(pointsOf(ends[0], ends[1], begPts, sides), pointsOf(ends[1], ends[0], endPts, sides));
}

// A circle around its first box: lines go from that to each of the others, like spokes.
const hasCenter = (box: Box | undefined): boolean => box?.algorithm === 'cycle' && box.parameters['ctrShpMap'] === 'fNode';

export function connect(box: Box): Connection | undefined {
  const { dim = '2D', begSty = 'noArr', endSty = 'arr', connRout = 'stra', bendPt = 'def', begPts, endPts } = box.parameters, places = placesOf(box);
  if (!places) return undefined;
  if (isRound(connRout) && box.parent) {
    // The circle on which the boxes stand is known only now, and what goes by it.
    constrain(box.parent, ({ type, of, from }) => (type === 'diam' || from?.type === 'diam') && of.who !== 'self');
    constrain(box, ({ type, from }) => type === 'diam' || (from !== undefined && from.type.startsWith('user')));
  }
  // Those that are to be alike are as long as the shortest, in the middle of the way.
  const [start, end] = places, whole = Math.hypot(end.at[0] - start.at[0], end.at[1] - start.at[1]), apart = Math.min(whole, box.limits.get('connDist') ?? Infinity);
  box.values.set('connDist', apart);
  box.sayers.set('connDist', box);
  constrain(box, ({ type, from }) => type !== 'connDist' && (from?.type === 'connDist' || !box.values.has(type) || from !== undefined));
  const before = box.values.get('begPad') ?? apart * PADDING[0], after = box.values.get('endPad') ?? apart * PADDING[1], long = Math.max(0, apart - before - after);
  if (apart < 1e-6) return undefined;
  const along: Point = [(end.at[0] - start.at[0]) / whole, (end.at[1] - start.at[1]) / whole], skipped = (whole - apart) / 2;
  const at = (distance: number): Point => [start.at[0] + along[0] * (distance + skipped), start.at[1] + along[1] * (distance + skipped)];

  // Down a column, how wide the arrow is is its width.
  const isColumn = /^from[TB]$/.test(box.parent?.parameters['linDir'] ?? '') || box.parent?.parameters['flowDir'] === 'col';
  const height = valueOf(box, isColumn ? 'w' : 'h') ?? long, stem = box.values.get('stemThick') ?? 0.6 * height, head = box.values.get('wArH') ?? 0.5 * height;
  const isLine = dim === '1D' || (begSty !== 'arr' && endSty !== 'arr'), lineEnds = { ...(begSty === 'arr' && ARROW.head), ...(endSty === 'arr' && ARROW.tail) };

  if (isRound(connRout)) {
    const diameter = box.values.get('diam') ?? 0, isLong = connRout === 'longCurve', isRadial = begPts === 'radial' && endPts === 'radial';
    const arc = isRadial ? arcAround(endsOf(box)!, diameter, before, after, isLong) : arcBetween(start.at, end.at, diameter, before, after, isLong);
    if (arc) return isLine ? { ...curvedLine(arc), ends: lineEnds } : curvedArrow(arc, stem, head, box.values.get('hArH') ?? height);
  }
  if (dim !== '1D') {
    const [x, y] = at(before + long / 2), angle = (Math.atan2(along[1], along[0]) * 180) / Math.PI;
    const preset = begSty === 'arr' && endSty === 'arr' ? 'leftRightArrow' : begSty === 'arr' ? 'leftArrow' : endSty === 'arr' ? 'rightArrow' : 'rect';
    return {
      frame: { x: x - long / 2, y: y - height / 2, width: long, height, ...(Math.abs(angle) > 0.01 && { rotation: (angle + 360) % 360 }) },
      arrow: { preset, ...(!isLine && height && { adjust: { adj1: (stem / height) * 100000, adj2: (head / height) * 100000 } }) },
    };
  }
  const path = connRout === 'bend' ? bent(start, end, bendPt, box.values.get('bendDist')) : [at(before), at(apart - after)];
  const frame = pointBounds(path), { x, y } = frame;
  const commands = path.map(([px, py], i): GeometryCommand => [i ? 'lineTo' : 'moveTo', (px - x) * EMU, (py - y) * EMU]);
  return { frame, geometry: { paths: [{ fill: 'none', commands }] }, ends: lineEnds };
}

const isRound = (route = ''): boolean => /curve$/i.test(route);
const ARROW = { head: { head: { type: 'arrow' } }, tail: { tail: { type: 'arrow' } } } as const;
const EMU = 12700;
const PADDING = [0.25, 0.22] as const;     // of the way between the boxes, at either end, unless the definition says

// ---- which boxes ----

const rootOf = (box: Box): Box => (box.algorithm === 'hierRoot' ? box.children.find((one) => !isTree(one) && one.algorithm !== 'conn') ?? box : box);
// When somebody moved what is in a box, lines to that go with it.
const follow = (box: Box): Box => (box.algorithm === 'composite' ? box.children.find(isMoved) ?? box : box);

function endsOf(box: Box): readonly [Box, Box] | undefined {
  const { parent, parameters: { srcNode, dstNode, begPts, endPts, connRout } } = box;
  if (!parent) return undefined;
  const { children } = parent, here = children.indexOf(box), next = children.slice(here + 1).find(isNode) ?? children.find(isNode);
  const inside = (one: Box | undefined, name: string | undefined): Box | undefined =>
    (one && name ? [one, ...within(one)].find((inner) => inner.name === name) : undefined);
  const to = inside(next, dstNode) ?? (dstNode ? named(parent, dstNode) : undefined) ?? (next && rootOf(next));
  // The line to a group of a tree comes from the box above, and not from another that has the wanted name.
  const above = parent.algorithm === 'hierChild' && parent.parent ? rootOf(parent.parent) : undefined;
  const before = hasCenter(parent) && box.parameters['dim'] === '1D' ? children.find(isNode) : children.slice(0, here).findLast(isNode) ?? children.findLast(isNode);
  const from = above ? inside(above, srcNode) ?? above : inside(before, srcNode) ?? (srcNode ? named(parent, srcNode) : undefined) ?? before;
  // An arc may go around from one side of a box to its other side.
  return from && to && (from !== to || (isRound(connRout) && begPts !== endPts)) ? [follow(from), follow(to)] : undefined;
}

// The nearest box of this name, looking further and further around. None if there are several: each belongs to another box of the row.
function named(from: Box, name: string): Box | undefined {
  for (let at: Box | undefined = from; at; at = at.parent) {
    if (at.name === name) return at;
    const [one, another] = [...within(at)].filter((inner) => inner.name === name);
    if (one) return another ? undefined : one;
  }
  return undefined;
}

// ---- where on them ----

interface End { readonly at: Point; readonly away: Point } // and which way a line leaves there

const PLACES: Readonly<Record<string, readonly [x: number, y: number]>> = {
  tCtr: [0.5, 0], bCtr: [0.5, 1], midL: [0, 0.5], midR: [1, 0.5], ctr: [0.5, 0.5], tL: [0, 0], tR: [1, 0], bL: [0, 1], bR: [1, 1],
};

function pointsOf(box: Box, other: Box, places: string, sides: boolean): readonly End[] {
  const { x, y, width, height } = box;
  return places.trim().split(/\s+/).flatMap((place): readonly End[] => {
    const known = entryOf(PLACES, place);
    if (known) return [endAt(box, known)];
    if (place === 'auto' && sides) return ['tCtr', 'bCtr', 'midL', 'midR'].map((name) => endAt(box, entryOf(PLACES, name)!));
    // On the outline, on the way to the middle of the other.
    const dx = other.x + other.width / 2 - x - width / 2, dy = other.y + other.height / 2 - y - height / 2, long = Math.hypot(dx, dy) || 1;
    const round = box.shape?.attributes['type'] === 'ellipse' || [...within(box)].some((one) => one.shape?.attributes['type'] === 'ellipse' && one.width === width);
    const right = dx / (width / 2 || 1), down = dy / (height / 2 || 1);
    const by = 1 / Math.max(1e-9, round ? Math.hypot(right, down) : Math.max(Math.abs(right), Math.abs(down)));
    return [{ at: [x + width / 2 + dx * by, y + height / 2 + dy * by], away: [dx / long, dy / long] }];
  });
}

const endAt = ({ x, y, width, height }: Box, [across, down]: readonly [number, number]): End =>
  ({ at: [x + width * across, y + height * down], away: down === 0 ? [0, -1] : down === 1 ? [0, 1] : across === 0 ? [-1, 0] : across === 1 ? [1, 0] : [0, 0] });

function nearest(starts: readonly End[], ends: readonly End[]): readonly [End, End] {
  let best: readonly [End, End] = [starts[0]!, ends[0]!], least = Infinity;
  for (const start of starts) for (const end of ends) {
    const apart = Math.hypot(start.at[0] - end.at[0], start.at[1] - end.at[1]);
    if (apart < least - 1e-6) { least = apart; best = [start, end]; }
  }
  return best;
}

// ---- the way there ----

// With right angles: straight on, and across where the bend is to be.
function bent({ at: [x1, y1], away: [, down] }: End, { at: [x2, y2], away: [across2] }: End, place: string, distance: number | undefined): readonly Point[] {
  const upright = down !== 0, level = across2 !== 0;
  if (upright === level) return upright ? [[x1, y1], [x1, y2], [x2, y2]] : [[x1, y1], [x2, y1], [x2, y2]];
  const [from, to] = upright ? [y1, y2] : [x1, x2], way = Math.sign(to - from), by = distance ?? Math.abs(to - from) / 2;
  const turn = place === 'end' ? to - way * by : place === 'beg' ? from + way * by : (from + to) / 2;
  return upright ? [[x1, y1], [x1, turn], [x2, turn], [x2, y2]] : [[x1, y1], [turn, y1], [turn, y2], [x2, y2]];
}

// Along a circle of this diameter. Its middle is on the right of the way from one point to the other, or on the left if it is
// negative: the short way around it is clockwise then, and the long one the other way round. In degrees from the right.
interface Arc { readonly x: number; readonly y: number; readonly radius: number; readonly start: number; readonly swing: number }

function arcBetween([x1, y1]: Point, [x2, y2]: Point, diameter: number, before: number, after: number, isLong: boolean): Arc | undefined {
  const apart = Math.hypot(x2 - x1, y2 - y1), radius = Math.max(Math.abs(diameter), apart) / 2, side = Math.sign(diameter), way = isLong ? -side : side;
  if (!side) return undefined;
  const aside = (side * Math.sqrt(radius ** 2 - (apart / 2) ** 2)) / apart;
  const x = (x1 + x2) / 2 - (y2 - y1) * aside, y = (y1 + y2) / 2 + (x2 - x1) * aside;
  const short = 2 * Math.asin(Math.min(1, apart / 2 / radius)), swing = (isLong ? 2 * Math.PI - short : short) - (before + after) / radius;
  return { x, y, radius, start: degrees(Math.atan2(y1 - y, x1 - x) + (way * before) / radius), swing: way * degrees(Math.max(0, swing)) };
}

// The same on the circle through the middles of two boxes, from where it leaves the one to where it comes to the other.
function arcAround([from, to]: readonly [Box, Box], diameter: number, before: number, after: number, isLong: boolean): Arc | undefined {
  const [first, last] = [middleOf(from), middleOf(to)], whole = arcBetween(first, last, diameter, 0, 0, isLong);
  if (!whole) return undefined;
  const { x, y, radius } = whole, start = (whole.start * Math.PI) / 180, swing = (whole.swing * Math.PI) / 180;
  const leaves = (box: Box, angle: number, onward: number): number => {
    let [low, high] = [0, onward / 2];
    for (let i = 0; i < 20; i++) {
      const by = (low + high) / 2;
      if (isInside(box, [x + radius * Math.cos(angle + by), y + radius * Math.sin(angle + by)])) low = by; else high = by;
    }
    return Math.abs(low) * radius;
  };
  return arcBetween(first, last, diameter, before + leaves(from, start, swing), after + leaves(to, start + swing, -swing), isLong);
}

const middleOf = ({ x, y, width, height }: Box): Point => [x + width / 2, y + height / 2];

function isInside(box: Box, [x, y]: Point): boolean {
  const [left, top] = middleOf(box), across = (2 * Math.abs(x - left)) / box.width, down = (2 * Math.abs(y - top)) / box.height;
  return (box.shape?.attributes['type'] === 'ellipse' ? Math.hypot(across, down) : Math.max(across, down)) < 1;
}

const degrees = (angle: number): number => (angle * 180) / Math.PI;

function curvedLine({ x, y, radius, start, swing }: Arc): Connection {
  const from = (start * Math.PI) / 180, size = radius * EMU;
  const commands: readonly GeometryCommand[] = [
    ['moveTo', size * (1 + Math.cos(from)), size * (1 + Math.sin(from))],
    ['arcTo', size, size, start * 60000, swing * 60000],
  ];
  return { frame: { x: x - radius, y: y - radius, width: 2 * radius, height: 2 * radius }, geometry: { paths: [{ fill: 'none', commands }] } };
}

function curvedArrow({ x, y, radius, start, swing }: Arc, stem: number, head: number, height: number): Connection {
  // A little wider than its width says, as PowerPoint draws them.
  const half = radius + 0.65 * height, tip = Math.sign(swing) * Math.min(Math.abs(swing), degrees(head / radius));
  const angle = (value: number): number => (((value % 360) + 360) % 360) * 60000, share = (length: number): number => (length / (2 * half)) * 100000;
  const adjust = { adj1: share(stem), adj2: Math.abs(tip) * 60000, adj3: angle(start + swing - tip), adj4: angle(start), adj5: share(height - stem / 2) };
  return {
    frame: { x: x - half, y: y - half, width: 2 * half, height: 2 * half },
    arrow: { preset: swing < 0 ? 'leftCircularArrow' : 'circularArrow', adjust },
  };
}
