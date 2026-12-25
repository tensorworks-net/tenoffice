// The camera that looks at a shape (a:scene3d). Seen from afar, a flat shape is only turned, pressed together and slanted,
// and a matrix can do that. With the perspective cameras what is nearer is also larger, which no matrix can do: they are
// taken for cameras far away. The depth of the shape is not drawn.
import { child, parseXml, type XmlElement } from '../../package/xml.ts';
import { IDENTITY, multiply, rotation, translation, type Matrix, type Rect } from '../../paint/scene.ts';

type Turn = readonly [latitude: number, longitude: number, revolution: number];

const LEAN = 35.264; // of a cube of which one sees three sides alike
// Cameras that are not here look straight at the shape.
const TURNS: Readonly<Record<string, Turn>> = {
  isometricLeftDown: [LEAN, 45, 0], isometricRightUp: [LEAN, 315, 0], isometricTopUp: [-LEAN, 315, 60], isometricTopDown: [-LEAN, 45, 300],
  isometricLeftUp: [-LEAN, 45, 0], isometricRightDown: [-LEAN, 315, 0], isometricBottomDown: [LEAN, 315, 300], isometricBottomUp: [LEAN, 45, 60],
  isometricOffAxis1Left: [18, 64, 0], isometricOffAxis1Right: [18, 334, 0], isometricOffAxis1Top: [301.3, 306.5, 57.6],
  isometricOffAxis2Left: [18, 26, 0], isometricOffAxis2Right: [18, 296, 0], isometricOffAxis2Top: [301.3, 53.5, 302.4],
  perspectiveLeft: [0, 20, 0], perspectiveRight: [0, 340, 0], perspectiveAbove: [340, 0, 0], perspectiveBelow: [20, 0, 0],
  perspectiveContrastingLeftFacing: [10.4, 43.9, 356.4], perspectiveContrastingRightFacing: [10.4, 316.1, 3.6],
  perspectiveHeroicExtremeLeftFacing: [8.1, 34.5, 357.1], perspectiveHeroicExtremeRightFacing: [8.1, 325.5, 2.9],
  perspectiveRelaxedModerately: [324.8, 0, 0], perspectiveRelaxed: [309.6, 0, 0],
};

const cameras = new Map<string, Matrix>();

// How the plane of the page is seen, about the middle of a box; undefined where it is seen straight on.
export function cameraMatrix(scene3d: string | undefined, { x, y, width, height }: Rect): Matrix | undefined {
  if (!scene3d) return undefined;
  let matrix = cameras.get(scene3d);
  if (!matrix) cameras.set(scene3d, matrix = seen(turnOf(scene3d)));
  return matrix === IDENTITY ? undefined : multiply(translation(x + width / 2, y + height / 2), multiply(matrix, translation(-x - width / 2, -y - height / 2)));
}

function turnOf(xml: string): Turn {
  let root: XmlElement;
  try {
    root = parseXml(`<x>${xml}</x>`);
  } catch {
    return [0, 0, 0];
  }
  const camera = child(root, 'a:scene3d', 'a:camera'), own = child(camera, 'a:rot');
  const angle = (name: string): number => (Number(own?.attributes[name]) || 0) / 60_000;
  return own ? [angle('lat'), angle('lon'), angle('rev')] : TURNS[camera?.attributes['prst'] ?? ''] ?? [0, 0, 0];
}

// Turned about the upright axis, then toward the viewer, and at last in the plane, counterclockwise.
function seen([latitude, longitude, revolution]: Turn): Matrix {
  if (!latitude && !longitude && !revolution) return IDENTITY;
  const [cosine, sine] = rotation(longitude), [upright, lean] = rotation(latitude);
  return multiply(rotation(-revolution), [cosine, sine * lean, 0, upright, 0, 0]);
}
