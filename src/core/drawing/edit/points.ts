// Editing the points of a shape. For that its geometry is taken as contours: points with the control points of the curves
// before and after them, on the page's scale. `editPoints` turns what a change makes of them back into a geometry, with a
// frame that fits; the functions at the end are such changes.
import type { CustomGeometry, Drawing, Frame, Geometry, GeometryCommand, GeometryPath } from '../model.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import type { Edit } from '../../document/op.ts';
import { pathBounds, union } from '../../paint/bounds.ts';
import type { PathCommand, PathData, Rect } from '../../paint/scene.ts';
import { fromEmu } from '../../units.ts';
import { Draft } from './draft.ts';
import { placedIn, setFrame, type DrawingOptions, type DrawingSelection } from './places.ts';
import { around, middle, turn, type Point } from './transform.ts';

export interface Node {
  readonly at: Point;
  readonly in?: Point;                     // control point of the curve that arrives; without both, a line
  readonly out?: Point;                    // and of the one that leaves
}

export interface Contour {
  readonly path: number;                   // which path of the geometry it belongs to: they may be filled differently
  readonly closed: boolean;
  readonly nodes: readonly Node[];
}

// ---- there and back ----

export function contoursOf(geometry: Geometry | undefined, width: number, height: number, options: DrawingOptions = {}): Contour[] {
  return resolveGeometry(geometry, width, height, options.presets).paths.flatMap(({ path }, index) => contoursIn(path, index));
}

const same = (a: Point, b: Point): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3;

export function contoursIn(path: PathData, index = 0): Contour[] {
  const contours: { path: number; closed: boolean; nodes: Node[] }[] = [];
  let nodes: Node[] = [];
  const arrive = (at: Point, out?: Point, into?: Point): void => {
    if (out) nodes[nodes.length - 1] = { ...nodes.at(-1)!, out };
    nodes.push(into ? { at, in: into } : { at });
  };
  for (const command of path) {
    if (command[0] === 'M') contours.push({ path: index, closed: false, nodes: nodes = [{ at: [command[1], command[2]] }] });
    else if (command[0] === 'L') arrive([command[1], command[2]]);
    else if (command[0] === 'C') arrive([command[5], command[6]], [command[1], command[2]], [command[3], command[4]]);
    else if (command[0] === 'Q') {
      const [, x, y, toX, toY] = command, [fromX, fromY] = nodes.at(-1)!.at; // the same curve with two control points
      arrive([toX, toY], [fromX + ((x - fromX) * 2) / 3, fromY + ((y - fromY) * 2) / 3], [toX + ((x - toX) * 2) / 3, toY + ((y - toY) * 2) / 3]);
    } else {
      const contour = contours.at(-1)!, first = nodes[0]!, last = nodes.at(-1)!;
      contour.closed = true;
      if (nodes.length > 1 && same(first.at, last.at)) { // closed by a curve that ends where it began
        nodes.pop();
        if (last.in) nodes[0] = { ...first, in: last.in };
      }
    }
  }
  return contours.filter(({ nodes }) => nodes.length > 0);
}

// As a path again.
export function pathOf(contours: readonly Contour[]): PathCommand[] {
  return contours.flatMap(({ nodes, closed }): PathCommand[] => {
    const to = (from: Node, node: Node): PathCommand => (from.out || node.in ? ['C', ...(from.out ?? from.at), ...(node.in ?? node.at), ...node.at] : ['L', ...node.at]);
    const [first, ...rest] = nodes;
    if (!first) return [];
    const last = nodes.at(-1)!, bent = closed && (last.out || first.in);
    return [['M', ...first.at], ...rest.map((node, i) => to(nodes[i]!, node)), ...(bent ? [to(last, first)] : []), ...(closed ? [['Z'] as const] : [])];
  });
}

const COMMANDS = { M: 'moveTo', L: 'lineTo', C: 'cubicTo', Q: 'quadTo', Z: 'close' } as const;

// The geometry of contours, which fills the box `bounds`. `paths` says how each path is filled.
function geometryOf(contours: readonly Contour[], bounds: Rect, looks: readonly Pick<GeometryPath, 'fill' | 'stroke'>[]): CustomGeometry {
  const place = (command: PathCommand): GeometryCommand => [COMMANDS[command[0]], ...command.slice(1).map((value, i) => fromEmu((value as number) - (i % 2 ? bounds.y : bounds.x)))] as unknown as GeometryCommand;
  return {
    paths: looks.flatMap((look, index): GeometryPath[] => {
      const commands = pathOf(contours.filter(({ path }) => path === index)).map(place);
      return commands.length ? [{ width: fromEmu(bounds.width), height: fromEmu(bounds.height), ...look, commands }] : [];
    }),
  };
}

const FILLED: Pick<GeometryPath, 'fill' | 'stroke'> = {};

// A shape's geometry and frame from contours on the page, as someone has drawn them.
export function drawn(contours: readonly Contour[], filled = true): { readonly geometry: Geometry; readonly frame: Frame } {
  const bounds = pathBounds(pathOf(contours));
  return { geometry: { custom: geometryOf(contours, bounds, [filled ? FILLED : { fill: 'none' }]) }, frame: bounds };
}

// ---- editing ----

export type PointChange = (contours: readonly Contour[]) => readonly Contour[];

// Gives the first selected shape new points, in the coordinates of its own box as it is now. Its frame becomes the box
// around them, so that none that stay are moved on the page.
export function editPoints<D>(document: D, selection: DrawingSelection, change: PointChange, options: DrawingOptions = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing, frame } of placedIn(document, selection, options, 'points').slice(0, 1)) {
    const geometry = geometryIn(drawing);
    if (!geometry) continue;
    const old = contoursOf(geometry, frame.width, frame.height, options), contours = change(old);
    if (contours === old || !contours.length) continue;
    const looks = resolveGeometry(geometry, frame.width, frame.height, options.presets).paths.map(({ fill, stroke }) => ({ ...(fill !== 'norm' && { fill }), ...(!stroke && { stroke }) }));
    // Around the control points too, which is the outline or a little more.
    const bounds = contours.map((contour) => pathBounds(pathOf([contour]))).reduce(union);
    const custom = geometryOf(contours, bounds, looks);
    draft.set([...path, 'geometry'], { custom });
    setFrame(draft, path, moved(frame, bounds));
  }
  return { ops: draft.ops, selection };
}

const geometryIn = (drawing: Drawing): Geometry | undefined => (drawing.type === 'shape' && !drawing.connector ? drawing.geometry ?? { preset: 'rect' } : drawing.type === 'picture' ? drawing.geometry ?? { preset: 'rect' } : undefined);

// The frame of a part of a frame's box, which stays where it is seen.
export function moved(frame: Frame, part: Rect): Frame {
  const [x, y] = middle(part), [centerX, centerY] = middle(frame);
  const [dx, dy] = turn([(x - frame.width / 2) * (frame.flipH ? -1 : 1), (y - frame.height / 2) * (frame.flipV ? -1 : 1)], frame.rotation ?? 0);
  return { ...frame, ...around([centerX + dx, centerY + dy], part.width, part.height) };
}

// ---- changes ----

export interface NodePlace {
  readonly contour: number;
  readonly node: number;
}

const withNode = (contours: readonly Contour[], { contour, node }: NodePlace, change: (node: Node, contour: Contour) => Node | undefined): readonly Contour[] => {
  const old = contours[contour], point = old?.nodes[node];
  const next = point && change(point, old);
  return next ? contours.with(contour, { ...old!, nodes: old!.nodes.with(node, next) }) : contours;
};

const plus = (point: Point | undefined, dx: number, dy: number): Point | undefined => point && [point[0] + dx, point[1] + dy];
const defined = (node: { at: Point; in?: Point | undefined; out?: Point | undefined }): Node => ({ at: node.at, ...(node.in && { in: node.in }), ...(node.out && { out: node.out }) });

// With its control points.
export const movePoint = (place: NodePlace, to: Point): PointChange => (contours) => withNode(contours, place, (node) => {
  const dx = to[0] - node.at[0], dy = to[1] - node.at[1];
  return defined({ at: to, in: plus(node.in, dx, dy), out: plus(node.out, dx, dy) });
});

// Smooth: the other one turns with it, so that there is no corner; symmetric: it is as far away as well.
export const moveControl = (place: NodePlace, side: 'in' | 'out', to: Point, keep: 'corner' | 'smooth' | 'symmetric' = 'corner'): PointChange => (contours) => withNode(contours, place, (node) => {
  const other = side === 'in' ? 'out' : 'in', opposite = node[other], [x, y] = node.at;
  const own = Math.hypot(to[0] - x, to[1] - y);
  if (keep === 'corner' || !opposite || !own) return { ...node, [side]: to };
  const scale = keep === 'symmetric' ? 1 : Math.hypot(opposite[0] - x, opposite[1] - y) / own;
  return { ...node, [side]: to, [other]: [x - (to[0] - x) * scale, y - (to[1] - y) * scale] };
});

const between = (a: Point, b: Point, share: number): Point => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];

// On the stretch after a point, without changing the outline.
export const addPoint = ({ contour, node }: NodePlace, share = 0.5): PointChange => (contours) => {
  const old = contours[contour], from = old?.nodes[node], next = (node + 1) % (old?.nodes.length || 1), to = old?.nodes[next];
  if (!old || !from || !to || (!old.closed && next === 0)) return contours;
  const nodes = [...old.nodes];
  let added: Node = { at: between(from.at, to.at, share) };
  if (from.out || to.in) {
    const [a, b, c, d] = [from.at, from.out ?? from.at, to.in ?? to.at, to.at];
    const [ab, bc, cd] = [between(a, b, share), between(b, c, share), between(c, d, share)];
    const [abc, bcd] = [between(ab, bc, share), between(bc, cd, share)];
    added = { at: between(abc, bcd, share), in: abc, out: bcd };
    nodes[node] = { ...from, out: ab };
    nodes[next] = { ...nodes[next]!, in: cd };
  }
  nodes.splice(node + 1, 0, added);
  return contours.with(contour, { ...old, nodes });
};

// A contour of which fewer than two points are left goes as a whole, but not the last one.
export const removePoint = ({ contour, node }: NodePlace): PointChange => (contours) => {
  const old = contours[contour];
  if (!old?.nodes[node]) return contours;
  if (old.nodes.length > 2) return contours.with(contour, { ...old, nodes: old.nodes.toSpliced(node, 1) });
  return contours.length > 1 ? contours.toSpliced(contour, 1) : contours;
};

// The stretch after a point: a curve, which starts out looking like the line, or a line.
export const setSegment = ({ contour, node }: NodePlace, to: 'line' | 'curve'): PointChange => (contours) => {
  const old = contours[contour], from = old?.nodes[node], next = (node + 1) % (old?.nodes.length || 1), end = old?.nodes[next];
  if (!old || !from || !end || (!old.closed && next === 0)) return contours;
  const nodes = [...old.nodes];
  nodes[node] = defined({ ...from, out: to === 'curve' ? from.out ?? between(from.at, end.at, 1 / 3) : undefined });
  nodes[next] = defined({ ...nodes[next]!, in: to === 'curve' ? end.in ?? between(from.at, end.at, 2 / 3) : undefined });
  return contours.with(contour, { ...old, nodes });
};

export const setClosed = (contour: number, closed: boolean): PointChange => (contours) =>
  (contours[contour] && contours[contour].closed !== closed ? contours.with(contour, { ...contours[contour], closed }) : contours);
