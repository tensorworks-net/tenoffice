// Connectors: lines whose ends hold on to connection sites of shapes, and follow them. An elbow or curved connector is
// one of four presets, by how many bends it needs; which one, turned and mirrored how, follows from where its ends are
// and which way they leave their shapes.
import type { Connector, Drawing, Frame, Geometry, Shape } from '../model.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import { frameMatrix } from '../geometry/transform.ts';
import type { Path } from '../../document/op.ts';
import { transformPoint } from '../../paint/scene.ts';
import type { Draft } from './draft.ts';
import { everyDrawing } from './ids.ts';
import { drawingAt, everyPlaced, setFrame, type DrawingOptions, type Placed } from './places.ts';
import { around, turn, type Point } from './transform.ts';

export interface ConnectorEnd {
  readonly at: Point;
  readonly out?: number;                   // the way from the shape at that place, in degrees; absent: the end is free
}

// ---- sites ----

// Where on the page connectors attach to a drawing. The order counts: a connector names its site by number.
export function sitesOf(drawing: Drawing, frame: Frame, { presets }: DrawingOptions = {}): Required<ConnectorEnd>[] {
  const geometry = drawing.type === 'shape' || drawing.type === 'picture' ? drawing.geometry : undefined;
  const matrix = frameMatrix(frame), mirrored = !frame.flipH !== !frame.flipV;
  return resolveGeometry(geometry, frame.width, frame.height, presets).sites.map(({ x, y, angle }) => {
    const own = frame.flipH ? 180 - angle : angle;
    return { at: transformPoint(matrix, x, y), out: wrap((frame.rotation ?? 0) + (frame.flipV ? -own : own)) };
  });
}

const wrap = (degrees: number): number => ((degrees % 360) + 360) % 360;
const quarter = (degrees: number): number => wrap(Math.round(degrees / 90) * 90);

// ---- routes ----

const CLEARANCE = 18;                      // how far a connector goes from a shape before it turns back
const LEAST = 0.1;                         // bends are given as shares of the width, which must therefore not be nothing

// The frame and geometry that lead a connector from one place to another, in the style of the geometry it has.
export function route(start: ConnectorEnd, end: ConnectorEnd, geometry: Geometry | undefined): { readonly frame: Frame; readonly geometry: Geometry } {
  const preset = geometry && 'preset' in geometry ? geometry.preset : 'line';
  const family = /^(bent|curved)Connector/.exec(preset)?.[0];
  const [x, y] = [end.at[0] - start.at[0], end.at[1] - start.at[1]];
  const center: Point = [start.at[0] + x / 2, start.at[1] + y / 2];
  if (!family) return { frame: { ...around(center, Math.abs(x), Math.abs(y)), ...(x < 0 && { flipH: true }), ...(y < 0 && { flipV: true }) }, geometry: geometry ?? { preset } };

  // Turned so that it leaves to the right.
  const out = quarter(start.out ?? (Math.abs(x) >= Math.abs(y) ? (x < 0 ? 180 : 0) : y < 0 ? 270 : 90));
  const [dx, dy] = turn([x, y], -out).map((value) => Math.round(value * 1e6) / 1e6) as [number, number];
  const facing = end.out === undefined ? (dx > 0 ? 180 : dy > 0 ? 270 : 90) : quarter(end.out - out);
  const bends = bendsOf(dx, dy, facing);
  const width = bends.length ? least(dx) : dx, height = bends.length > 1 ? least(dy) : dy;
  const form = `${family}${bends.length + 2}`;
  const adjust = Object.fromEntries(bends.map((at, i) => [`adj${i + 1}`, Math.round((at / (i % 2 ? height : width)) * 100_000)]));
  const plain = !bends.length || (bends.length === 1 && facing === 180); // as the preset is by itself, but for where someone put its bend
  return {
    frame: { ...around(center, Math.abs(width), Math.abs(height)), rotation: out, ...(width < 0 && { flipH: true }), ...(height < 0 && { flipV: true }) },
    geometry: !plain ? { preset: form, adjust } : form === preset && isBetween(geometry) ? geometry! : { preset: form },
  };
}

const isBetween = (geometry: Geometry | undefined): boolean => {
  const { adj1 = 50_000 } = (geometry && 'preset' in geometry && geometry.adjust) || {};
  return adj1 >= 0 && adj1 <= 100_000;
};

const least = (extent: number): number => (Math.abs(extent) < LEAST ? (extent < 0 ? -LEAST : LEAST) : extent);

// Leaving to the right from 0, 0: where it turns, in turn sideways and up or down, on its way to dx, dy, which is left
// in the direction `facing`.
function bendsOf(dx: number, dy: number, facing: number): number[] {
  if (facing === 180) return dx > 0 ? [dx / 2] : [CLEARANCE, dy / 2, dx - CLEARANCE];
  if (facing === 0) return [Math.max(dx, 0) + CLEARANCE];
  const down = facing === 270 ? 1 : -1;    // it arrives from above, going down, or from below
  if (dx > 0 && dy * down > 0) return [];
  const between = dy * down > 2 * CLEARANCE ? dy / 2 : (Math.min(dy * down, 0) - CLEARANCE) * down;
  return [dx > 2 * CLEARANCE ? dx / 2 : CLEARANCE, between];
}

// ---- following ----

export const isConnector = (drawing: Drawing): drawing is Shape & { readonly connector: Connector } => drawing.type === 'shape' && drawing.connector !== undefined;

export function endsOf(frame: Frame): readonly [Point, Point] {
  const matrix = frameMatrix(frame);
  return [transformPoint(matrix, 0, 0), transformPoint(matrix, frame.width, frame.height)];
}

const near = (a: Point, b: Point): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;

// After drawings have moved: leads the connectors that hold on to them to where their sites are now. A connector that was
// moved away from a shape lets go of it. Returns the paths of those that were led elsewhere.
export function followConnectors(draft: Draft<unknown>, list: Path, moved: readonly Path[], options: DrawingOptions): Path[] {
  const ids = new Set(moved.flatMap((path) => Array.from(everyDrawing([drawingAt(draft.document, path)!]), ({ id }) => id)));
  const all = [...everyPlaced(draft.document, list, options)];
  if (!all.some(({ drawing }) => isConnector(drawing))) return [];
  const byId = new Map(all.map((placed) => [placed.drawing.id, placed]));
  return all.filter(({ path, drawing, frame }) => {
    if (!isConnector(drawing)) return false;
    const { start, end } = drawing.connector, own = ids.has(drawing.id);
    if (![start, end].some((to) => to && ids.has(to.shape)) && !own) return false;
    const here = endsOf(frame);
    const held = ([['start', start, here[0]], ['end', end, here[1]]] as const).map(([side, to, at]): ConnectorEnd => {
      const shape = to && byId.get(to.shape);
      if (!to || !shape) return { at };
      const site = siteAt(shape, to.site, options);
      if (site && (!own || ids.has(to.shape) || near(site.at, at))) return site;
      draft.set([...path, 'connector', side], undefined);
      return { at };
    });
    return lead(draft, path, frame, held[0]!, held[1]!);
  }).map(({ path }) => path);
}

export interface SitePlace {
  readonly shape: string;                  // its id
  readonly site: number;
}

// The connection site nearest to a point on the page, for the end of a connector that is being dragged there.
export function nearestSite(document: unknown, list: Path, [x, y]: Point, tolerance: number, options: DrawingOptions = {}): (SitePlace & Required<ConnectorEnd>) | undefined {
  let best: (SitePlace & Required<ConnectorEnd>) | undefined, distance = tolerance;
  for (const { drawing, frame } of everyPlaced(document, list, options)) {
    if (drawing.type === 'group' || isConnector(drawing)) continue;
    for (const [site, end] of sitesOf(drawing, frame, options).entries()) {
      const away = Math.hypot(end.at[0] - x, end.at[1] - y);
      if (away > distance) continue;
      distance = away;
      best = { shape: drawing.id, site, ...end };
    }
  }
  return best;
}

export const siteAt = ({ drawing, frame }: Placed, site: number, options: DrawingOptions): ConnectorEnd | undefined => sitesOf(drawing, frame, options)[site];

// Leads a connector from one end to another. False if it was there already.
export function lead(draft: Draft<unknown>, path: Path, frame: Frame, start: ConnectorEnd, end: ConnectorEnd): boolean {
  const [from, to] = endsOf(frame);
  if (near(from, start.at) && near(to, end.at)) return false;
  const { geometry } = drawingAt(draft.document, path) as Shape;
  const next = route(start, end, geometry);
  setFrame(draft, path, next.frame);
  draft.set([...path, 'geometry'], next.geometry);
  return true;
}
