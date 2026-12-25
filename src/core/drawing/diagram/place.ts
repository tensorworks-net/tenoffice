// Where the boxes in a box go: one function for each algorithm of ECMA-376 part 1, 21.4.7.1. Each finds how far its
// boxes have to be made smaller to have room, does that, and places them in the coordinates of the box around them.
import { entryOf } from '../../entries.ts';
import { asLaidOut, changed, leaderOf, type Box } from './boxes.ts';
import { lengthOf, scaleValues, valueOf, within } from './constraints.ts';

// How far the boxes went over what there is, if they did: 0.5 for twice too large.
export type Overflow = number;

export function place(box: Box): Overflow {
  return (entryOf(ALGORITHMS, box.algorithm) ?? composite)(box);
}

const ALGORITHMS: Readonly<Record<string, (box: Box) => Overflow>> = {
  composite: (box) => composite(box), lin: (box) => linear(box), snake: (box) => snake(box), cycle: (box) => cycle(box), pyra: (box) => pyramid(box),
};

const number = (value: string | undefined, otherwise: number): number => (value !== undefined && Number.isFinite(Number(value)) ? Number(value) : otherwise);
const get = ({ values }: Box, type: string): number => values.get(type) ?? 0;

// Makes a box smaller, and what is in it with it.
export function shrink(box: Box, by: number): void {
  if (by === 1) return;
  for (const one of [box, ...within(box)]) {
    scaleValues(one, by);
    one.shrunk *= by;
    one.width *= by;
    one.height *= by;
    if (one.fitted) one.fitted = { w: one.fitted.w * by, h: one.fitted.h * by };
    if (one.inner) one.inner = { width: one.inner.width * by, height: one.inner.height * by };
  }
}

// 0 at the start, 0.5 in the middle, 1 at the end of the room that is left.
const SHARE: Readonly<Record<string, number>> = { l: 0, t: 0, ctr: 0.5, mid: 0.5, none: 0.5, r: 1, b: 1 };
const share = (name: string | undefined): number => entryOf(SHARE, name ?? 'ctr') ?? 0.5;

// Moves all boxes together to where they are wanted.
function align({ width, height, parameters: { horzAlign, vertAlign } }: Box, boxes: readonly Box[], edges: readonly Edges[] = boxes): void {
  if (!edges.length) return;
  const { left, top, right, bottom } = bounds(edges);
  const x = horzAlign === 'none' ? 0 : share(horzAlign) * (width - (right - left)) - left, y = share(vertAlign) * (height - (bottom - top)) - top;
  for (const one of boxes) { one.x += x; one.y += y; }
}

type Edges = Pick<Box, 'x' | 'y' | 'width' | 'height'>;
export function bounds(boxes: readonly Edges[]): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y, width, height } of boxes) {
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x + width); bottom = Math.max(bottom, y + height);
  }
  return { left, top, right, bottom };
}

// One without a shape only keeps others apart.
export const isSpace = ({ algorithm, shape }: Box): boolean => algorithm === 'sp' && !shape?.attributes['type'];
export const isNode = (box: Box): boolean => !isSpace(box) && box.algorithm !== 'conn' && !(box.algorithm === 'sp' && /Trans$/.test(box.point.type));

// ---- where the constraints say ----

function composite(box: Box): Overflow {
  for (const one of box.children) Object.assign(one, placeOf(one));
  for (const one of box.children) if (one.algorithm === 'sp') stretch(one, leaderOf(one));
  // Circles and rows count by where their boxes are, not by the room they have, and without any not at all.
  align(box, box.children, box.children.flatMap((one) => (one.algorithm !== 'cycle' && one.algorithm !== 'lin' ? [one] : one.children.some(isPlaced) ? [around(one)] : [])));
  return 1;
}

// A place where lines begin that is as large as a part of a box becomes larger with it.
function stretch(box: Box, leader: Box | undefined): void {
  if (!leader || !box.parent!.constraints.some(({ of, from }) => of.name === box.name && from?.name === leader.name)) return;
  const { width, height } = asLaidOut(leader), across = leader.width / (width || 1) || 1, down = leader.height / (height || 1) || 1;
  const x = leader.x + (leader.width - width) / 2, y = leader.y + (leader.height - height) / 2;
  Object.assign(box, { x: leader.x + (box.x - x) * across, y: leader.y + (box.y - y) * down, width: box.width * across, height: box.height * down });
}

function placeOf(box: Box): Edges {
  // As large as it was to be before somebody changed that, or it had to fit in there askew.
  const laidOut = asLaidOut(box);
  const given = (way: 'w' | 'h', now: number): number => { const said = lengthOf(box, way); return said === undefined || said === Infinity ? now : said; };
  const [x, width] = along(box, 'l', 'r', 'ctrX', 'w', box.width, given('w', laidOut.width));
  const [y, height] = along(box, 't', 'b', 'ctrY', 'h', box.height, given('h', laidOut.height));
  return { x, y, width, height };
}

// What the boxes in one take that places them where the constraints say.
export function extentOf(box: Box): { readonly width: number; readonly height: number } {
  const { left, top, right, bottom } = bounds(box.children.map(placeOf));
  return { width: right - left, height: bottom - top };
}

const isPlaced = ({ algorithm }: Box): boolean => algorithm !== 'conn'; // connections go where the others are
function around(box: Box): Edges {
  place(box);
  const { left, top, right, bottom } = bounds(box.children.filter(isPlaced));
  return { x: box.x + left, y: box.y + top, width: right - left, height: bottom - top };
}

// Along one way: where a box is and how long. An offset moves the side it is for. The other side stays where a constraint
// has put it, and goes along if none has. One that somebody made larger or smaller has its middle where it was.
function along(box: Box, start: string, end: string, middle: string, length: string, long: number, before: number): [at: number, long: number] {
  const { values } = box, at = (valueOf(box, start) ?? 0) + get(box, `${middle}Off`), [from, to] = [get(box, `${start}Off`), get(box, `${end}Off`)];
  const moves = values.has(start) !== values.has(end);
  return [at + (before - long) / 2 + (moves && values.has(end) ? to : from), long + get(box, `${length}Off`) + (moves ? 0 : to - from)];
}

// ---- in a row ----

export const isDown = ({ parameters: { linDir } }: Box): boolean => linDir === 'fromT' || linDir === 'fromB';

// What the boxes of a row take, along it and across. One that somebody made larger may stand out across it.
export function rowSize(box: Box): { readonly width: number; readonly height: number } {
  let long = 0, wide = 0;
  for (const one of box.children) {
    const { width, height } = asLaidOut(one), [along, across] = isDown(box) ? [one.height, Math.min(one.width, width)] : [one.width, Math.min(one.height, height)];
    long += along;
    if (!isSpace(one)) wide = Math.max(wide, across);
  }
  return isDown(box) ? { width: wide, height: long } : { width: long, height: wide };
}

function linear(box: Box): Overflow {
  const { children, parameters: { linDir = 'fromL', nodeHorzAlign, nodeVertAlign } } = box, down = isDown(box), taken = rowSize(box);
  // The solver has made them smaller as far as constraints go. What is left is done to all alike.
  const fits = Math.min(1, box.width / Math.max(taken.width, 1e-6), box.height / Math.max(taken.height, 1e-6));
  if (fits < 1 - 1e-6) for (const one of children) shrink(one, fits);
  const { width, height } = rowSize(box);
  let at = 0;
  for (const one of linDir === 'fromR' || linDir === 'fromB' ? [...children].reverse() : children) {
    one.x = down ? share(nodeHorzAlign) * (width - one.width) : at;
    one.y = down ? at : share(nodeVertAlign) * (height - one.height);
    at += down ? one.height : one.width;
  }
  const { horzAlign, vertAlign } = box.parameters, x = share(horzAlign) * (box.width - width), y = share(vertAlign) * (box.height - height);
  for (const one of children) { one.x += x; one.y += y; }
  return fits;
}

// ---- in rows, one after the other ----

function snake(box: Box): Overflow {
  const { children, parameters } = box, { nodeHorzAlign, nodeVertAlign, bkPtFixedVal } = parameters;
  const { grDir = 'tL', flowDir = 'row', contDir = 'sameDir', bkpt = 'endCnv', off = 'ctr' } = parameters;
  const nodes = children.filter(isNode), spaces = children.filter((one) => !nodes.includes(one)), byRow = flowDir === 'row';
  if (!nodes.length) return 1;
  const along = (one: Box): number => (byRow ? one.width : one.height), across = (one: Box): number => (byRow ? one.height : one.width);
  const long = Math.max(...nodes.map(along)), wide = Math.max(...nodes.map(across));
  const between = Math.max(0, ...spaces.map(along)), apart = box.values.get('sp') ?? between;
  const [room, height] = byRow ? [box.width, box.height] : [box.height, box.width], { length: count } = nodes;

  // As many in a row as leave them largest. The first of those that do as well.
  let columns = 1, scale = 0;
  const fixed = bkpt === 'fixed' ? Math.max(1, Math.min(count, number(bkPtFixedVal, 2))) : undefined;
  for (let n = fixed ?? 1; n <= (fixed ?? count); n++) {
    const rows = Math.ceil(count / n), fits = Math.min(1, room / (n * long + (n - 1) * between), height / (rows * wide + (rows - 1) * apart));
    if (fits > scale + 1e-6) [columns, scale] = [n, fits];
  }
  for (const one of children) shrink(one, scale);

  const cell = long * scale, line = wide * scale, gap = between * scale, space = apart * scale, wideAll = columns * cell + (columns - 1) * gap;
  const fromRight = /R$/.test(grDir), fromBottom = /^b/.test(grDir), placed: Box[] = [];
  nodes.forEach((one, i) => {
    const row = Math.floor(i / columns), inRow = Math.min(columns, count - row * columns), turned = contDir === 'revDir' && row % 2 === 1;
    const short = off === 'ctr' && contDir !== 'revDir' ? (columns - inRow) * (cell + gap) / 2 : 0;
    let start = short + (i % columns) * (cell + gap) + (cell - along(one)) * share(byRow ? nodeHorzAlign : nodeVertAlign);
    let top = row * (line + space) + (line - across(one)) * share(byRow ? nodeVertAlign : nodeHorzAlign);
    if (turned !== (byRow ? fromRight : fromBottom)) start = wideAll - start - along(one);
    if (byRow ? fromBottom : fromRight) top = -top - across(one);
    if (row % 2 === 1) start += box.values.get('alignOff') ?? 0;
    [one.x, one.y] = byRow ? [start, top] : [top, start];
    placed.push(one);
  });
  align(box, placed);
  return scale;
}

// ---- around a middle ----

// The boxes on a circle, clockwise from the angle at which the first is, and the one in the middle.
function ringOf({ children, parameters: { ctrShpMap, stAng, spanAng } }: Box) {
  // Spaces have a place on it too, if somebody said how large they are.
  const nodes = children.filter((one) => isNode(one) || (isSpace(one) && one.width > 0 && one.height > 0)), middle = ctrShpMap === 'fNode' ? nodes.shift() : undefined;
  const start = number(stAng, 0), span = number(spanAng, 360), whole = Math.abs(span) >= 360;
  return { nodes, middle, start, whole, step: span / Math.max(1, whole ? nodes.length : nodes.length - 1), way: Math.sign(span) || 1 };
}

const pointAt = (degrees: number, radius: number): readonly [x: number, y: number] =>
  [radius * Math.sin((degrees * Math.PI) / 180), -radius * Math.cos((degrees * Math.PI) / 180)];

// How far somebody moved a box on a circle: by a share of the way from the middle, and of half the way to the next one.
export function movedAround(box: Box): readonly [x: number, y: number] {
  const further = changed(box, 'custRadScaleRad') ?? 1, onward = changed(box, 'custRadScaleInc') ?? 0;
  if (box.parent?.algorithm !== 'cycle' || (further === 1 && !onward)) return [0, 0];
  const { nodes, start, step } = ringOf(box.parent), angle = start + nodes.indexOf(box) * step, radius = Math.abs(get(box.parent, 'diam')) / 2;
  const [fromX, fromY] = pointAt(angle, radius), [toX, toY] = pointAt(angle + (onward * step) / 2, radius * further);
  return [toX - fromX, toY - fromY];
}

function cycle(box: Box): Overflow {
  const { children, width, height, parameters: { rotPath } } = box, { nodes, middle, start, whole, step, way } = ringOf(box);
  if (!nodes.length) { if (middle) align(box, [middle]); return 1; }
  const turn = (Math.abs(step) * Math.PI) / 180, isTurned = rotPath === 'alongPath';

  // Neighbors keep their distance from outline to outline, on the line between their middles. So do they from the one in the middle.
  // Those that turn with the circle stand beside each other with their inner corners, that far apart along it.
  const angleOf = (i: number): number => ((start + i * step) * Math.PI) / 180, pairs = whole && nodes.length > 1 ? nodes.length : nodes.length - 1;
  const between = Math.max(0, ...nodes.slice(0, pairs).map((one, i) => {
    const along = (angleOf(i) + angleOf(i + 1)) / 2, other = nodes[(i + 1) % nodes.length]!, apart = box.values.get('sibSp') ?? 0, half = Math.min(Math.PI, turn) / 2;
    if (isTurned && !isRoundBox(one)) return asLaidOut(one).height / 2 + Math.max(0, asLaidOut(one).width + apart) / 2 / Math.tan(half);
    return (reach(one, along) + reach(other, along) + apart) / (2 * Math.sin(half));
  }));
  const outside = !middle ? 0 : Math.max(...nodes.map((one, i) => reach(middle, angleOf(i) - Math.PI / 2) + (isTurned ? asLaidOut(one).height / 2 : reach(one, angleOf(i) - Math.PI / 2)))) + (box.values.get('sp') ?? 0);
  let radius = Math.max(between, outside, box.values.has('diam') ? Math.abs(get(box, 'diam')) / 2 : 0);
  const put = (): void => nodes.forEach((one, i) => {
    const [x, y] = pointAt(start + i * step, radius);
    one.x = x - one.width / 2;
    one.y = y - one.height / 2;
    if (isTurned) one.values.set('turn', start + i * step);
  });
  put();
  if (middle) { middle.x = -middle.width / 2; middle.y = -middle.height / 2; }
  // What somebody made larger by hand may stand out.
  const all = middle ? [middle, ...nodes] : nodes, edges = (): Edges[] => all.map((one) => {
    const { width: wide, height: high } = asLaidOut(one);
    return { x: one.x + (one.width - wide) / 2, y: one.y + (one.height - high) / 2, width: wide, height: high };
  });
  const { left, top, right, bottom } = bounds(edges()), fits = Math.min(1, width / (right - left), height / (bottom - top));
  if (fits < 1) {
    for (const one of children) shrink(one, fits);
    for (const type of ['sp', 'sibSp']) if (box.values.has(type)) box.values.set(type, get(box, type) * fits);
    radius *= fits;
    put();
    if (middle) { middle.x = -middle.width / 2; middle.y = -middle.height / 2; }
  }
  align(box, all, edges());
  box.values.set('diam', 2 * radius * way);
  return fits;
}

// How far a box reaches from its middle in a direction, before somebody made it larger or smaller.
function reach(box: Box, angle: number): number {
  const { width, height } = asLaidOut(box), [across, along] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
  if (isRoundBox(box)) return 0.5 / (Math.hypot(across / width, along / height) || Infinity);
  return Math.min(width / 2 / (across || 1e-9), height / 2 / (along || 1e-9));
}
const isRoundBox = ({ shape }: Box): boolean => shape?.attributes['type'] === 'ellipse';

// ---- one above the other, wider and wider ----

function pyramid(box: Box): Overflow {
  levelsOf(box).forEach((one, i) => { one.x = 0; one.y = i * one.height; });
  return 1;
}

const levelsOf = ({ children, parameters: { txDir } }: Box): readonly Box[] => (txDir === 'fromB' ? [...children].reverse() : children);

// How large the levels are, and in each the slanted part, what stands beside it and the text of that. The solver asks
// for it before the boxes in them say anything, which counts for nothing here.
export function shapeLevels(box: Box): void {
  const { linDir, pyraLvlNode = 'level', pyraAcctBkgdNode, pyraAcctTxNode, pyraAcctPos } = box.parameters;
  const levels = levelsOf(box), { length: count } = levels, wide = box.width * (1 - get(box, 'pyraAcctRatio')), height = box.height / count, step = wide / 2 / count;
  const say = (one: Box, said: Readonly<Record<string, number>>): void => {
    for (const [type, value] of Object.entries(said)) { one.values.set(type, value); one.sayers.set(type, box); }
  };
  // Beside it on the left everything is mirrored.
  const isBefore = pyraAcctPos === 'bef', placed = (from: number, to: number): Record<string, number> => {
    const l = isBefore ? box.width - to : from;
    return { l, w: to - from, ctrX: l + (to - from) / 2, t: 0, h: height, ctrY: height / 2 };
  };
  levels.forEach((level, i) => {
    const isInverted = linDir === 'fromT', steps = isInverted ? count - i : i + 1, middle = wide / 2;
    const slope = (width: number): number => (step / Math.min(width, height)) * 100000;
    say(level, { w: box.width, h: height });
    for (const one of level.children) {
      if (one.name === pyraLvlNode) say(one, { ...placed(middle - steps * step, middle + steps * step), slope: slope(2 * steps * step) });
      const from = middle + (steps - 1) * step, isFirst = isBefore === isInverted;
      const by = slope(box.width - from);
      if (one.name === pyraAcctBkgdNode) say(one, { ...placed(from, box.width), slope1: isFirst ? by : 0, slope2: isFirst ? 0 : by });
      if (one.name === pyraAcctTxNode) say(one, placed(from + step, box.width));
    }
  });
}
