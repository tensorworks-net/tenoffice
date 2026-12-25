// Lays out a diagram (SmartArt) for which its file has no drawing, as files from before Office 2010 and those that other
// programs wrote have none. ECMA-376 part 1, 21.4: the definition of a layout is a program that makes boxes of the
// data, with constraints on their sizes and rules for what may give way when there is not enough room.
import type { Fill, Frame, Geometry, Shape, ShapeLook } from '../model.ts';
import { child, elements, type XmlElement } from '../../package/xml.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import type { ReadContext } from '../ooxml/context.ts';
import { readLook, readStyle } from '../ooxml/look.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { boxesOf, type Box } from './boxes.ts';
import { chosen, constrain, valueOf, within } from './constraints.ts';
import { readData } from './data.ts';
import { connect, type Connection } from './lines.ts';
import { readLooks } from './looks.ts';
import { place } from './place.ts';
import { heightOf, layOutText, readBoxText, sizesOf, widestWord, type BoxText, type Sizes } from './text.ts';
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
  const data = readData(source.data), root = data && boxesOf(source.layout, data);
  if (!root || !(width > 0 && height > 0)) return [];
  const all = [root, ...within(root)], texts = new Map<Box, BoxText>();
  for (const box of all) {
    const text = box.shape && box.algorithm !== 'sp' ? readBoxText(box, source.context) : undefined;
    if (text) texts.set(box, text);
  }
  solve(root, texts, width, height, environment);
  return shapesOf(root, texts, source, environment, id);
}

// ---- the sizes ----

const FONT = /^(prim|sec)FontSz$/, LEAST = 5;

function solve(root: Box, texts: ReadonlyMap<Box, BoxText>, width: number, height: number, environment: DrawingEnvironment): void {
  const all = [root, ...within(root)], grows = new Set<Box>(), fonts = new Set<Box>(), together = groupsOf(all);
  const containers: { readonly box: Box; readonly targets: readonly Box[] }[] = [];
  for (const box of all) for (const { type = '', for: who = 'self', forName, ptType, val } of box.rules) {
    const targets = chosen(box, { who, ...(forName && { name: forName }), ...(ptType && ptType !== 'all' && { points: ptType }) });
    if (type === 'h' && val === 'INF') for (const one of targets) grows.add(one);
    if (FONT.test(type)) {
      for (const one of targets) if (texts.has(one)) fonts.add(one);
      if (who !== 'self') containers.push({ box, targets });
    }
  }

  // The text of a box as it is now, in a shape of its kind.
  const shapeFor = (box: Box, sizes = sizesOf(box, texts.get(box)!)): Shape => ({ type: 'shape', id: '', geometry: geometryOf(box), ...layOutText(box, texts.get(box)!, sizes) });
  const words = new Map<Box, number>();    // the widest word, at a size of 100
  const fits = (box: Box, sizes: Sizes): boolean => {
    const shape = shapeFor(box, sizes), room = roomOf(box, environment), { insetLeft = 0, insetRight = 0 } = shape.body ?? {}, { primary, secondary } = sizes;
    let widest = words.get(box);
    if (widest === undefined) words.set(box, widest = widestWord(shapeFor(box, { primary: 100, secondary: (100 * secondary) / primary }), environment));
    return (widest * primary) / 100 <= room.width - insetLeft - insetRight + 0.5 && heightOf({ ...shape, geometry: { preset: 'rect' } }, room.width, environment) <= room.height + 0.5;
  };

  let short = new Set<Box>();              // those with too little room for what is in them
  const run = (): void => {
    for (const box of all) box.values.clear();
    root.values.set('w', width);
    root.values.set('h', height);
    for (let round = 0; round < 2; round++) resolve(root);
    let grown = false;
    for (const box of all) if (grows.has(box) && texts.has(box)) {
      const needed = heightOf(shapeFor(box), box.width, environment);
      if (needed > box.height) { box.values.set('h', needed); grown = true; }
    }
    if (grown) { level(all); resolve(root, true); }
    short = new Set();
    position(root, short);
  };

  run();
  for (let round = 0; round < 8; round++) {
    let changed = false;
    for (const { box, targets } of containers) {
      if (!short.has(box) || !targets.length) continue;
      let low = LEAST, high = Math.max(...targets.map((one) => one.values.get('primFontSz') ?? one.values.get('secFontSz') ?? 65));
      if (high <= low) continue;
      // The largest size at which there is room. If there is none at all, sizes have nothing to do with it.
      const limit = (size: number): void => { for (const one of targets) for (const type of ['primFontSz', 'secFontSz']) one.limits.set(type, size); run(); };
      const before = targets.map((one) => new Map(one.limits));
      limit(low);
      if (short.has(box)) { targets.forEach((one, i) => { one.limits.clear(); for (const [type, size] of before[i]!) one.limits.set(type, size); }); run(); continue; }
      while (high - low > 1) { const middle = Math.floor((low + high) / 2); limit(middle); if (short.has(box)) high = middle; else low = middle; }
      limit(low);
      changed = true;
    }
    for (const group of together(fonts)) {
      let size = Math.min(...group.map((box) => sizesOf(box, texts.get(box)!).primary));
      const start = size;
      for (const box of group) {
        const { primary, secondary } = sizesOf(box, texts.get(box)!), sized = (at: number): Sizes => ({ primary: at, secondary: Math.max(1, Math.round((at * secondary) / primary)) });
        if (size <= LEAST || fits(box, sized(size))) continue;
        let low = LEAST, high = size;
        while (high - low > 1) { const middle = Math.floor((low + high) / 2); if (fits(box, sized(middle))) low = middle; else high = middle; }
        size = low;
      }
      if (size === start) continue;
      for (const { limits, values } of group) { limits.set('primFontSz', size); if (values.has('secFontSz') && !values.has('primFontSz')) limits.set('secFontSz', size); }
      changed = true;
    }
    if (!changed) break;
    run();
  }
}

// Sizes from the outside in: what no constraint says is as large as the box around it.
function resolve(box: Box, again = false): void {
  if (!again) constrain(box);
  box.width = finite(box.values.get('w')) ?? box.parent?.width ?? 0;
  box.height = finite(box.values.get('h')) ?? box.parent?.height ?? 0;
  const ratio = box.algorithm === 'composite' ? Number(box.parameters['ar'] ?? 0) : 0;
  if (ratio > 0 && !again) {
    [box.width, box.height] = box.width / box.height > ratio ? [box.height * ratio, box.height] : [box.width, box.width / ratio];
    box.values.set('w', box.width);
    box.values.set('h', box.height);
    constrain(box, ({ of: { who } }) => who !== 'self');
  }
  if (!box.values.has('w')) box.values.set('w', box.width);
  if (!box.values.has('h') && box.algorithm !== 'sp') box.values.set('h', box.height);
  for (const one of box.children) resolve(one, again);
  if (box.values.get('h') === Infinity && box.children.length) box.height = Math.max(...box.children.map((one) => one.height));
}
const finite = (value: number | undefined): number | undefined => (value === Infinity ? undefined : value);

// Boxes that are to be equally high are as high as the highest.
function level(all: readonly Box[]): void {
  for (const box of all) for (const { type, of, relation, from } of box.constraints) {
    if (type !== 'h' || relation !== 'equ' || from) continue;
    const same = chosen(box, of), most = Math.max(0, ...same.map((one) => one.values.get('h') ?? 0));
    for (const one of same) one.values.set('h', most);
  }
}

function position(box: Box, short: Set<Box>): void {
  if (isTree(box) && !(box.parent && isTree(box.parent))) { if (placeTree(box) < 1 - 1e-6) short.add(box); } else if (!isTree(box) && place(box) < 1 - 1e-6) short.add(box);
  for (const one of box.children) position(one, short);
}

// Texts that have one size: the definition says of some that they are equal.
function groupsOf(all: readonly Box[]): (among: ReadonlySet<Box>) => Box[][] {
  const leader = new Map<Box, Box>(), find = (box: Box): Box => { let at = box; while (leader.has(at)) at = leader.get(at)!; return at; };
  for (const box of all) for (const { type, of, relation } of box.constraints) {
    if (!FONT.test(type) || relation !== 'equ') continue;
    const [first, ...rest] = chosen(box, of);
    for (const one of rest) { const [a, b] = [find(first!), find(one)]; if (a !== b) leader.set(b, a); }
  }
  return (among) => [...Map.groupBy(among, find).values()];
}

// ---- the shapes ----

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
  toWhole(root, 0, 0);
  const visit = (box: Box): void => {
    if (box.algorithm === 'conn') {
      const connection = connect(box);
      if (connection) ordered.push({ box, connection, order: ordered.length });
      const { x = 0, y = 0, width = 0, height = 0 } = connection?.frame ?? {};
      for (const one of box.children) Object.assign(one, { x: x + (width - one.width) / 2, y: y + (height - one.height) / 2 });
    } else ordered.push({ box, order: ordered.length });
    for (const one of box.firstOnTop ? [...box.children].reverse() : box.children) visit(one);
  };
  visit(root);

  const isSeen = ({ box: { shape, algorithm }, connection }: (typeof ordered)[number]): boolean => {
    const { type = 'none', hideGeom = '0' } = shape?.attributes ?? {};
    return connection ? !['1', 'true'].includes(hideGeom) : algorithm !== 'conn' && type !== 'none' && type !== 'conn' && !['1', 'true'].includes(hideGeom);
  };
  const labels = new Map<string, number>(), seen = ordered.filter(isSeen), labelOf = ({ box: { label } }: { readonly box: Box }): string => label || 'node1';
  const counts = new Map([...Map.groupBy(seen, labelOf)].map(([label, list]) => [label, list.length]));
  const shapes = ordered.flatMap((one): { readonly shape: Shape; readonly order: number }[] => {
    const { box, connection, order } = one, visible = isSeen(one), text = texts.get(box);
    if (!visible && !text) return [];
    const label = labelOf(one), index = labels.get(label) ?? 0, { presStyleIdx, presStyleCnt } = box.written?.settings ?? {};
    if (visible) labels.set(label, index + 1);
    const turn = connection ? 0 : turnOf(box), sideways = isSideways(turn), { x, y, width, height } = box, middle = { x: x + width / 2, y: y + height / 2 }, room = roomOf(box, environment);
    const frame: Frame = connection?.frame ?? {
      x: sideways ? middle.x - height / 2 : x, y: sideways ? middle.y - width / 2 : y, width: sideways ? height : width, height: sideways ? width : height, ...(turn && { rotation: (turn + 360) % 360 }),
      ...(['1', 'true'].includes(box.written?.settings['custFlipHor'] ?? '') && { flipH: true }), ...(['1', 'true'].includes(box.written?.settings['custFlipVert'] ?? '') && { flipV: true }),
    };
    // Changes by hand stand with the box, and with the point itself in some files.
    const { geometry: _, ...own } = readLook(child(box.written?.element, 'dgm:spPr'), context), named = visible ? looks.of(label, Number(presStyleIdx ?? index), Number(presStyleCnt ?? counts.get(label) ?? 1)) : {};
    const byHand = readStyle(child(box.written?.element, 'dgm:style')), picture = pictureOf(box), ends = connection?.ends;
    const look: ShapeLook = { ...named, ...(byHand && { style: byHand }), ...(picture && { fill: picture }), ...own, ...(ends && Object.keys(ends).length && { line: { ...ends, ...own.line } }) };
    const shape: Shape = {
      type: 'shape', id: `${id}${box.written?.id ?? `${box.name}/${box.point.id}`}`, frame, geometry: connection?.geometry ? { custom: connection.geometry } : connection?.arrow ?? geometryOf(box), ...look,
      ...(!visible && { fill: { type: 'none' }, line: { fill: { type: 'none' } } }),
      ...(text && { ...layOutText(box, text, sizesOf(box, text)), ...(turn && { textFrame: { x: x + room.x, y: y + room.y, width: room.width, height: room.height } }) }),
      ...(text && !visible && { style: looks.of(label, 0, 1).style ?? {} }),
    };
    return [{ shape, order: order + Number(box.shape?.attributes['zOrderOff'] ?? 0) }];
  });
  return shapes.sort((a, b) => a.order - b.order).map(({ shape }) => shape);
}

// From places in the box around to places in the diagram.
function toWhole(box: Box, x: number, y: number): void {
  box.x += x;
  box.y += y;
  for (const one of box.children) toWhole(one, box.x, box.y);
}

// A box for a picture that nobody has put in shows an empty frame in PowerPoint's editor alone.
function pictureOf({ shape }: Box): Fill | undefined {
  return shape && ['1', 'true'].includes(shape.attributes['blipPhldr'] ?? '') ? { type: 'none' } : undefined;
}
