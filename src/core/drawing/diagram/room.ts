// The outline of a diagram's box and the room that it leaves for text, turned boxes and the arrows between them included.
import type { Frame, Geometry } from '../model.ts';
import { child, elements } from '../../package/xml.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import { isSideways } from '../geometry/transform.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { changed, type Box } from './boxes.ts';
import { connect } from './lines.ts';

type Room = Pick<Box, 'x' | 'y' | 'width' | 'height'>;

export function geometryOf({ shape, values }: Box): Extract<Geometry, { preset: string }> {
  const type = shape?.attributes['type'] ?? 'rect', adjust: Record<string, number> = {};
  for (const { attributes: { idx = '1', val } } of elements(child(shape, 'dgm:adjLst'), 'dgm:adj')) {
    // Angles are in degrees, and all others shares.
    const value = Number(val);
    if (Number.isFinite(value)) adjust[`adj${idx}`] = value * (Math.abs(value) > 1.5 ? 60000 : 100000);
  }
  // They have numbers here, and the presets call a single one `adj`.
  // Those of a pyramid's levels are as steep as that.
  for (const [name, slope] of [['adj', 'slope'], ['adj1', 'slope1'], ['adj2', 'slope2']] as const) if (values.has(slope)) adjust[name] = values.get(slope)!;
  const names = Object.keys(adjust);
  if (names.length === 1 && names[0] === 'adj1') adjust['adj'] = adjust['adj1']!;
  return { preset: type === 'conn' || type === 'none' ? 'rect' : type, ...(names.length && { adjust }) };
}

const handTurnOf = ({ written }: Box): number => Number(written?.settings['custAng'] ?? 0) / 60000;
const shapeTurnOf = ({ shape }: Box): number => Number(shape?.attributes['rot'] ?? 0);
export const turnOf = (box: Box): number => (shapeTurnOf(box) + (box.values.get('turn') ?? 0) + handTurnOf(box)) % 360;
// How far its text is turned back: so that it is upright, or at least not upside down where the box goes along a circle.
// What somebody turned by hand turns the text as well.
export function textTurnOf({ shape, values, parameters: { autoTxRot = 'upr' } }: Box): number {
  const own = Number(shape?.attributes['rot'] ?? 0), path = values.get('turn') ?? 0;
  if (autoTxRot === 'none') return 0;
  return ((path ? -Math.round((own + path) / 90) * 90 : -own) % 360 + 360) % 360;
}

// Where a box has its text, from its corner: what the outline leaves, though it be turned.
export function roomOf(box: Box, { presets }: DrawingEnvironment): Room {
  const turn = ((Math.round(turnOf(box) / 90) % 4) + 4) % 4, isAcross = turn % 2 === 1;
  const [width, height] = isAcross ? [box.height, box.width] : [box.width, box.height], { textRect } = resolveGeometry(geometryOf(box), width, height, presets);
  const right = width - textRect.x - textRect.width, bottom = height - textRect.y - textRect.height;
  const [x, y] = turn === 0 ? [textRect.x, textRect.y] : turn === 1 ? [bottom, textRect.x] : turn === 2 ? [right, bottom] : [textRect.y, right];
  return { x, y, width: isAcross ? textRect.height : textRect.width, height: isAcross ? textRect.width : textRect.height };
}

// An arrow or a line, and the text that stands on it: upright in the room that the arrow has for it.
export function join(box: Box, { presets }: DrawingEnvironment): void {
  const found = connect(box);
  if (!found) { delete box.connection; return; }
  const connection = found.arrow ? { ...found, frame: turned(found.frame, box) } : found;
  box.connection = connection;
  const { frame: { x, y, width, height, rotation = 0 }, arrow } = connection, angle = (rotation * Math.PI) / 180;
  const room = arrow ? resolveGeometry(arrow, width, height, presets).textRect : { x: 0, y: 0, width, height };
  const right = room.x + room.width / 2 - width / 2, down = room.y + room.height / 2 - height / 2;
  const middleX = x + width / 2 + right * Math.cos(angle) - down * Math.sin(angle), middleY = y + height / 2 + right * Math.sin(angle) + down * Math.cos(angle);
  for (const one of box.children) {
    [one.width, one.height] = isSideways(rotation) ? [room.height, room.width] : [room.width, room.height];
    [one.x, one.y] = [middleX - one.width / 2, middleY - one.height / 2];
  }
}

// An arrow has its shape's own turn, a triangle that points up say, and that of somebody who also made it longer or thicker, all about its middle.
function turned({ x, y, width, height, rotation = 0 }: Frame, box: Box): Frame {
  const own = shapeTurnOf(box), [across, down] = isSideways(own) ? [height, width] : [width, height];
  const wide = across * (changed(box, 'custScaleX') ?? 1), high = down * (changed(box, 'custScaleY') ?? 1), turn = (rotation + own + handTurnOf(box) + 720) % 360;
  return { x: x + (width - wide) / 2, y: y + (height - high) / 2, width: wide, height: high, ...(turn && { rotation: turn }) };
}
