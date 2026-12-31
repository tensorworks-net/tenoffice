// Visio splits a compound pen across its width. Dashes follow its middle
// even at a bend. The gaps show whatever was painted underneath the line.
import { ellipticalArc } from '../../core/drawing/geometry/arc.ts';
import { distance, flatten, type Point, type Polyline } from '../../core/drawing/geometry/path.ts';
import { compoundBands } from '../../core/drawing/paint/outline.ts';
import type { Item, PathCommand, PathData, Stroke } from '../../core/paint/scene.ts';
import { closedStroke } from './lines.ts';

const TYPES = [undefined, compoundBands('double'), compoundBands('thickThin'), compoundBands('thinThick'), compoundBands('triple')];
const MAX_DASHES = 20_000, MAX_COMMANDS = 1_000_000;

// Split before setting the bands apart. Walking the offset lines separately
// would put the dash ends at different places on either side of a corner.
function dashesOf(lines: readonly Polyline[], { dash, dashOffset = 0 }: Stroke): readonly Polyline[] | undefined {
  if (!dash?.length) return lines;
  const parts: { points: Point[]; closed: boolean }[] = [];
  for (const { points, closed } of lines) {
    if (points.length < 2) continue;
    const start = parts.length;
    let index = dashOffset < 0 ? dash.length - 1 : 0, left = dashOffset < 0 ? -dashOffset : dash[0]!;
    let part: Point[] | undefined;
    for (let i = 1; i < points.length + Number(closed); i++) {
      const a = points[i - 1]!, b = points[i % points.length]!, length = distance(a, b);
      let from = a;
      for (let pos = 0; pos < length;) {
        const end = Math.min(length, pos + left);
        if (end <= pos || parts.length >= MAX_DASHES) return undefined;
        const to: Point = end === length ? b : [a[0] + (b[0] - a[0]) * end / length, a[1] + (b[1] - a[1]) * end / length];
        if (!(index % 2)) {
          if (!part) {
            part = [from];
            parts.push({ points: part, closed: false });
          }
          part.push(to);
        }
        left -= end - pos;
        if (left < 1e-8) {
          index = (index + 1) % dash.length;
          left = dash[index]!;
          part = undefined;
        }
        from = to;
        pos = end;
      }
    }
    const first = parts[start], last = parts.at(-1);
    if (closed && first && last && first.points[0] === points[0] && last.points.at(-1) === points[0]) {
      last.points.pop();
      if (first === last) first.closed = true;
      else {
        first.points = last.points.concat(first.points);
        parts.pop();
      }
    }
  }
  return parts;
}

function appendArc(out: PathCommand[], x: number, y: number, radius: number, from: number, turn: number): void {
  for (const curve of ellipticalArc(x, y, radius, radius, from, turn)) out.push(['C', ...curve]);
}

// Draw both sides of a band in opposite directions. This gives a single
// nonzero fill for the pen, including its unsplit semicircular caps.
function bandSide(out: PathCommand[], { points, closed }: Polyline, normals: Point[], offset: number, reverse: boolean, stroke: Stroke): void {
  const n = points.length, extend = stroke.cap === 'square' ? stroke.width / 2 : 0;
  for (let j = 0; j < n; j++) {
    const i = reverse ? n - 1 - j : j, [x, y] = points[i]!, kind = !j && (closed || !reverse) ? 'M' : 'L';
    const a = normals[i ? i - 1 : n - 1], b = normals[i];
    if (!a || !b) {
      const [nx, ny] = (a ?? b)!, by = a ? extend : -extend;
      out.push([kind, x + nx * offset + ny * by, y + ny * offset - nx * by]);
      continue;
    }
    const dot = a[0] * b[0] + a[1] * b[1], cross = a[0] * b[1] - a[1] * b[0];
    if (cross * offset < 0 && (dot < -0.5 || stroke.join === 'round' && dot < 0.99)) {
      const from = reverse ? b : a, to = reverse ? a : b;
      out.push([kind, x + from[0] * offset, y + from[1] * offset]);
      if (stroke.join === 'round') appendArc(out, x, y, Math.abs(offset), Math.atan2(from[1] * offset, from[0] * offset), Math.atan2(reverse ? -cross : cross, dot));
      else out.push(['L', x + to[0] * offset, y + to[1] * offset]);
    } else {
      const by = offset / Math.max(0.125, 1 + dot);
      out.push([kind, x + (a[0] + b[0]) * by, y + (a[1] + b[1]) * by]);
    }
  }
  if (closed || reverse) out.push(['Z']);
}

function splitStroke(path: PathData, stroke: Stroke, bands: NonNullable<ReturnType<typeof compoundBands>>): PathData | undefined {
  const parts = dashesOf(flatten(path, 0.05), stroke);
  if (!parts) return undefined;
  const out: PathCommand[] = [], half = stroke.width / 2;
  for (const part of parts) {
    const { points, closed } = part, n = points.length;
    if (n < 2) continue;
    if (out.length + 2 * n * bands.length > MAX_COMMANDS) return undefined;
    const normals: Point[] = [];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = points[i]!, b = points[(i + 1) % n]!, length = distance(a, b);
      if (!(length > 0)) return undefined;
      normals.push([(a[1] - b[1]) / length, (b[0] - a[0]) / length]);
    }
    for (const [middle, width] of bands) {
      bandSide(out, part, normals, (2 * middle - 1 - width) * half, false, stroke);
      bandSide(out, part, normals, (2 * middle - 1 + width) * half, true, stroke);
    }
    if (!closed && stroke.cap === 'round') {
      for (const i of [0, n - 1]) {
        const [x, y] = points[i]!, [nx, ny] = normals[i ? n - 2 : 0]!, by = i ? -half : half;
        out.push(['M', x + nx * by, y + ny * by]);
        appendArc(out, x, y, half, Math.atan2(ny * by, nx * by), Math.PI);
        out.push(['Z']);
      }
    }
  }
  return out;
}

// Below 1.5 pixels at 96 dpi Visio shows a single line. A path too
// large to expand also keeps its single pen, including the dash pattern.
export function sectionLines(items: Item[], stroke: Stroke, compound: number, rounded: boolean): Item[] {
  const bands = stroke.width >= 1.125 && TYPES[compound];
  if (!bands && !stroke.dash && stroke.cap === 'round') return items;
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (item.type !== 'path' || item.stroke !== stroke) continue; // leave the arrowheads alone
    const line = item.path.some(([name]) => name === 'Z') ? closedStroke(item.path, stroke, rounded) : { path: item.path, stroke };
    const path = bands && splitStroke(line.path, line.stroke, bands);
    if (path) items[i] = { type: 'path', path, fill: stroke.paint };
    else if (line.path !== item.path) items[i] = { ...item, ...line };
  }
  return items;
}
