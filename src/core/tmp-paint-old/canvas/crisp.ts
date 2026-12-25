// Lines made crisp: a border of half a point that falls between the pixels of a screen is smeared over two of them in
// gray. Straight ones are moved to the nearest pixels, and are at least one wide.
import type { Matrix, PathData, PathItem } from '../scene.ts';

// The item with its horizontal and vertical lines on pixels, where it has no others; or else as it is. Thin rectangles
// count as lines, for many borders are drawn as them.
export function crisp(item: PathItem, [scaleX, b, c, scaleY, shiftX, shiftY]: Matrix): PathItem {
  if (b || c || !scaleX || !scaleY || !isUpright(item.path)) return item;
  const { path, stroke } = item;
  if (stroke) {
    const width = Math.max(1, Math.round(stroke.width * Math.abs(scaleX)));
    // The middle of a line of an odd number of pixels is in the middle of one.
    const middle = (width % 2) / 2;
    const place = (scale: number, shift: number) => (value: number) => (Math.round(value * scale + shift - middle) + middle - shift) / scale;
    return { ...item, path: moved(path, place(scaleX, shiftX), place(scaleY, shiftY)), stroke: { ...stroke, width: width / Math.abs(scaleX) } };
  }
  const xs = path.flatMap((command) => (command[0] === 'M' || command[0] === 'L' ? [command[1]] : [])), ys = path.flatMap((command) => (command[0] === 'M' || command[0] === 'L' ? [command[2]] : []));
  const thin = Math.min((Math.max(...xs) - Math.min(...xs)) * Math.abs(scaleX), (Math.max(...ys) - Math.min(...ys)) * Math.abs(scaleY));
  if (path.length > 5 || !(thin > 0 && thin < THIN)) return item;
  // The near edge goes to a pixel, and the far one a whole number of pixels from it.
  const place = (values: readonly number[], scale: number, shift: number) => {
    const from = Math.min(...values), start = Math.round(from * scale + shift);
    return (value: number) => (value === from ? start - shift : start + Math.sign(scale) * Math.max(1, Math.round(Math.abs((value - from) * scale))) - shift) / scale;
  };
  return { ...item, path: moved(path, place(xs, scaleX, shiftX), place(ys, scaleY, shiftY)) };
}

const THIN = 4;                            // pixels

function isUpright(path: PathData): boolean {
  let x = NaN, y = NaN;
  for (const command of path) {
    if (command[0] === 'Z') continue;
    if (command[0] !== 'M' && !(command[0] === 'L' && (command[1] === x || command[2] === y))) return false;
    [, x, y] = command;
  }
  return path.length > 1;
}

const moved = (path: PathData, x: (value: number) => number, y: (value: number) => number): PathData =>
  path.map((command) => (command[0] === 'M' || command[0] === 'L' ? [command[0], x(command[1]), y(command[2])] : command));
