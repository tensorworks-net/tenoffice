// The ends of EMF+ lines: arrows, dots and shapes of one's own.
import type { Matrix, PathCommand, PathData } from '../paint/scene.ts';
import { ellipsePath } from './arcs.ts';
import { transformPath } from './clip.ts';
import { polygon, type Point, type PlusCap, type PlusPen } from './emfplus-objects.ts';

interface End {
  readonly path: PathData;                 // in widths of the line, from its end outwards along y
  readonly filled: boolean;
  readonly inset: number;                  // how much the line is shorter for it
}

const ARROW_LENGTH = 1.75;
const ANCHORS: Readonly<Record<number, End>> = { // LineCap…
  3: { path: polygon([[-0.5, 0], [0, 0.5], [0.5, 0]]), filled: true, inset: 0 },
  0x11: { path: polygon([[-0.75, -0.75], [0.75, -0.75], [0.75, 0.75], [-0.75, 0.75]]), filled: true, inset: 0 },
  0x12: { path: ellipsePath({ x: 0, y: 0, rx: 1, ry: 1 }), filled: true, inset: 0 },
  0x13: { path: polygon([[-1, 0], [0, -1], [1, 0], [0, 1]]), filled: true, inset: 0 },
  0x14: { path: polygon([[0, 0], [-1, -ARROW_LENGTH], [1, -ARROW_LENGTH]]), filled: true, inset: ARROW_LENGTH - 0.5 },
};

function endOf(cap: number | PlusCap): End | undefined {
  if (typeof cap === 'number') return ANCHORS[cap];
  const { scale } = cap;
  if (cap.type === 'cap') return { path: transformPath(cap.fill ?? cap.line ?? [], [scale, 0, 0, scale, 0, 0]), filled: cap.fill !== undefined, inset: cap.inset * scale };
  const side = (cap.width * scale) / 2, back = -cap.height * scale;
  if (!cap.filled) return { path: [['M', -side, back], ['L', 0, 0], ['L', side, back]], filled: false, inset: 0 };
  return { path: polygon([[0, 0], [-side, back], [0, back + cap.inset * scale], [side, back]]), filled: true, inset: Math.max(0, (cap.height - cap.inset) * scale - 0.5) };
}

export const commandsInCaps = ({ start, end }: PlusPen): number =>
  [start, end].reduce<number>((sum, cap) => sum + (typeof cap === 'object' && cap.type === 'cap' ? (cap.fill ?? cap.line ?? []).length : 5), 0);

// The path, a little shorter where something stands at its end, and what stands there.
export function lineEnds(path: PathData, pen: PlusPen, width: number): { readonly path: PathData; readonly ends: { readonly path: PathData; readonly filled: boolean }[] } {
  const start = endOf(pen.start), end = endOf(pen.end), ends: { path: PathData; filled: boolean }[] = [];
  if (!start && !end) return { path, ends };
  const result = [...path];
  const put = (shape: End, at: number, from: Point | undefined): void => {
    const command = result[at]!, [x, y] = lastPoint(command)!;
    const length = from ? Math.hypot(x - from[0], y - from[1]) : 0;
    if (!from || !length) return;
    const [outX, outY] = [(x - from[0]) / length, (y - from[1]) / length];
    const matrix: Matrix = [-outY * width, outX * width, outX * width, outY * width, x, y];
    ends.push({ path: transformPath(shape.path, matrix), filled: shape.filled });
    const inset = shape.inset * width, straight = result[Math.max(at, 1)]![0] === 'L';
    if (inset > 0 && length > inset && straight) result[at] = [command[0] as 'M' | 'L', x - outX * inset, y - outY * inset];
  };
  for (let first = 0; first < path.length;) {
    let next = first + 1;
    while (next < path.length && path[next]![0] !== 'M') next++;
    const closed = path[next - 1]![0] === 'Z';
    if (!closed && next - first > 1) {
      if (start) put(start, first, nearby(path[first + 1]!, lastPoint(path[first]!)!, false));
      if (end) put(end, next - 1, nearby(path[next - 1]!, lastPoint(path[next - 1]!)!, true) ?? lastPoint(path[next - 2]!));
    }
    first = next;
  }
  return { path: result, ends };
}

const lastPoint = (command: PathCommand): Point | undefined => (command.length === 1 ? undefined : (command.slice(-2) as unknown as Point));

// The point of a command next to one of its ends, for the direction there.
function nearby(command: PathCommand, end: Point, backwards: boolean): Point | undefined {
  const points: Point[] = [];
  for (let i = 1; i + 1 < command.length; i += 2) points.push([command[i] as number, command[i + 1] as number]);
  return (backwards ? points.reverse() : points).find(([x, y]) => Math.hypot(x - end[0], y - end[1]) > 1e-6);
}
