// How large the boxes of a diagram are, how large the letters in them, and where they stand. Constraints say what a box
// wants to be. What has no room gives way as its rules say: rows become smaller, boxes grow, letters shrink.
import type { Shape, ShapeStyle } from '../model.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { asLaidOut, changed, hasOwnSize, leaderOf, scaled, type Box, type Constraint } from './boxes.ts';
import { chosen, constrain, isEquality, lengthOf, refersAcross, rowOf, valueOf, within, yields } from './constraints.ts';
import { lengthBetween } from './lines.ts';
import { extentOf, isDown, isSpace, movedAround, place, rowSize, shapeLevels } from './place.ts';
import { geometryOf, join, roomOf } from './room.ts';
import { heightOf, layOutText, longestWords, sizesOf, widthOf, type BoxText, type Sizes, type Word } from './text.ts';
import { isTree, placeTree, treeSize } from './tree.ts';

type Texts = ReadonlyMap<Box, BoxText>;
type Way = 'w' | 'h';

const FONTS = ['primFontSz', 'secFontSz'] as const, LEAST = 5; // points: smaller letters than that nobody makes
const isFont = (type: string): boolean => type === 'primFontSz' || type === 'secFontSz';
const isMargin = (type: string): boolean => type.endsWith('Marg');

const PASSES = 6;                          // each makes rows smaller that did not fit in the one before
const ATTEMPTS = 3;                        // to say what goes by the size of others that turned out smaller
const ROUNDS = 8;                          // of letters that shrink, and boxes that change by that
const MANY = 400;                          // boxes: with more, letters are tried in the boxes as they are

export function solve(root: Box, texts: Texts, width: number, height: number, environment: DrawingEnvironment, styleOf: (box: Box) => ShapeStyle): void {
  const all = [root, ...within(root)], { grows, shrinking, containers } = rulesOf(all, texts), groups = groupsOf(all, shrinking);
  const fixed = [...texts.keys()].filter((box) => hasOwnSize(box) && box.rules.length);
  const sizer = new Sizer({ root, all, texts, grows, width, height, environment, styleOf });

  sizer.run();
  for (let round = 0; round < ROUNDS; round++) {
    let isChanged = false;
    for (const { box, targets } of all.length > MANY ? [] : containers) if (sizer.short.has(box) && shrinkIn(sizer, box, targets)) isChanged = true;
    for (const box of fixed) if (!sizer.fits(box, sizer.sizesOf(box)) && box.rules.some((rule) => raise([box], rule))) isChanged = true;
    for (const group of groups) if (shrinkTogether(sizer, group, all.length <= MANY)) isChanged = true;
    if (!isChanged) return;
    sizer.run();
  }
}

// ---- rules ----

interface Rules {
  readonly grows: Growth;
  readonly shrinking: ReadonlyMap<Box, ReadonlySet<string>>; // boxes whose letters may become smaller, and which: `primFontSz`
  readonly containers: readonly { readonly box: Box; readonly targets: readonly Box[] }[]; // and those in which that makes room
}

// Which boxes may become larger than they were to be, and which way.
class Growth {
  readonly #ways = { w: new Set<Box>(), h: new Set<Box>() };
  add(box: Box, way: Way): void { this.#ways[way].add(box); }
  get any(): boolean { return this.#ways.w.size + this.#ways.h.size > 0; }
  // A row in a row gives what it is too wide on to that, and is as long as what is in it if nothing is said.
  has(box: Box, way: Way): boolean {
    if (this.#ways[way].has(box)) return true;
    const isDown = /^from[TB]$/.test(box.parameters['linDir'] ?? '');
    return box.algorithm === 'lin' && box.parent?.algorithm === 'lin' && (!box.values.has(way) || (way === 'h') !== isDown);
  }
}

function rulesOf(all: readonly Box[], texts: Texts): Rules {
  const grows = new Growth(), shrinking = new Map<Box, Set<string>>(), containers: { box: Box; targets: readonly Box[] }[] = [];
  for (const box of all) for (const { type = '', for: who = 'self', forName, ptType, val } of box.rules) {
    const targets = chosen(box, { who, ...(forName && { name: forName }), ...(ptType && ptType !== 'all' && { points: ptType }) });
    if ((type === 'h' || type === 'w') && val === 'INF') for (const one of targets) grows.add(one, type);
    if (!isFont(type)) continue;
    for (const one of targets) if (texts.has(one) && !hasOwnSize(one)) {
      const types = shrinking.get(one);
      if (types) types.add(type); else shrinking.set(one, new Set([type]));
    }
    if (who !== 'self') containers.push({ box, targets });
  }
  return { grows, shrinking, containers };
}

// Texts that have one size. What one constraint says of several, it says of them together, if it is that size which may
// become smaller: the letters of what they are about, or of what is below that.
function groupsOf(all: readonly Box[], shrinking: Rules['shrinking']): readonly (readonly Box[])[] {
  const leader = new Map<Box, Box>(), find = (box: Box): Box => { let at = box; while (leader.has(at)) at = leader.get(at)!; return at; };
  for (const box of all) for (const { type, of } of box.constraints) {
    if (!isFont(type)) continue;
    const [first, ...rest] = chosen(box, of).filter((one) => shrinking.get(one)?.has(type));
    for (const one of rest) { const [a, b] = [find(first!), find(one)]; if (a !== b) leader.set(b, a); }
  }
  return [...Map.groupBy(shrinking.keys(), find).values()];
}

// ---- letters ----

// Letters of the boxes in one that has no room for them become as small as it needs. Whether that did something.
function shrinkIn(sizer: Sizer, box: Box, targets: readonly Box[]): boolean {
  const high = Math.max(0, ...targets.map((one) => one.values.get('primFontSz') ?? one.values.get('secFontSz') ?? 65));
  if (high <= LEAST) return false;
  const before = targets.map(({ limits }) => new Map(limits));
  const limit = (size: number): void => { for (const one of targets) for (const type of FONTS) one.limits.set(type, size); sizer.run(); };
  limit(LEAST);
  if (sizer.short.has(box)) {
    // There is no room at all: the size of the letters has nothing to do with it.
    targets.forEach(({ limits }, i) => { limits.clear(); for (const [type, size] of before[i]!) limits.set(type, size); });
    sizer.run();
    return false;
  }
  limit(largest(LEAST, high, (size) => { limit(size); return !sizer.short.has(box); }));
  return true;
}

// Where a rule says so, a length of the boxes becomes a larger part of another one than their constraint says. Whether it was
// not that already.
function raise(boxes: readonly Box[], { type = '', for: who = 'self', fact }: Box['rules'][number]): boolean {
  if (who !== 'self' || (type !== 'w' && type !== 'h') || !(Number(fact) > 0) || boxes.every(({ raised }) => raised.has(type))) return false;
  for (const { raised } of boxes) raised.set(type, Number(fact));
  return true;
}

// Letters of one size become as small as the fullest of their boxes needs.
function shrinkTogether(sizer: Sizer, group: readonly Box[], mayRun: boolean): boolean {
  let start = Math.min(...group.map((box) => sizer.sizesOf(box).primary));
  const holds = (size: number): boolean => group.every((box) => sizer.fits(box, inProportion(sizer.sizesOf(box), size)));
  const limit = (size: number): void => {
    for (const box of group) {
      const { primary, secondary } = inProportion(sizer.sizesOf(box), size);
      box.limits.set('primFontSz', primary);
      box.limits.set('secFontSz', secondary);
    }
  };
  const does = (size: number): boolean => {
    if (sizer.followsLetters && mayRun) { limit(size); sizer.run(); }
    return holds(size);
  };
  if (start <= LEAST || holds(start)) return false;
  // The rules are asked in their order: each goes as far as it may, or until there is room.
  for (const rule of group[0]!.rules) {
    const { type = '', for: who = 'self', val } = rule, least = Math.max(LEAST, Number(val) || LEAST);
    if (who === 'self' && isFont(type) && least < start) {
      if (least === LEAST || does(least)) break;
      limit(start = least);
      sizer.run();
    } else if (raise(group, rule)) {
      sizer.run();
      if (holds(start)) return true;
    }
  }
  limit(largest(LEAST, start, does));
  return true;
}

const inProportion = ({ primary, secondary }: Sizes, size: number): Sizes => ({ primary: size, secondary: Math.max(1, Math.round((size * secondary) / primary)) });

// The largest whole number from `low`, which is taken to do, to below `high`, which does not.
function largest(low: number, high: number, does: (size: number) => boolean): number {
  while (high - low > 1) { const middle = Math.floor((low + high) / 2); if (does(middle)) low = middle; else high = middle; }
  return low;
}

// ---- one attempt ----

interface Job {
  readonly root: Box;
  readonly all: readonly Box[];
  readonly texts: Texts;
  readonly grows: Growth;
  readonly width: number;
  readonly height: number;
  readonly environment: DrawingEnvironment;
  readonly styleOf: (box: Box) => ShapeStyle;
}

// Sizes and places at the sizes that letters may have now.
class Sizer {
  readonly followsLetters: boolean;        // whether boxes are as large as their letters say
  short = new Set<Box>();                  // those with too little room for what is in them, which only smaller letters help
  readonly #words = new Map<Box, readonly Word[]>();
  readonly #heights = new Map<Box, Map<string, number>>();
  readonly #job: Job;

  constructor(job: Job) {
    this.#job = job;
    const isByLetters = ({ type, from }: Constraint): boolean => !isFont(type) && !isMargin(type) && from !== undefined && isFont(from.type);
    this.followsLetters = job.grows.any || job.all.some(({ constraints }) => constraints.some(isByLetters));
  }

  sizesOf(box: Box): Sizes { return sizesOf(box, this.#job.texts.get(box)!); }

  run(): void {
    const { all, root, environment } = this.#job;
    for (const box of all) box.shrunk = 1;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      // What goes by the size of a box that turned out smaller is said anew.
      if (attempt && !all.some(refersAcross)) break;
      this.#settle();
      for (const box of all) box.shrunk = 1;
      position(root);
    }
    toWhole(root, 0, 0, root);
    for (const box of all) for (const one of box.constraints) if (one.type === 'connDist' && isEquality(one)) alignLengths(chosen(box, one.of));
    for (const box of all) if (box.algorithm === 'conn') join(box, environment);
  }

  // As often as something has to become smaller.
  #settle(): void {
    const { all, root, grows } = this.#job;
    for (const box of all) { box.scaleX = 1; box.scaleY = 1; box.least.h = 0; box.limits.delete('w'); box.limits.delete('h'); }
    for (let pass = 0; pass < PASSES; pass++) {
      this.#size();
      if (this.#growByText()) { level(all); this.#size(); }
      measure(root, grows);
      let { smaller, isLimited } = this.#findShort();
      for (const box of all) if (box.algorithm === 'composite' && limitTied(box)) isLimited = true;
      if (!smaller.size && !isLimited) break;
      const waiting = smaller.size > 1 ? followers(all, smaller) : new Set<Box>();
      for (const [box, { x, y }] of smaller) if (waiting.size === smaller.size || !waiting.has(box)) { box.scaleX *= x; box.scaleY *= y; }
    }
  }

  // Whether the text of a box has room in it at these sizes. No word may be broken, so none is wider than its room: painted it would be.
  fits(box: Box, sizes: Sizes): boolean {
    // The margins go by the letters.
    for (const [type, size] of [['primFontSz', sizes.primary], ['secFontSz', sizes.secondary]] as const) if (box.values.has(type)) box.values.set(type, size);
    constrain(box, ({ type, of, from }) => isMargin(type) && of.who === 'self' && from !== undefined && isFont(from.type));
    const { texts, environment } = this.#job, text = texts.get(box)!, shape: Shape = { ...this.#shapeOf(box, sizes), geometry: { preset: 'rect' } };
    let words = this.#words.get(box);
    if (!words) this.#words.set(box, words = longestWords(this.#shapeOf(box, { primary: 100, secondary: 100 }), text, environment));
    const room = roomOf(box, environment), { insetLeft = 0, insetRight = 0 } = shape.body ?? {};
    if (widthOf(words, box, text, sizes) > room.width - insetLeft - insetRight + 0.01) return false;
    return this.#heightAt(box, sizes, shape, room.width) <= Math.min(room.height, box.most.h) + 0.5;
  }

  // How high the text of a box is, which every pass asks anew.
  #heightAt(box: Box, { primary, secondary }: Sizes, shape: Shape, width: number): number {
    const { insetLeft, insetRight, insetTop, insetBottom } = shape.body ?? {}, key = [primary, secondary, width, insetLeft, insetRight, insetTop, insetBottom].join(' ');
    let heights = this.#heights.get(box);
    if (!heights) this.#heights.set(box, heights = new Map());
    let height = heights.get(key);
    if (height === undefined) heights.set(key, height = heightOf(shape, width, this.#job.environment));
    return height;
  }

  // The text of a box in a shape of its kind.
  #shapeOf(box: Box, sizes: Sizes): Shape {
    return { type: 'shape', id: '', geometry: geometryOf(box), style: this.#job.styleOf(box), ...layOutText(box, this.#job.texts.get(box)!, sizes) };
  }

  #size(): void {
    const { all, root, width, height } = this.#job;
    for (const box of all) {
      for (const one of [box.values, box.owners, box.sayers, box.absent]) one.clear();
      Object.assign(box, { width: 0, height: 0 });
      delete box.fitted;
      box.most.h = Infinity;
      Object.assign(box.floor, { w: -Infinity, h: -Infinity });
    }
    root.values.set('w', width);
    root.values.set('h', height);
    // A constraint may refer to a box that comes later.
    for (let round = 0; round < 2; round++) resolve(root);
  }

  #growByText(): boolean {
    const { texts, grows } = this.#job;
    let isGrown = false;
    for (const box of texts.keys()) if (grows.has(box, 'h') && (box.most.h === Infinity || hasOwnSize(box))) {
      const needed = this.#heightFor(box);
      if (needed > box.height + 0.01) { box.least.h = needed; isGrown = true; }
    }
    return isGrown;
  }

  // How high a box has to be for its text. What the outline leaves to that, such as one with round corners, goes by the height.
  #heightFor(box: Box): number {
    const { environment } = this.#job, sizes = this.sizesOf(box), shape: Shape = { ...this.#shapeOf(box, sizes), geometry: { preset: 'rect' } };
    let height = box.height;
    for (let round = 0; round < 8; round++) {
      const room = roomOf({ ...box, height }, environment), next = this.#heightAt(box, sizes, shape, room.width) + height - room.height;
      if (Math.abs(next - height) < 0.1) return next;
      height = next;
    }
    return height;
  }

  // The rows with too little room, and how much smaller what is said of their boxes has to become.
  #findShort(): { readonly smaller: ReadonlyMap<Box, { readonly x: number; readonly y: number }>; readonly isLimited: boolean } {
    const smaller = new Map<Box, { x: number; y: number }>();
    let isLimited = false;
    this.short = new Set();
    for (const box of this.#job.all) if (box.algorithm === 'lin') {
      const taken = rowSize(box), x = Math.min(1, box.width / Math.max(taken.width, 1e-6)), y = Math.min(1, box.height / Math.max(taken.height, 1e-6));
      if (Math.min(x, y) > 1 - 1e-4) continue;
      this.short.add(box);
      if (giveWay(box, taken)) { isLimited = true; continue; }
      const isBoth = box.parameters['fallback'] === '2D' || box.children.some(isTree);
      for (const [way, own] of [['w', x], ['h', y]] as const) {
        const by = isBoth ? Math.min(x, y) : own;
        if (by > 1 - 1e-4) continue;
        for (const owner of ownersIn(box, way)) if (owner.algorithm === 'lin') {
          const least = smaller.get(owner) ?? { x: 1, y: 1 };
          smaller.set(owner, way === 'w' ? { ...least, x: Math.min(least.x, by) } : { ...least, y: Math.min(least.y, by) });
        }
      }
    }
    return { smaller, isLimited };
  }
}

// ---- sizes ----

const finite = (value: number | undefined): number | undefined => (value === Infinity ? undefined : value);

// From the outside in: what no constraint says is as large as the box around it.
function resolve(box: Box): void {
  const { values, floor, parent } = box, ratio = box.algorithm === 'composite' ? Number(box.parameters['ar'] ?? 0) : 0;
  const outer = parent?.inner ?? parent ?? { width: 0, height: 0 };
  // Its constraints may ask how large it is itself.
  if (!isSpace(box)) { box.width ||= outer.width; box.height ||= outer.height; }
  constrain(box);
  // Both sides say the length as well.
  const between = (start: string, end: string): number | undefined => {
    const [from, to] = [values.get(start), values.get(end)];
    return from !== undefined && to !== undefined ? to - from : undefined;
  };
  let wide = Math.max(floor.w, finite(lengthOf(box, 'w') ?? between('l', 'r')) ?? outer.width);
  let high = Math.max(floor.h, finite(lengthOf(box, 'h') ?? between('t', 'b')) ?? outer.height);
  // A space that nobody has given a size takes none.
  if (isSpace(box) && parent?.algorithm !== 'composite') [wide, high] = [values.has('w') ? wide : 0, values.has('h') ? high : 0];
  const said = { w: values.get('w'), h: values.get('h') }, before = { w: wide, h: high };
  const scaleX = scaled(box, 'custScaleX'), scaleY = scaled(box, 'custScaleY'), isFixed = ratio > 0 && wide > 0 && high > 0;
  [wide, high] = [wide * scaleX, high * scaleY];
  delete box.inner;
  if (isFixed) {
    const fitted = wide / high > ratio ? { width: high * ratio, height: high } : { width: wide, height: wide / ratio };
    // In a row it takes no more than that. Elsewhere it stands in the middle of what it was given.
    if (parent?.algorithm === 'lin' || parent?.algorithm === 'snake') {
      [wide, high] = [fitted.width, fitted.height];
      box.fitted = { w: wide / scaleX, h: high / scaleY };
    } else box.inner = fitted;
  }
  if (isFixed || scaleX !== 1 || scaleY !== 1) {
    // What is in it goes by the size it has got, and what is beside it by the one it had before somebody changed it.
    const { width, height } = box.inner ?? { width: wide, height: high }, own = scaleX !== 1 || scaleY !== 1 ? before : { w: wide, h: high };
    values.set('w', width); values.set('h', height);
    constrain(box, ({ of }) => of.who !== 'self');
    for (const way of ['w', 'h'] as const) {
      if (said[way] === undefined || (way === 'w' && said.w === Infinity)) values.delete(way); else values.set(way, said[way] === Infinity ? Infinity : own[way]);
    }
  }
  [wide, high] = turnedInto(box, wide, high);
  box.width = wide; box.height = high;
  if (box.algorithm === 'pyra' && box.children.length) shapeLevels(box);
  for (const one of box.children) resolve(one);
}

// A box that stands askew has to fit in what it was given with its corners.
function turnedInto({ shape }: Box, wide: number, high: number): [wide: number, high: number] {
  const turn = Number(shape?.attributes['rot'] ?? 0);
  if (turn % 90 === 0 || !(wide > 0 && high > 0)) return [wide, high];
  const [across, along] = [Math.abs(Math.cos((turn * Math.PI) / 180)), Math.abs(Math.sin((turn * Math.PI) / 180))];
  const by = Math.min(wide / (wide * across + high * along), high / (wide * along + high * across));
  return [wide * by, high * by];
}

// Boxes that are as high as they are wide, or in another proportion, stay so where the room is lower than that.
function limitTied(box: Box): boolean {
  let isLimited = false;
  for (const { type, of, from, relation, factor } of box.constraints) {
    if (type !== 'h' || from?.type !== 'w' || !of.name || from.name !== of.name || relation === 'gte' || relation === 'lte') continue;
    for (const one of chosen(box, of)) {
      const { width, height } = asLaidOut(one), high = Math.min(height, box.height);
      if (high <= 0 || (high >= height - 0.01 && (relation !== 'equ' || height >= width * factor - 0.01))) continue;
      one.limits.set('w', high < height ? (width * high) / height : height / factor);
      isLimited = true;
    }
  }
  return isLimited;
}

// The rows by whose size the boxes in one go, or those in them if they are only as large as these. What other boxes say of
// them is made smaller by the row in which they are.
function ownersIn(box: Box, way: Way, row = box): ReadonlySet<Box> {
  const found = new Set<Box>();
  for (const one of box.children) {
    const owner = one.owners.get(way);
    const rows = owner ? [yields(owner, row) ? owner : row] : ownersIn(one, way, one.algorithm === 'lin' ? one : row);
    for (const inner of rows) found.add(inner);
  }
  return found;
}

// The rows whose boxes go by the size of boxes in another of these rows. They may have room when that is smaller.
function followers(all: readonly Box[], rows: ReadonlyMap<Box, unknown>): ReadonlySet<Box> {
  const found = new Set<Box>();
  for (const box of all) for (const { of, from } of box.constraints) {
    const source = from && from.who !== 'self' && of.who !== 'self' ? chosen(box, from)[0] : undefined, leader = source && rowOf(source, box);
    if (!leader || !rows.has(leader)) continue;
    for (const one of chosen(box, of)) { const row = rowOf(one, box); if (row && row !== leader && rows.has(row)) found.add(row); }
  }
  return found;
}

// In a row whose rules name those that may become smaller, down to nothing, only they do, and what goes by their size.
// Whether that is enough.
function giveWay(box: Box, taken: { readonly width: number; readonly height: number }): boolean {
  let isEnough = false;
  for (const { type, for: who = 'self', forName: name, val } of box.rules) {
    if ((type !== 'w' && type !== 'h') || who !== 'ch' || !name || Number(val) !== 0) continue;
    const side = type === 'w' ? 'width' : 'height', over = taken[side] - box[side];
    if (over <= 0.01 || isDown(box) !== (type === 'h')) continue;
    const givers = chosen(box, { who, name }), all = new Set(givers), scale = type === 'w' ? 'custScaleX' : 'custScaleY';
    // What goes by their size, such as the spaces between them, becomes smaller with them.
    for (const { type: what, of, from } of box.constraints) {
      if (what === type && from?.type === type && from.name === name && of.who === 'ch') for (const one of chosen(box, of)) all.add(one);
    }
    const long = [...all].reduce((sum, one) => sum + one[side], 0);
    if (long <= over) continue;
    // Some may be larger than what is said of all, for what is in them or because somebody made them so. They stay that by as much.
    const said = Math.min(...givers.map((one) => finite(one.values.get(type)) ?? one[side] / (scaled(one, scale) || 1)));
    for (const one of givers) one.limits.set(type, said * (1 - over / long));
    isEnough = true;
  }
  return isEnough;
}

// Boxes that are to be equally high are as high as the highest.
function level(all: readonly Box[]): void {
  for (const box of all) for (const constraint of box.constraints) {
    if (constraint.type !== 'h' || !isEquality(constraint)) continue;
    const same = chosen(box, constraint.of), most = Math.max(...same.map((one) => one.least.h));
    for (const one of same) one.least.h = most;
  }
}

const top = (box: Box): Box => (box.parent ? top(box.parent) : box);

// From the inside out: rows that may grow are as large as what is in them, and others may be said to be as large as those.
function measure(box: Box, grows: Growth): void {
  if (isTree(box)) {
    if (box.parent?.algorithm === 'lin') Object.assign(box, treeSize(box));
    return;
  }
  if (!box.children.length && box.algorithm !== 'lin') return;
  for (const one of box.children) measure(one, grows);
  const wanted = ({ values, floor }: Box): Record<Way, number> => ({ w: values.get('w') ?? floor.w, h: values.get('h') ?? floor.h });
  const before = box.children.map(wanted);
  constrain(box, ({ from, relation }) => from !== undefined && from.who !== 'self' && relation === 'gte');
  box.children.forEach((one, i) => {
    const now = wanted(one);
    if (now.w > before[i]!.w && now.w > one.width && changed(one, 'custScaleX') === undefined) one.width = now.w;
    if (now.h > before[i]!.h && now.h > one.height && changed(one, 'custScaleY') === undefined) one.height = now.h;
  });
  if (box.algorithm === 'composite') {
    // In a row it takes the room of what is in it. Definitions have boxes that nobody sees where that is to be more.
    if (box.parent?.algorithm === 'lin') {
      const { width, height } = extentOf(box), down = isDown(box.parent);
      if (!box.inner && !box.fitted) Object.assign(box, { width: Math.min(box.width, width), height: Math.min(box.height, height) });
      // Along the row, what somebody made larger in it has to have room as well.
      if (box.children.some((one) => scaled(one, down ? 'custScaleY' : 'custScaleX') > 1)) Object.assign(box, down ? { height } : { width });
    }
    // One that is as high as anything until its text says more. One in a circle that has no height is as high as what is in it.
    const isFree = box.height > (top(box).height || Infinity), isUnsaid = box.parent?.algorithm === 'cycle' && !box.values.has('h') && box.children.length > 0;
    if (!isFree && !isUnsaid && !grows.has(box, 'h')) return;
    const height = Math.max(...box.children.map((one) => (valueOf(one, 't') ?? 0) + one.height));
    if (isFree || isUnsaid || height > box.height) box.height = height;
  } else if (box.algorithm === 'lin') {
    const taken = rowSize(box), isNested = box.parent?.algorithm === 'lin';
    for (const [way, side] of [['w', 'width'], ['h', 'height']] as const) {
      // A row in a row takes no more than what is in it.
      if (isNested || box.values.get(way) === Infinity || (grows.has(box, way) && (!box.values.has(way) || taken[side] > box[side]))) box[side] = taken[side];
    }
  } else return;
  const { width, height } = asLaidOut(box);
  if (box.values.has('w')) box.values.set('w', width);
  if (box.values.has('h')) box.values.set('h', height);
}

// ---- places ----

// Connections that are to be alike are as long as the shortest of them has room for.
function alignLengths(boxes: readonly Box[]): void {
  const lengths = boxes.map(lengthBetween).filter((length) => length !== undefined);
  if (lengths.length) for (const box of boxes) box.limits.set('connDist', Math.min(...lengths));
}

// Each box in the one around it.
function position(box: Box): void {
  if (!isTree(box)) place(box); else if (!(box.parent && isTree(box.parent))) placeTree(box);
  for (const one of box.children) position(one);
}

// From places in the box around to places in the diagram, which nothing that somebody moved can leave.
function toWhole(box: Box, x: number, y: number, whole: Box): void {
  const moved = movedBy(leaderOf(box) ?? box), inside = (at: number, size: number, room: number): number => Math.max(0, Math.min(at, room - size));
  box.x += x;
  box.y += y;
  if (moved.x) box.x = inside(box.x + moved.x, box.width, whole.width);
  if (moved.y) box.y = inside(box.y + moved.y, box.height, whole.height);
  for (const one of box.children) toWhole(one, box.x, box.y, whole);
}

// How far somebody moved it: by parts of its own size, or along a row by parts of that of the box next to it, which is the
// one before for the last. All are those that they had before somebody made them larger or smaller.
function movedBy(box: Box): { readonly x: number; readonly y: number } {
  const { parent } = box, own = asLaidOut(box), inRow = parent?.algorithm === 'lin' ? parent.children : [], at = inRow.indexOf(box);
  const next = asLaidOut(inRow[at + 1] ?? inRow[at - 1] ?? box), isColumn = parent !== undefined && isDown(parent);
  const by = (name: string): number => changed(box, name) ?? 0, [x, y] = movedAround(box);
  return {
    x: x + by('custLinFactX') * own.width + by('custLinFactNeighborX') * ((!isColumn && next.width) || own.width),
    y: y + by('custLinFactY') * own.height + by('custLinFactNeighborY') * ((isColumn && next.height) || own.height),
  };
}
