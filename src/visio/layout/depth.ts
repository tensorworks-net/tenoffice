// Visio stores the same effects as DrawingML in individual ShapeSheet cells.
// MS-VSDX 2.4.4.26–38, 254 and 294–297. Lengths here are in paper inches.
import type { Point } from '../../core/drawing/geometry/path.ts';
import type { Bevel, Depth, Turn } from '../../core/drawing/paint/depth/scene.ts';
import type { Space } from '../../core/drawing/paint/depth/space.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { invertMatrix, transformPoint, type Matrix } from '../../core/paint/scene.ts';
import { colorAt } from '../resolve/colors.ts';
import { INCH, matrixOf, matrixOnPage, type PageSize } from '../resolve/pages.ts';
import type { SheetView } from '../resolve/sheets.ts';

const BEVELS = ['', 'circle', 'relaxedInset', 'cross', 'coolSlant', 'angle', 'softRound', 'convex', 'slope', 'divot', 'riblet', 'hardEdge', 'artDeco'];
const LIGHTS = ['', 'threePt', 'balanced', 'soft', 'harsh', 'flood', 'contrasting', 'morning', 'sunrise', 'sunset', 'chilly', 'freezing', 'flat', 'twoPt', 'glow', 'brightRoom'];
const MATERIALS = ['', 'matte', 'warmMatte', 'plastic', 'metal', 'dkEdge', 'softEdge', 'flat', 'legacyWireframe', 'powder', 'translucentPowder', 'clear'];
const CAMERAS = ['orthographicFront', 'orthographicFront', 'perspectiveFront', 'obliqueTopLeft', 'obliqueTopRight', 'obliqueBottomLeft', 'obliqueBottomRight'];
const degrees = (angle: number): number => angle * 180 / Math.PI;
const length = (view: SheetView, name: string, usual = 0) => Math.max(0, Math.min(1584, view.number(name, usual / INCH) * INCH));

function edge(view: SheetView, side: 'Top' | 'Bottom', type: number): Bevel | undefined {
  const preset = BEVELS[type];
  if (!preset) return undefined;
  const width = length(view, `Bevel${side}Width`, 6), height = length(view, `Bevel${side}Height`, 6);
  return width && height ? { preset, width, height } : undefined;
}

function settings(view: SheetView): Depth | undefined {
  const top = view.number('BevelTopType'), bottom = view.number('BevelBottomType'), rotation = view.number('RotationType');
  if (!rotation && !top && !bottom) return undefined;
  const bevel = edge(view, 'Top', top), backBevel = edge(view, 'Bottom', bottom);
  // The X setting turns the shape about the vertical axis and Y about
  // the horizontal. The other way round is the order of camera angles.
  const turn: Turn = rotation ? [degrees(view.number('RotationYAngle')), degrees(view.number('RotationXAngle')), degrees(view.number('RotationZAngle'))] : [0, 0, 0];
  const field = rotation === 2 ? Math.min(120, degrees(view.number('Perspective'))) : 0;
  const camera = rotation === 2 && field <= 0 ? 'orthographicFront' : CAMERAS[rotation] ?? 'orthographicFront';
  const extrusion = top || bottom ? length(view, 'BevelDepthSize') : 0, contour = top || bottom ? length(view, 'BevelContourSize') : 0;
  const extrusionColor = extrusion && colorAt(view, 'BevelDepthColor'), contourColor = contour && colorAt(view, 'BevelContourColor');
  const light = LIGHTS[view.number('BevelLightingType')] || 'threePt', material = MATERIALS[view.number('BevelMaterialType')] || 'warmMatte';
  return {
    camera, turn, zoom: 1, ...(field > 0 && { fieldOfView: field }),
    height: rotation ? Math.max(-4000, Math.min(4000, view.number('DistanceFromGround') * INCH)) : 0,
    light, lightFrom: 't', lightTurn: [0, 0, view.number('BevelLightingAngle')], material,
    extrusion, ...(extrusionColor && { extrusionColor }), contour, ...(contourColor && { contourColor }),
    ...(bevel && { bevel }), ...(backBevel && { backBevel }),
  };
}

// Painting and picking use the same camera. The optional painter is loaded
// only for drawings whose shapes, masters or styles include a 3-D effect.
const known = new WeakMap<object, { readonly scale: number; readonly space?: Space }>();
export function spaceFor(view: SheetView, { scale }: PageSize, environment: DrawingEnvironment): Space | undefined {
  if (!environment.space) return undefined;
  const prior = known.get(view.identity);
  if (prior?.scale === scale) return prior.space;
  const depth = settings(view);
  const space = depth && environment.space(depth, { x: 0, y: 0, width: view.number('Width') * scale, height: view.number('Height') * scale });
  known.set(view.identity, { scale, ...(space && { space }) });
  return space;
}

export interface Projection {
  readonly thickness: number;
  readonly back: boolean;
  at(x: number, y: number, z?: number): Point;
  from(x: number, y: number): Point;
}

// The camera acts in the local coordinates of each shape before it is put
// on the page. An enclosing group may in turn have a camera of its own.
export function projectionOf(view: SheetView, page: PageSize, environment: DrawingEnvironment, flatText = false): Projection | undefined {
  if (!environment.space) return undefined;
  const parent = view.parent && projectionOf(view.parent, page, environment);
  const space = flatText ? undefined : spaceFor(view, page, environment);
  if (!parent && (!space || space.view.isStraight)) return undefined;
  const matrix = parent ? matrixOf(view, page) : matrixOnPage(view, page), inverse = invertMatrix(matrix);
  const thickness = space?.depth.extrusion ?? 0, back = !!space?.isTurnedAway, face = back ? -thickness : 0;
  return {
    thickness, back,
    at(x, y, z = face) {
      const here = space ? transformPoint(matrix, ...space.view.at(x, y, z)) : transformPoint(matrix, x, y);
      return parent ? parent.at(...here) : here;
    },
    from(x, y) {
      const here = parent ? transformPoint(inverse, ...parent.from(x, y)) : transformPoint(inverse, x, y);
      return space ? space.view.onPlane(...here, face) : here;
    },
  };
}

// Selection rectangles have a single matrix. Under perspective use the
// local scale and orientation at the centre of the label.
export function atCentre(projection: Projection, x: number, y: number): Matrix {
  const [u, v] = projection.at(x, y), [l, t] = projection.at(x - 0.5, y), [r, b] = projection.at(x + 0.5, y);
  const [a, c] = projection.at(x, y - 0.5), [d, e] = projection.at(x, y + 0.5);
  return [r - l, b - t, d - a, e - c, u - x * (r - l) - y * (d - a), v - x * (b - t) - y * (e - c)];
}
