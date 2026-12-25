// A diagram's layout is a small program (ECMA-376 part 1, 21.4.2): nested boxes, repeated for each of some points of the
// data and chosen by conditions. This runs it, and gives the boxes, not yet placed.
import { entryOf, setEntry } from '../../entries.ts';
import { child, elements, type XmlElement } from '../../package/xml.ts';
import type { Connection } from './lines.ts';
import { DEFAULTS, depthOf, isNode, select, type DiagramData, type Point } from './data.ts';

export interface Box {
  readonly name: string;
  readonly depth: number;
  readonly point: Point;                   // that it is made for
  readonly written?: Point;                // what the file has for it: changes by hand, the label of its looks
  readonly parent?: Box;
  readonly children: Box[];
  readonly label: string;                  // of the looks in the colors and the style of the diagram
  readonly firstOnTop: boolean;
  readonly moveWith?: string;              // the name of its leader, see `leaderOf`
  readonly constraints: Constraint[];
  readonly rules: Readonly<Record<string, string>>[];
  readonly defaults: Record<string, string>; // of variables
  readonly values: Map<string, number>;    // what the constraints come to, in points
  readonly limits: Map<string, number>;    // of font sizes: larger ones were too large
  readonly raised: Map<string, number>;    // the parts of another length that rules have made its own lengths, for its text
  readonly owners: Map<string, Box>;       // the boxes around it by whose size each value goes: when they give less, it is less
  readonly absent: Map<string, number>;    // the same for boxes in it that there could be, by name: others may refer to them
  readonly sayers: Map<string, Box>;       // whose constraint each value is from
  readonly said: Map<string, number>;      // font sizes that the text itself has, by which its margins go
  readonly least: { w: number; h: number }; // as large as its text or its boxes need
  readonly most: { h: number };            // how high its text may be, where that is less than the box
  readonly floor: { w: number; h: number }; // no smaller than that, where nothing says how large
  algorithm: string;
  parameters: Readonly<Record<string, string>>;
  shape?: XmlElement;
  texts: readonly Point[];                 // the points whose texts it shows
  isAboutFirst?: boolean;                  // the first of those is what it is about, and the others are below that
  // How much smaller the boxes in it had to become.
  scaleX: number;
  scaleY: number;
  // And how much smaller it was made in the end, when it was placed.
  shrunk: number;
  // The room that a fixed ratio of its sides leaves to what is in it, in the middle.
  inner?: { readonly width: number; readonly height: number };
  // In a row it takes no more than that, and others go by it.
  fitted?: { readonly w: number; readonly h: number };
  connection?: Connection;                 // of those that connect others
  // The place, in the parent's box at first, in the diagram's in the end.
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Constraint {
  readonly type: string;
  readonly of: Which;
  readonly from?: Which & { readonly type: string };
  readonly relation: string;               // 'none', 'equ', 'gte', 'lte'
  readonly value: number;
  readonly factor: number;
}
export interface Which {
  readonly who: string;                    // 'self', 'ch', 'des'
  readonly name?: string;
  readonly points?: string;
}

const NOBODY: readonly Point[] = [];
const MOST = 4000, DEEPEST = 60;           // boxes: a definition may repeat itself without end

export function boxesOf(definition: XmlElement, data: DiagramData): Box | undefined {
  const start = child(definition, 'dgm:layoutNode'), named = new Map<string, XmlElement>();
  if (!start) return undefined;
  const collect = (element: XmlElement): void => {
    for (const one of elements(element)) {
      if (one.name === 'dgm:forEach' && one.attributes['name']) named.set(one.attributes['name'], one);
      collect(one);
    }
  };
  collect(start);

  let count = 0;
  const used = new Map<string, number>();
  const build = (element: XmlElement, point: Point, parent: Box | undefined, depth: number): Box => {
    count++;
    const { name = '', styleLbl: label = '', chOrder, moveWith } = element.attributes, key = `${name} ${point.id}`, turn = used.get(key) ?? 0;
    used.set(key, turn + 1);
    const box: Box = {
      name, depth: (parent?.depth ?? -1) + 1, point, label, firstOnTop: chOrder === 't',
      children: [], constraints: [], rules: [], defaults: {}, algorithm: '', parameters: {}, texts: NOBODY,
      values: new Map(), limits: new Map(), raised: new Map(), owners: new Map(), absent: new Map(), sayers: new Map(), said: new Map(),
      least: { w: 0, h: 0 }, most: { h: Infinity }, floor: { w: -Infinity, h: -Infinity },
      scaleX: 1, scaleY: 1, shrunk: 1, x: 0, y: 0, width: 0, height: 0,
      ...(moveWith && { moveWith }), ...(parent && { parent }), ...(data.presented(name, point)[turn] && { written: data.presented(name, point)[turn]! }),
    };
    fill(box, element, point, depth);
    // One for text that does not say whose has that of its own point.
    if (box.texts === NOBODY && box.algorithm === 'tx') box.texts = [point];
    return box;
  };
  const fill = (box: Box, content: XmlElement, point: Point, depth: number): void => {
    if (depth > DEEPEST) return;
    for (const element of elements(content)) {
      const { attributes } = element;
      switch (element.name) {
        case 'dgm:varLst': for (const one of elements(element)) setEntry(box.defaults, one.name.slice(4), one.attributes['val'] ?? entryOf(DEFAULTS, one.name.slice(4)) ?? ''); break;
        case 'dgm:alg':
          box.algorithm = attributes['type'] ?? '';
          box.parameters = Object.fromEntries([...elements(element, 'dgm:param')].map((one) => [one.attributes['type'] ?? '', one.attributes['val'] ?? '']));
          break;
        case 'dgm:shape': box.shape = element; break;
        case 'dgm:presOf': box.texts = select(point, attributes); box.isAboutFirst = /self$/i.test(attributes['axis']?.trim() ?? ''); break;
        case 'dgm:constrLst': for (const one of elements(element, 'dgm:constr')) box.constraints.push(constraint(one.attributes)); break;
        case 'dgm:ruleLst': for (const one of elements(element, 'dgm:rule')) box.rules.push(one.attributes); break;
        case 'dgm:choose': {
          const chosen = [...elements(element)].find((one) => one.name === 'dgm:else' || holds(box, point, one.attributes));
          if (chosen) fill(box, chosen, point, depth + 1);
          break;
        }
        case 'dgm:forEach': {
          const loop = attributes['ref'] ? named.get(attributes['ref']) : element;
          if (loop) for (const one of select(point, loop.attributes)) if (count < MOST) fill(box, loop, one, depth + 1);
          break;
        }
        case 'dgm:layoutNode': if (count < MOST) box.children.push(build(element, point, box, depth + 1)); break;
      }
    }
  };
  return build(start, data.root, undefined, 0);
}

function constraint(attributes: Readonly<Record<string, string>>): Constraint {
  const { type = '', for: who = 'self', forName, ptType, op = 'none', val = '0', fact = '1' } = attributes, factor = Number(fact);
  const { refType = 'none', refFor = 'self', refForName, refPtType } = attributes;
  const which = (of: string, name: string | undefined, points: string | undefined): Which =>
    ({ who: of, ...(name && { name }), ...(points && points !== 'all' && { points }) });
  return {
    type, of: which(who, forName, ptType), relation: op, value: val === 'INF' ? Infinity : Number(val) || 0, factor: Number.isFinite(factor) ? factor : 1,
    ...(refType !== 'none' && { from: { ...which(refFor, refForName, refPtType), type: refType } }),
  };
}

// ---- conditions ----

function holds(box: Box, point: Point, attributes: Readonly<Record<string, string>>): boolean {
  const { func = 'cnt', arg = 'none', op = 'equ', val = '' } = attributes;
  if (func === 'var') return compare(variable(box, arg), op, val);
  const found = select(point, attributes), [first] = found;
  const alike = first?.parent?.children.filter((one) => (isNode(first) ? isNode(one) : one.type === first.type));
  const nodes = alike ?? (first ? [first] : []), position = first ? nodes.indexOf(first) + 1 : 0;
  switch (func) {
    case 'pos': return compare(position, op, val);
    case 'revPos': return compare(first ? nodes.length - position + 1 : 0, op, val);
    case 'posEven': return compare(position % 2 === 0 ? 1 : 0, op, val);
    case 'posOdd': return compare(position % 2, op, val);
    case 'depth': return compare(depthOf(point), op, val);
    case 'maxDepth': return compare(Math.max(0, ...found.filter(isNode).map(depthOf)) - depthOf(lastStart(point, attributes)), op, val);
    default: return compare(found.length, op, val);
  }
}

// Where the last step of an axis such as `root des` begins.
function lastStart(point: Point, { axis = '', ptType = '' }: Readonly<Record<string, string>>): Point {
  const before = axis.trim().split(/\s+/).slice(0, -1);
  return (before.length ? select(point, { axis: before.join(' '), ptType })[0] : undefined) ?? point;
}

// As set in the file for the box or the nearest around it that has such a variable. In a diagram that was edited it is
// the point of the box that says it.
export function variable(box: Box, name: string): string {
  for (let at: Box | undefined = box; at; at = at.parent) {
    const value = entryOf(at.written?.variables, name) ?? (Object.hasOwn(at.defaults, name) ? entryOf(at.point.variables, name) : undefined) ?? entryOf(at.defaults, name);
    if (value !== undefined) return value;
  }
  return entryOf(DEFAULTS, name) ?? '';
}

const TRUTH: Readonly<Record<string, string>> = { true: '1', on: '1', false: '0', off: '0' };
function compare(has: string | number, op: string, wanted: string): boolean {
  const a = Number(has), b = Number(wanted);
  if (op === 'equ' || op === 'neq') {
    const isSame = Number.isNaN(a) || Number.isNaN(b) ? (entryOf(TRUTH, String(has)) ?? String(has)) === (entryOf(TRUTH, wanted) ?? wanted) : a === b;
    return isSame === (op === 'equ');
  }
  return op === 'gt' ? a > b : op === 'lt' ? a < b : op === 'gte' ? a >= b : a <= b;
}

// What somebody changed on a single box: numbers in thousandths of a percent.
export function changed({ written }: Box, name: string): number | undefined {
  const value = Number(entryOf(written?.settings, name) ?? NaN) / 100000;
  return Number.isFinite(value) ? value : undefined;
}

// Whether its text says itself how large it is: such letters do not shrink.
export const hasOwnSize = ({ said }: Box): boolean => said.has('primFontSz');

// The box that takes this one along when somebody moves it.
export const leaderOf = ({ moveWith, parent }: Box): Box | undefined => (moveWith ? parent?.children.find(({ name }) => name === moveWith) : undefined);
export const isMoved = (box: Box): boolean => ['custLinFactX', 'custLinFactY', 'custLinFactNeighborX', 'custLinFactNeighborY'].some((name) => changed(box, name));

// How large a box would be if nobody had made it larger or smaller by hand.
export const asLaidOut = (box: Box): { readonly width: number; readonly height: number } =>
  ({ width: box.width / (scaled(box, 'custScaleX') || 1), height: box.height / (scaled(box, 'custScaleY') || 1) });

// By how much somebody made it larger. An arrow between boxes only becomes longer where it is drawn: they stay in their places.
export const scaled = (box: Box, name: 'custScaleX' | 'custScaleY'): number => (box.algorithm === 'conn' ? undefined : changed(box, name)) ?? 1;
