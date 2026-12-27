// Where a menu goes, and how it is one shape with what it hangs from: a button above or below it, or a row of another menu beside it.
// Both are square where they meet, and the corners between them curve in. Where one goes hardly past the other, there is half of that
// for its own corner and half for the curve.
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}

export type Corner = 'top-left' | 'top-right' | 'bottom-right' | 'bottom-left';
// A square that is filled but for a circle around one of its corners.
export interface Curve {
  readonly left: number;
  readonly top: number;
  readonly size: number;
  readonly around: Corner;
  readonly ofMenu?: true;                  // in the color of the menu that the row is in, whose edge it goes on from
}
export interface Joined {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly room: number;                   // the most that it can be high
  readonly corners: Readonly<Record<Corner, number>>;
  readonly curves: readonly Curve[];
  readonly square: readonly Corner[];      // what it hangs from is square there
  readonly menuSquare: readonly Corner[];  // and so is the menu that the row is in
}

export const GAP = 8;                      // to the edges of the window
const ROUND = 8;

const curveOf = (past: number): number => (past < 1 ? 0 : Math.min(ROUND, past / 2));
const clamp = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));

// Under its button from the same edge on, or from the other one where there is more room, and above it where there is none below. It is
// never less wide than the button.
export function hung(from: Box, { width: wanted, height }: Size, window: Size): Joined {
  const width = Math.max(wanted, from.right - from.left);
  const isUp = from.bottom + Math.min(height, 200) > window.height && from.top > window.height - from.bottom;
  const left = from.left + width + GAP <= window.width ? from.left : Math.max(Math.min(GAP, from.left), Math.min(from.right - width, window.width - width - GAP));
  const room = (isUp ? from.top : window.height - from.bottom) - GAP;
  const before = curveOf(from.left - left), after = curveOf(left + width - from.right), y = (size: number): number => (isUp ? from.top : from.bottom - size);
  return {
    left, width, room, top: isUp ? from.top - Math.min(height, room) : from.bottom,
    corners: isUp ? { 'top-left': ROUND, 'top-right': ROUND, 'bottom-right': after, 'bottom-left': before } : { 'top-left': before, 'top-right': after, 'bottom-right': ROUND, 'bottom-left': ROUND },
    curves: [
      ...(before ? [{ left: from.left - before, top: y(before), size: before, around: isUp ? 'bottom-left' : 'top-left' } as const] : []),
      ...(after ? [{ left: from.right, top: y(after), size: after, around: isUp ? 'bottom-right' : 'top-right' } as const] : []),
    ],
    square: isUp ? ['top-left', 'top-right'] : ['bottom-left', 'bottom-right'],
    menuSquare: [],
  };
}

// To which side of a menu those of its rows open, which their arrows say before any is open. To the right, unless there may not be room
// for one and there is more on the left. What is beside a menu itself goes on in the same direction, for the other is where that menu is.
export type Way = 'left' | 'right';
const WIDE = 320;                          // about the widest of them
export const wayOf = ({ left, right }: Pick<Box, 'left' | 'right'>, window: Size, before?: Way): Way =>
  before ?? (window.width - right - GAP >= Math.min(WIDE, left - GAP) ? 'right' : 'left');

// Beside a row, on the side that its menu's arrows show if it fits there, and else on the other. The row is halfway down its side as far as the
// window lets it. Where there is room on neither side, as on a phone, it lies over the menu and is a shape of its own.
export function beside(row: Box, menu: Box, { width, height }: Size, window: Size, way: Way = wayOf(menu, window)): Joined {
  const fits = { right: row.right + width + GAP <= window.width, left: row.left - width >= GAP }, isRight = fits[way] ? way === 'right' : fits.right, room = window.height - 2 * GAP;
  if (!fits.right && !fits.left) {
    return {
      left: Math.max(GAP, window.width - width - GAP), top: clamp(row.top, GAP, Math.max(GAP, window.height - Math.min(height, room) - GAP)), width, room,
      corners: { 'top-left': ROUND, 'top-right': ROUND, 'bottom-right': ROUND, 'bottom-left': ROUND }, curves: [], square: [], menuSquare: [],
    };
  }
  const high = row.bottom - row.top, tall = Math.max(Math.min(height, room), high);
  const middle = Math.max(Math.min(GAP, row.top), Math.min(row.top - Math.round((tall - high) / 2), Math.max(window.height - GAP, row.bottom) - tall));
  // What nearly ends where the menu does ends there: a step of a few pixels is no shape.
  const top = [menu.bottom - tall, menu.top].find((level) => Math.abs(level - middle) < ROUND && level >= GAP && level <= row.top && level + tall >= row.bottom && level + tall <= window.height - GAP) ?? middle, bottom = top + tall;
  const above = row.top - top, below = bottom - row.bottom, over = menu.top - top, under = bottom - menu.bottom;
  // Level with the menu's edge it is one edge. Past it, the menu's edge curves into its side as the row's does.
  const isLevel = (past: number): boolean => Math.abs(past) < 1;
  const own = (reach: number, past: number): number => (reach <= 1 || isLevel(past) ? 0 : past > 0 ? curveOf(past) : Math.min(ROUND, reach));
  const [near, far]: readonly [Way, Way] = isRight ? ['left', 'right'] : ['right', 'left'];
  const curve = (size: number, y: 'above' | 'below', at: number, ofMenu?: true): Curve => ({
    left: isRight ? row.right - size : row.left, top: y === 'above' ? at - size : at, size, around: `${y === 'above' ? 'top' : 'bottom'}-${near}`, ...(ofMenu && { ofMenu }),
  });
  const upper = Math.min(ROUND, above), lower = Math.min(ROUND, below);
  return {
    left: isRight ? row.right : row.left - width, top, width, room,
    corners: { [`top-${near}`]: own(above, over), [`bottom-${near}`]: own(below, under), [`top-${far}`]: ROUND, [`bottom-${far}`]: ROUND } as Record<Corner, number>,
    curves: [
      ...(above > 1 ? [curve(upper, 'above', row.top)] : []), ...(below > 1 ? [curve(lower, 'below', row.bottom)] : []),
      ...(curveOf(over) ? [curve(curveOf(over), 'above', menu.top, true)] : []), ...(curveOf(under) ? [curve(curveOf(under), 'below', menu.bottom, true)] : []),
    ],
    square: [`top-${far}`, `bottom-${far}`],
    menuSquare: [...(over > -1 ? [`top-${far}` as const] : []), ...(under > -1 ? [`bottom-${far}` as const] : [])],
  };
}
