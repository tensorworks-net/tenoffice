// Lines made crisp, as Office has them on the screen: none is thinner than a pixel. And a border of half a point that falls
// between the pixels is smeared over two of them in gray, so straight ones are moved to the nearest.
import { maxOf, minOf } from '../../lists.ts';
import { lineOf, type Matrix, type PathData, type PathItem, type Stroke } from '../scene.ts';
import { type Pen, penFor } from './painter.ts';

// The item with its horizontal and vertical lines on pixels, where it has no others; or else as it is. Thin rectangles
// count as lines, for many borders are drawn as them. With the pen for its lines, unless it is what the canvas would take.
export function crisp(item: PathItem, matrix: Matrix): PathItem & { readonly pen?: Pen } {
  const { path, stroke } = item, [scaleX, b, c, scaleY, shiftX, shiftY] = matrix;
  if (b || c || !scaleX || !scaleY || !isUpright(path)) {
    const pen = stroke && penFor(matrix, lineOf(stroke).width);
    return pen ? { ...item, pen } : item;
  }
  if (stroke) return onPixels(item, stroke, matrix);
  if (path.length > 5) return item;
  const corners = path.flatMap((command) => (command[0] === 'M' || command[0] === 'L' ? [command] : []));
  const xs = corners.map(([, x]) => x), ys = corners.map(([, , y]) => y);
  const thin = Math.min((maxOf(xs) - minOf(xs)) * Math.abs(scaleX), (maxOf(ys) - minOf(ys)) * Math.abs(scaleY));
  if (!(thin > 0 && thin < THIN)) return item;
  // The near edge goes to a pixel, and the far one a whole number of pixels from it.
  const place = (values: readonly number[], scale: number, shift: number) => {
    const from = minOf(values), start = Math.round(from * scale + shift);
    return (value: number) => (value === from ? start - shift : start + Math.sign(scale) * Math.max(1, Math.round(Math.abs((value - from) * scale))) - shift) / scale;
  };
  return { ...item, path: moved(path, place(xs, scaleX, shiftX), place(ys, scaleY, shiftY)) };
}

// Strokes of upright lines. The middle of one of an odd number of pixels is in the middle of a pixel. Flat ends are between two,
// also those of dashes; others reach there from the middle of one.
function onPixels(item: PathItem, stroke: Stroke, [scaleX, , , scaleY, shiftX, shiftY]: Matrix): PathItem & { readonly pen: Pen } {
  const { path } = item, { width, cap, dashOffset } = lineOf(stroke), pixels = (scale: number): number => Math.max(1, Math.round(width * Math.abs(scale)));
  const along = pixels(scaleX), across = pixels(scaleY), isFlat = cap === 'butt', isOpen = isFlat && !path.some(([kind]) => kind === 'Z');
  const place = (value: number, scale: number, shift: number, middle: number): number => (Math.round(value * scale + shift - middle) + middle - shift) / scale;
  const placed = path.map((command, i) => {
    if (command[0] !== 'M' && command[0] !== 'L') return command;
    const [kind, x, y] = command, before = kind === 'L' ? path[i - 1] : undefined, after = path[i + 1]?.[0] === 'L' ? path[i + 1] : undefined;
    const next = isOpen && !(before && after) ? before ?? after : undefined, isLevel = next?.[2] === y; // of an end, the point it is joined to
    return [kind, place(x, scaleX, shiftX, next && isLevel ? 0 : (along % 2) / 2), place(y, scaleY, shiftY, next && !isLevel ? 0 : (across % 2) / 2)] as const;
  });
  // Snapping both ends onto the same pixel loses a round dot or a square
  // cap. Keep the direction and length of such a short stroke.
  const collapsed = !isFlat && path.length === 2 && placed[0]![1] === placed[1]![1] && placed[0]![2] === placed[1]![2];
  return { ...item, path: collapsed ? path : placed, stroke: { ...stroke, dashOffset: dashOffset + (isFlat && !isOpen ? (along % 2) / 2 * Math.min(1 / Math.abs(scaleX), width || Infinity) : 0) }, pen: { along, across, angle: 0 } };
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
