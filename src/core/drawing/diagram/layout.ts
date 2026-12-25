// Lays out a diagram (SmartArt) for which its file has no drawing, as files from before Office 2010 and those that other
// programs wrote have none. ECMA-376 part 1, 21.4: the definition of a layout is a program that makes boxes of the
// data, with constraints on their sizes and rules for what may give way when there is not enough room.
import type { Frame, Geometry, Shape, ShapeLook, ShapeStyle } from '../model.ts';
import { child, elements, type XmlElement } from '../../package/xml.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import type { ReadContext } from '../ooxml/context.ts';
import { readLook, readStyle } from '../ooxml/look.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { asLaidOut, boxesOf, changed, type Box } from './boxes.ts';
import { chosen, constrain, isEquality, lengthOf, valueOf, within } from './constraints.ts';
import { readData } from './data.ts';
import { connect, type Connection } from './lines.ts';
import { readLooks } from './looks.ts';
import { place, rowSize } from './place.ts';
import { heightOf, layOutText, isOnlyBelow, longestWords, readBoxText, saidSizes, sizesOf, widthOf, type BoxText, type Sizes, type Word } from './text.ts';
import { isTree, placeTree } from './tree.ts';

export interface DiagramSource {
  readonly data: XmlElement;
  readonly layout: XmlElement;
  readonly style?: XmlElement;
  readonly colors?: XmlElement;
  readonly context: ReadContext;           // for the pictures and links that the data has
}

// The shapes, in a room of this size from 0, 0. Their ids are the points' that they stand for, behind the diagram's own.
export function layOutDiagram(source: DiagramSource, width: number, height: number, environment: DrawingEnvironment, id = ''): readonly Shape[] {
  const placed = placeBoxes(source, width, height, environment);
  return placed ? shapesOf(placed.root, placed.texts, source, environment, id) : [];
}

// The boxes, each placed in the one around it.
export function placeBoxes(source: DiagramSource, width: number, height: number, environment: DrawingEnvironment): { readonly root: Box; readonly texts: ReadonlyMap<Box, BoxText> } | undefined {
  const data = readData(source.data), root = data && boxesOf(source.layout, data);
  if (!root || !(width > 0 && height > 0)) return undefined;
  const all = [root, ...within(root)], texts = new Map<Box, BoxText>();
  for (const box of all) {
    const text = box.shape && box.algorithm === 'tx' ? readBoxText(box, source.context) : undefined;
    if (!text) continue;
    texts.set(box, text);
    for (const [type, size] of saidSizes(text)) box.said.set(type, size);
  }
  const looks = readLooks(source.colors, source.style, environment.colors);
  solve(root, texts, width, height, environment, ({ label }) => looks.of(label, 0, 1).style ?? {});
  return { root, texts };
}

// ---- the sizes ----

const FONT = /^(prim|sec)FontSz$/, LEAST = 5;
const PASSES = 5;                          // each makes rows smaller that did not fit in the one before

// Which boxes may become larger than they were to be, and which way.
class Growth {
  readonly #ways = { w: new Set<Box>(), h: new Set<Box>() };
  add(box: Box, way: 'w' | 'h'): void { this.#ways[way].add(box); }
  get any(): boolean { return this.#ways.w.size + this.#ways.h.size > 0; }
  // A row in a row gives what it is too wide on to that, and is as long as what is in it if nothing is said.
  has(box: Box, way: 'w' | 'h'): boolean {
    return this.#ways[way].has(box) || (box.algorithm === 'lin' && box.parent?.algorithm === 'lin' && (!box.values.has(way) || (way === 'h') !== /^from[TB]$/.test(box.parameters['linDir'] ?? '')));
  }
}

function solve(root: Box, texts: ReadonlyMap<Box, BoxText>, width: number, height: number, environment: DrawingEnvironment, styleOf: (box: Box) => ShapeStyle): void {
  const all = [root, ...within(root)], grows = new Growth(), fonts = new Set<Box>(), together = groupsOf(all, texts);
  const containers: { readonly box: Box; readonly targets: readonly Box[] }[] = [];
  for (const box of all) for (const { type = '', for: who = 'self', forName, ptType, val } of box.rules) {
    const targets = chosen(box, { who, ...(forName && { name: forName }), ...(ptType && ptType !== 'all' && { points: ptType }) });
    if ((type === 'h' || type === 'w') && val === 'INF') for (const one of targets) grows.add(one, type);
    if (FONT.test(type)) {
      for (const one of targets) if (texts.has(one) && !one.said.has('primFontSz')) fonts.add(one);
      if (who !== 'self') containers.push({ box, targets });
    }
  }

  // Whether boxes are as large as their letters say.
  const follows = grows.any || all.some(({ constraints }) => constraints.some(({ type, from }) => !FONT.test(type) && !type.endsWith('Marg') && from && FONT.test(from.type)));

  // The text of a box as it is now, in a shape of its kind.
  const shapeFor = (box: Box, sizes = sizesOf(box, texts.get(box)!)): Shape => ({ type: 'shape', id: '', geometry: geometryOf(box), style: styleOf(box), ...layOutText(box, texts.get(box)!, sizes) });
  const words = new Map<Box, readonly Word[]>();
  const fits = (box: Box, sizes: Sizes): boolean => {
    // The margins go by the letters.
    for (const [type, size] of [['primFontSz', sizes.primary], ['secFontSz', sizes.secondary]] as const) if (box.values.has(type)) box.values.set(type, size);
    constrain(box, ({ type, of, from }) => type.endsWith('Marg') && of.who === 'self' && from !== undefined && FONT.test(from.type));
    const text = texts.get(box)!, shape = shapeFor(box, sizes), room = roomOf(box, environment), { insetLeft = 0, insetRight = 0 } = shape.body ?? {};
    let longest = words.get(box);
    if (!longest) words.set(box, longest = longestWords(shapeFor(box, { primary: 100, secondary: 100 }), text, environment));
    return widthOf(longest, box, text, sizes) <= room.width - insetLeft - insetRight + 0.5 && heightOf({ ...shape, geometry: { preset: 'rect' } }, room.width, environment) <= room.height + 0.5;
  };

  let short = new Set<Box>();              // those with too little room for what is in them, which only smaller letters help
  const run = (): void => {
    for (const box of all) { box.scaleX = 1; box.scaleY = 1; box.least.h = 0; box.limits.delete('w'); box.limits.delete('h'); }
    const size = (): void => {
      for (const box of all) { box.values.clear(); box.owners.clear(); box.sayers.clear(); box.absent.clear(); box.width = 0; box.height = 0; box.most.w = Infinity; box.most.h = Infinity; box.floor.w = -Infinity; box.floor.h = -Infinity; }
      root.values.set('w', width);
      root.values.set('h', height);
      for (let round = 0; round < 2; round++) resolve(root);
    };
    for (let pass = 0; pass < PASSES; pass++) {
      size();
      let grown = false;
      for (const box of all) if (grows.has(box, 'h') && texts.has(box)) {
        const needed = heightOf(shapeFor(box), box.width, environment);
        if (needed > box.height + 0.01 && box.height < box.most.h - 0.01) { box.least.h = needed; grown = true; }
      }
      if (grown) { level(all); size(); }
      measure(root, grows);
      short = new Set();
      const smaller = new Map<Box, { x: number; y: number }>();
      for (const box of all) if (box.algorithm === 'lin') {
        const taken = rowSize(box), x = Math.min(1, box.width / Math.max(taken.width, 1e-6)), y = Math.min(1, box.height / Math.max(taken.height, 1e-6)), both = box.parameters['fallback'] === '2D';
        if (Math.min(x, y) > 1 - 1e-4) continue;
        short.add(box);
        for (const [way, by] of [['w', both ? Math.min(x, y) : x], ['h', both ? Math.min(x, y) : y]] as const) for (const owner of by > 1 - 1e-4 ? [] : ownersIn(box, way)) {
          if (owner.algorithm !== 'lin') continue;
          const least = smaller.get(owner) ?? { x: 1, y: 1 };
          smaller.set(owner, way === 'w' ? { ...least, x: Math.min(least.x, by) } : { ...least, y: Math.min(least.y, by) });
        }
      }
      let limited = false;
      for (const box of all) if (box.algorithm === 'composite' && limitTied(box)) limited = true;
      if (!smaller.size && !limited) break;
      for (const [box, { x, y }] of smaller) { box.scaleX *= x; box.scaleY *= y; }
    }
    position(root);
    toWhole(root, 0, 0);
    for (const box of all) if (box.algorithm === 'conn') join(box, environment);
  };

  run();
  for (let round = 0; round < 8; round++) {
    let changed = false;
    for (const { box, targets } of containers) {
      if (!short.has(box) || !targets.length) continue;
      const low = LEAST, high = Math.max(...targets.map((one) => one.values.get('primFontSz') ?? one.values.get('secFontSz') ?? 65));
      if (high <= low) continue;
      // The largest size at which there is room. If there is none at all, sizes have nothing to do with it.
      const limit = (size: number): void => { for (const one of targets) for (const type of ['primFontSz', 'secFontSz']) one.limits.set(type, size); run(); };
      const before = targets.map((one) => new Map(one.limits));
      limit(low);
      if (short.has(box)) { targets.forEach((one, i) => { one.limits.clear(); for (const [type, size] of before[i]!) one.limits.set(type, size); }); run(); continue; }
      limit(largest(low, high, (size) => { limit(size); return !short.has(box); }));
      changed = true;
    }
    for (const group of together(fonts)) {
      const start = Math.min(...group.map((box) => sizesOf(box, texts.get(box)!).primary));
      const holds = (size: number): boolean => group.every((box) => {
        const { primary, secondary } = sizesOf(box, texts.get(box)!);
        return fits(box, { primary: size, secondary: Math.max(1, Math.round((size * secondary) / primary)) });
      });
      const limit = (size: number): void => {
        for (const box of group) {
          const { primary, secondary } = sizesOf(box, texts.get(box)!);
          box.limits.set('primFontSz', size);
          box.limits.set('secFontSz', Math.max(1, Math.round((size * secondary) / primary)));
        }
      };
      if (start <= LEAST || holds(start)) continue;
      const size = largest(LEAST, start, (at) => {
        if (follows) { limit(at); run(); }
        return holds(at);
      });
      limit(size);
      changed = true;
    }
    if (!changed) break;
    run();
  }
}

// The largest whole number from `low`, which is taken to do, to below `high`, which does not.
function largest(low: number, high: number, does: (size: number) => boolean): number {
  while (high - low > 1) { const middle = Math.floor((low + high) / 2); if (does(middle)) low = middle; else high = middle; }
  return low;
}

// Sizes from the outside in: what no constraint says is as large as the box around it.
function resolve(box: Box): void {
  const { values, parent } = box, ratio = box.algorithm === 'composite' ? Number(box.parameters['ar'] ?? 0) : 0;
  constrain(box);
  // Both sides say the length as well.
  const between = (start: string, end: string): number | undefined => { const [from, to] = [values.get(start), values.get(end)]; return from !== undefined && to !== undefined ? to - from : undefined; };
  const { width: outerWidth, height: outerHeight } = parent?.inner ?? parent ?? { width: 0, height: 0 };
  let wide = Math.max(box.floor.w, finite(lengthOf(box, 'w') ?? between('l', 'r')) ?? outerWidth), high = Math.max(box.floor.h, finite(lengthOf(box, 'h') ?? between('t', 'b')) ?? outerHeight);
  // A space that nobody has given a size takes none.
  if (box.algorithm === 'sp' && !box.shape?.attributes['type'] && parent?.algorithm !== 'composite') [wide, high] = [values.has('w') ? wide : 0, values.has('h') ? high : 0];
  const scaleX = changed(box, 'custScaleX') ?? 1, scaleY = changed(box, 'custScaleY') ?? 1, isFixed = ratio > 0 && wide > 0 && high > 0;
  const unscaled = { w: wide, h: high };
  [wide, high] = [wide * scaleX, high * scaleY];
  delete box.inner;
  if (isFixed) {
    const fitted = wide / high > ratio ? { width: high * ratio, height: high } : { width: wide, height: wide / ratio };
    // In a row it takes no more than that. Elsewhere it stands in the middle of what it was given.
    if (parent?.algorithm === 'lin') { wide = fitted.width; high = fitted.height; } else box.inner = fitted;
  }
  if (isFixed || scaleX !== 1 || scaleY !== 1) {
    // What is in it goes by the size it has got, and what is beside it by the one it had before somebody changed it.
    const said = [values.get('w'), values.get('h')], { width: innerWidth, height: innerHeight } = box.inner ?? { width: wide, height: high };
    values.set('w', innerWidth); values.set('h', innerHeight);
    constrain(box, ({ of: { who } }) => who !== 'self');
    (['w', 'h'] as const).forEach((way, i) => { if (said[i] === undefined || said[i] === Infinity) values.delete(way); else values.set(way, scaleX !== 1 || scaleY !== 1 ? unscaled[way] : i ? high : wide); });
    if (said[1] === Infinity) values.set('h', Infinity);
  }
  box.width = wide; box.height = high;
  for (const one of box.children) resolve(one);
}

// How far it was moved: by parts of its own size, and by parts of that of the box next to it.
function movedBy(box: Box): { readonly x: number; readonly y: number } {
  const { children = [] } = box.parent ?? {}, next = children[children.indexOf(box) + 1], own = asLaidOut(box), beside = next ? asLaidOut(next) : own;
  return {
    x: (changed(box, 'custLinFactX') ?? 0) * box.width + (changed(box, 'custLinFactNeighborX') ?? 0) * (beside.width || own.width),
    y: (changed(box, 'custLinFactY') ?? 0) * box.height + (changed(box, 'custLinFactNeighborY') ?? 0) * (beside.height || own.height),
  };
}

const finite = (value: number | undefined): number | undefined => (value === Infinity ? undefined : value);

// Boxes that are as high as they are wide, or in another proportion, stay so where the room is lower than that.
function limitTied(box: Box): boolean {
  let limited = false;
  for (const { type, of, from, relation } of box.constraints) {
    if (type !== 'h' || from?.type !== 'w' || !of.name || from.name !== of.name || relation === 'gte' || relation === 'lte') continue;
    for (const one of chosen(box, of)) if (one.height > box.height + 0.01 && box.height > 0) {
      one.limits.set('w', (one.width * box.height) / one.height);
      limited = true;
    }
  }
  return limited;
}

// By whose size the boxes in one go, or those in them if they are only as large as these.
function ownersIn(box: Box, way: 'w' | 'h'): ReadonlySet<Box> {
  const found = new Set<Box>();
  for (const one of box.children) {
    const owner = one.owners.get(way);
    if (owner) found.add(owner); else for (const inner of ownersIn(one, way)) found.add(inner);
  }
  return found;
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
  if (isTree(box) || (!box.children.length && box.algorithm !== 'lin')) return;
  for (const one of box.children) measure(one, grows);
  constrain(box, ({ from, relation }) => from !== undefined && from.who !== 'self' && relation === 'gte');
  for (const one of box.children) for (const way of ['w', 'h'] as const) {
    const wanted = finite(one.values.get(way) ?? (one.floor[way] > 0 ? one.floor[way] : undefined)), side = way === 'w' ? 'width' : 'height';
    if (wanted !== undefined && wanted > one[side] && changed(one, way === 'w' ? 'custScaleX' : 'custScaleY') === undefined) one[side] = wanted;
  }
  const nested = box.algorithm === 'lin' && box.parent?.algorithm === 'lin';
  if (box.algorithm === 'composite') {
    // One that is as high as anything until its text says more. One in a circle that has no height is as high as what is in it.
    const isFree = box.height > (top(box).height || Infinity), isUnsaid = box.parent?.algorithm === 'cycle' && !box.values.has('h') && box.children.length > 0;
    if (!isFree && !isUnsaid && !grows.has(box, 'h')) return;
    const height = Math.max(...box.children.map((one) => (valueOf(one, 't') ?? 0) + one.height));
    if (isFree || isUnsaid || height > box.height) box.height = height;
  } else if (box.algorithm === 'lin') {
    const taken = rowSize(box);
    for (const [way, side] of [['w', 'width'], ['h', 'height']] as const) {
      // A row in a row takes no more than what is in it.
      if (nested || box.values.get(way) === Infinity || (grows.has(box, way) && (!box.values.has(way) || taken[side] > box[side]))) box[side] = taken[side];
    }
  } else return;
  const { width, height } = asLaidOut(box);
  if (box.values.has('w')) box.values.set('w', width);
  if (box.values.has('h')) box.values.set('h', height);
}

function position(box: Box): void {
  if (!isTree(box)) place(box); else if (!(box.parent && isTree(box.parent))) placeTree(box);
  for (const one of box.children) position(one);
}

// Texts that have one size.
function groupsOf(all: readonly Box[], texts: ReadonlyMap<Box, BoxText>): (among: ReadonlySet<Box>) => Box[][] {
  const leader = new Map<Box, Box>(), find = (box: Box): Box => { let at = box; while (leader.has(at)) at = leader.get(at)!; return at; };
  // What one constraint says of several, it says of them together: of the letters of what they are about, or below that.
  const isMeant = (box: Box, type: string): boolean => { const text = texts.get(box); return text !== undefined && isOnlyBelow(text) === (type === 'secFontSz'); };
  for (const box of all) for (const { type, of } of box.constraints) {
    if (!FONT.test(type)) continue;
    const [first, ...rest] = chosen(box, of).filter((one) => isMeant(one, type));
    for (const one of rest) { const [a, b] = [find(first!), find(one)]; if (a !== b) leader.set(b, a); }
  }
  return (among) => [...Map.groupBy(among, find).values()];
}

// ---- the shapes ----

const isTrue = (value: string | undefined): boolean => value === '1' || value === 'true';

function geometryOf({ shape }: Box): Geometry {
  const type = shape?.attributes['type'] ?? 'rect', adjust: Record<string, number> = {};
  for (const { attributes: { idx = '1', val } } of elements(child(shape, 'dgm:adjLst'), 'dgm:adj')) {
    // By number; the presets call a single one `adj`. Angles are in degrees.
    const value = Number(val);
    if (Number.isFinite(value)) adjust[`adj${idx}`] = Math.abs(value) > 1.5 ? value * 60000 : value * 100000;
  }
  const names = Object.keys(adjust), one = names.length === 1 && names[0] === 'adj1';
  return { preset: type === 'conn' || type === 'none' ? 'rect' : type, ...(names.length && { adjust: one ? { adj: adjust['adj1']!, adj1: adjust['adj1']! } : adjust }) };
}

const turnOf = (box: Box): number => (Number(box.shape?.attributes['rot'] ?? 0) + (box.values.get('turn') ?? 0) + Number(box.written?.settings['custAng'] ?? 0) / 60000) % 360;
const isSideways = (degrees: number): boolean => { const turned = ((degrees % 180) + 180) % 180; return turned >= 45 && turned < 135; };

// Where a box has its text: what the outline leaves, though it be turned.
function roomOf(box: Box, { presets }: DrawingEnvironment): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const { width, height } = box, turn = ((Math.round(turnOf(box) / 90) % 4) + 4) % 4, [across, down] = turn % 2 ? [height, width] : [width, height];
  const { x, y, width: wide, height: tall } = resolveGeometry(geometryOf(box), across, down, presets).textRect, right = across - x - wide, bottom = down - y - tall;
  const [left, top] = ([[x, y], [bottom, x], [right, bottom], [y, right]] as const)[turn as 0 | 1 | 2 | 3];
  return turn % 2 ? { x: left, y: top, width: tall, height: wide } : { x: left, y: top, width: wide, height: tall };
}

function shapesOf(root: Box, texts: ReadonlyMap<Box, BoxText>, { colors, style, context }: DiagramSource, environment: DrawingEnvironment, id: string): readonly Shape[] {
  const looks = readLooks(colors, style, environment.colors), ordered: { readonly box: Box; readonly connection?: Connection; readonly order: number }[] = [];
  const visit = (box: Box): void => {
    if (box.algorithm !== 'conn' || box.connection) ordered.push({ box, ...(box.connection && { connection: box.connection }), order: ordered.length });
    for (const one of box.firstOnTop ? [...box.children].reverse() : box.children) visit(one);
  };
  visit(root);

  // A text that stands apart from the shape it belongs to is that shape's text for PowerPoint.
  const captions = new Map<Box, Box>(), hidden = ordered.filter(({ box }) => texts.has(box) && isTrue(box.shape?.attributes['hideGeom']));
  for (const { box } of ordered) if ((box.algorithm === 'sp' && box.texts.length && box.shape?.attributes['type'] && !isTrue(box.shape.attributes['hideGeom'])) || box.connection) {
    const label = hidden.find((one) => (box.connection ? one.box.parent === box : one.box.parent === box.parent && one.box.texts[0] === box.texts[0]) && ![...captions.values()].includes(one.box));
    if (label) captions.set(box, label.box);
  }

  const isSeen = ({ box: { shape, algorithm }, connection }: (typeof ordered)[number]): boolean => {
    const { type = 'none', hideGeom } = shape?.attributes ?? {};
    return !isTrue(hideGeom) && (connection !== undefined || (algorithm !== 'conn' && type !== 'none' && type !== 'conn'));
  };
  const labels = new Map<string, number>(), seen = ordered.filter(isSeen), labelOf = ({ box }: { readonly box: Box }): string => box.written?.settings['presStyleLbl'] || box.label || (box.algorithm === 'conn' ? (box.connection?.arrow ? 'sibTrans2D1' : 'parChTrans1D2') : 'node1');
  const counts = new Map([...Map.groupBy(seen, labelOf)].map(([label, list]) => [label, list.length]));
  const spoken = new Set(captions.values());
  const shapes = ordered.flatMap((one): { readonly shape: Shape; readonly order: number; readonly moved: number }[] => {
    const { box, connection, order } = one, visible = isSeen(one), apart = captions.get(box), worded = apart ?? box, text = texts.get(worded);
    if ((!visible && !text) || spoken.has(box)) return [];
    const label = labelOf(one), index = labels.get(label) ?? 0, { presStyleIdx, presStyleCnt } = box.written?.settings ?? {};
    if (visible) labels.set(label, index + 1);
    const turn = connection ? 0 : turnOf(box), sideways = isSideways(turn), { x, y, width, height } = box, middle = { x: x + width / 2, y: y + height / 2 }, room = roomOf(worded, environment);
    const frame: Frame = connection?.frame ?? {
      x: sideways ? middle.x - height / 2 : x, y: sideways ? middle.y - width / 2 : y, width: sideways ? height : width, height: sideways ? width : height, ...(turn && { rotation: (turn + 360) % 360 }),
      ...(isTrue(box.written?.settings['custFlipHor']) && { flipH: true }), ...(isTrue(box.written?.settings['custFlipVert']) && { flipV: true }),
    };
    // Changes by hand stand with the box, and with the point itself in some files.
    const { geometry: _, ...own } = readLook(child(box.written?.element, 'dgm:spPr'), context), named = visible ? looks.of(label, Number(presStyleIdx ?? index), Number(presStyleCnt ?? counts.get(label) ?? 1)) : {};
    const byHand = readStyle(child(box.written?.element, 'dgm:style')), ends = connection?.ends;
    const look: ShapeLook = { ...named, ...(byHand && { style: byHand }), ...own, ...(ends && Object.keys(ends).length && { line: { ...ends, ...own.line } }) };
    const shape: Shape = {
      type: 'shape', id: `${id}${box.written?.id ?? `${box.name}/${box.point.id}`}`, frame, geometry: connection?.geometry ? { custom: connection.geometry } : connection?.arrow ?? geometryOf(box), ...look,
      ...(!visible && { fill: { type: 'none' }, line: { fill: { type: 'none' } } }),
      ...(text && { ...layOutText(worded, text, sizesOf(worded, text)), ...((turn || apart) && { textFrame: { x: worded.x + room.x, y: worded.y + room.y, width: room.width, height: room.height, ...(turn && { rotation: (360 - turn) % 360 }) } }) }),
      ...(text && !visible && { style: looks.of(label, 0, 1).style ?? {} }),
    };
    const moved = Number(box.shape?.attributes['zOrderOff'] ?? 0);
    return [{ shape, order: order + moved, moved }];
  });
  // One that is moved to where another is comes before that.
  return shapes.sort((a, b) => a.order - b.order || a.moved - b.moved).map(({ shape }) => shape);
}

// From places in the box around to places in the diagram, which nothing that somebody moved can leave.
function toWhole(box: Box, x: number, y: number, whole = box): void {
  const moved = movedBy(box), inside = (at: number, size: number, room: number): number => Math.max(0, Math.min(at, room - size));
  box.x += x;
  box.y += y;
  if (moved.x) box.x = inside(box.x + moved.x, box.width, whole.width);
  if (moved.y) box.y = inside(box.y + moved.y, box.height, whole.height);
  for (const one of box.children) toWhole(one, box.x, box.y, whole);
}

// An arrow or a line, and the text that stands on it: upright in the room that the arrow has for it.
function join(box: Box, { presets }: DrawingEnvironment): void {
  const connection = connect(box);
  if (!connection) { delete box.connection; return; }
  box.connection = connection;
  const { frame: { x, y, width, height, rotation = 0 }, arrow } = connection, sideways = isSideways(rotation), angle = (rotation * Math.PI) / 180;
  const room = arrow ? resolveGeometry(arrow, width, height, presets).textRect : { x: 0, y: 0, width, height };
  const [right, down] = [room.x + room.width / 2 - width / 2, room.y + room.height / 2 - height / 2];
  const middle = { x: x + width / 2 + right * Math.cos(angle) - down * Math.sin(angle), y: y + height / 2 + right * Math.sin(angle) + down * Math.cos(angle) };
  for (const one of box.children) {
    [one.width, one.height] = sideways ? [room.height, room.width] : [room.width, room.height];
    [one.x, one.y] = [middle.x - one.width / 2, middle.y - one.height / 2];
  }
}
