// What a diagram (SmartArt) is about: points in a tree, with the transitions between them, and what is set for how they
// are presented. ECMA-376 part 1, 21.4.3.
import { entryOf, setEntry } from '../../entries.ts';
import { chooseAlternates } from '../../package/opc.ts';
import { child, elements, type XmlElement } from '../../package/xml.ts';

export interface Point {
  readonly id: string;
  readonly type: string;                   // 'doc', 'node', 'asst', 'parTrans', 'sibTrans', 'pres'
  readonly element: XmlElement;
  readonly settings: Readonly<Record<string, string>>;
  readonly variables: Readonly<Record<string, string>>;
  readonly parent?: Point;
  readonly children: readonly Point[];     // each with the transition from its parent before it and that to the next after it
}

export interface DiagramData {
  readonly root: Point;
  // What the file has for the box of this name that presents this point; the n-th of them.
  presented(name: string, of: Point): readonly Point[];
}

type Growing = { -readonly [K in keyof Point]: K extends 'children' ? Point[] : Point[K] };

const UNDERSTOOD: ReadonlySet<string> = new Set(['a14']); // points with formulas in their texts are there a second time without

export function readData(file: XmlElement): DiagramData | undefined {
  const element = chooseAlternates(file, UNDERSTOOD);
  const points = new Map<string, Growing>(), presented = new Map<string, Growing[]>();
  let root: Growing | undefined;
  for (const pt of elements(child(element, 'dgm:ptLst'), 'dgm:pt')) {
    const { modelId: id = '', type = 'node' } = pt.attributes, set = child(pt, 'dgm:prSet'), settings = set?.attributes ?? {};
    const variables: Record<string, string> = {};
    for (const { name, attributes } of elements(child(set, 'dgm:presLayoutVars'))) setEntry(variables, name.slice(4), attributes['val'] ?? entryOf(DEFAULTS, name.slice(4)) ?? '');
    const point: Growing = { id, type, element: pt, settings, variables, children: [] };
    points.set(id, point);
    if (type === 'doc') root ??= point;
    if (type === 'pres') {
      const key = `${settings['presName']} ${settings['presAssocID']}`, list = presented.get(key);
      if (list) list.push(point); else presented.set(key, [point]);
    }
  }
  if (!root) return undefined;

  const joined = [...elements(child(element, 'dgm:cxnLst'), 'dgm:cxn')].map(({ attributes }) => attributes).filter(({ type = 'parOf' }) => type === 'parOf');
  for (const { srcId = '', destId = '', parTransId = '', sibTransId = '' } of joined.sort((a, b) => Number(a['srcOrd'] ?? 0) - Number(b['srcOrd'] ?? 0))) {
    const parent = points.get(srcId), own = points.get(destId);
    if (!parent || !own || own.parent || own === root || isWithin(parent, own)) continue; // damaged, or a loop
    for (const point of [points.get(parTransId), own, points.get(sibTransId)]) {
      if (!point || point.parent) continue;
      point.parent = parent;
      parent.children.push(point);
    }
  }
  return { root, presented: (name, of) => presented.get(`${name} ${of.id}`) ?? [] };
}

const isWithin = (point: Point, of: Point): boolean => { for (let at: Point | undefined = point; at; at = at.parent) if (at === of) return true; return false; };

// The values of variables that an element without one stands for, 21.4.4 and the schema.
export const DEFAULTS: Readonly<Record<string, string>> = {
  dir: 'norm', hierBranch: 'std', orgChart: '0', chMax: '-1', chPref: '-1', bulletEnabled: '0', animOne: 'one', animLvl: 'none', resizeHandles: 'rel',
};

export const isNode = ({ type }: Point): boolean => type === 'node' || type === 'asst';
export const depthOf = (point: Point): number => { let depth = 0; for (let at = point.parent; at; at = at.parent) depth++; return depth; };
export const isEmpty = ({ element }: Point): boolean => element.children.length === 0;

// ---- walking the tree ----

const TYPES: Readonly<Record<string, (point: Point) => boolean>> = {
  all: () => true, node: isNode, norm: ({ type }) => type === 'node', nonNorm: ({ type }) => type !== 'node',
  asst: ({ type }) => type === 'asst', nonAsst: ({ type }) => type === 'node',
  doc: ({ type }) => type === 'doc', parTrans: ({ type }) => type === 'parTrans', sibTrans: ({ type }) => type === 'sibTrans', pres: ({ type }) => type === 'pres',
};

export const isType = (point: Point, wanted: string): boolean => (entryOf(TYPES, wanted) ?? TYPES['all']!)(point);

function* below({ children }: Point): Generator<Point> {
  for (const point of children) { yield point; yield* below(point); }
}
const above = (point: Point): Point[] => (point.parent ? [point.parent, ...above(point.parent)] : []);
const siblings = (point: Point): readonly Point[] => point.parent?.children ?? [point];
const topOf = (point: Point): Point => above(point).at(-1) ?? point;

const AXES: Readonly<Record<string, (point: Point) => readonly Point[]>> = {
  none: () => [], self: (point) => [point], ch: ({ children }) => children, des: (point) => [...below(point)], desOrSelf: (point) => [point, ...below(point)],
  par: ({ parent }) => (parent ? [parent] : []), ancst: above, ancstOrSelf: (point) => [point, ...above(point)], root: (point) => [topOf(point)],
  followSib: (point) => siblings(point).slice(siblings(point).indexOf(point) + 1), precedSib: (point) => siblings(point).slice(0, siblings(point).indexOf(point)),
  follow: (point) => { const all = [...below(topOf(point))]; return all.slice(all.indexOf(point) + 1); },
  preced: (point) => { const all = [...below(topOf(point))]; return all.slice(0, Math.max(0, all.indexOf(point))); },
};

// The points that the attributes of a forEach, a presOf or an if lead to: one step after the other.
export function select(from: Point, attributes: Readonly<Record<string, string>>): Point[] {
  const { axis = 'none', ptType = 'all', cnt = '0', st = '1', step = '1', hideLastTrans = '1' } = attributes, listed = (list: string): string[] => list.trim().split(/\s+/);
  const axes = listed(axis), types = listed(ptType), counts = listed(cnt), starts = listed(st), steps = listed(step), hides = listed(hideLastTrans);
  return axes.reduce<Point[]>((points, name, i) => {
    const wanted = types[i] ?? 'all', hidesLast = !['0', 'false'].includes(hides[i] ?? hides[0]!);
    const start = Number(starts[i] ?? 1), count = Number(counts[i] ?? 0) || Infinity, by = Number(steps[i] ?? 1) || 1;
    return points.flatMap((point) => {
      const isHidden = (one: Point): boolean => hidesLast && name !== 'self' && one.type === 'sibTrans' && siblings(one).at(-1) === one;
      const found = (entryOf(AXES, name)?.(point) ?? []).filter((one) => isType(one, wanted) && !isHidden(one)), result: Point[] = [];
      for (let at = start < 0 ? found.length + start : start - 1; at >= 0 && at < found.length && result.length < count; at += by) result.push(found[at]!);
      return result;
    });
  }, [from]);
}
