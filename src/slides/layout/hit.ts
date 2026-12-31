// What is at a point of a slide. As in PowerPoint, a filled shape is hit anywhere inside its outline, one without a fill
// only near its line or on its text, and shapes in front hide those behind.
import type { Path } from '../../core/document/op.ts';
import type { DiagramFrame, Drawing, TableFrame } from '../../core/drawing/model.ts';
import { flatten, isInside, type Polyline } from '../../core/drawing/geometry/path.ts';
import { resolveGeometry } from '../../core/drawing/geometry/shape.ts';
import { frameMatrix } from '../../core/drawing/geometry/transform.ts';
import { asGroup, isPictureClip } from '../../core/drawing/paint/drawing.ts';
import { resolveLook } from '../../core/drawing/paint/look.ts';
import { invertMatrix, transformPoint } from '../../core/paint/scene.ts';
import { textLength } from '../../core/text/text.ts';
import { resolveDrawing, type Sheet } from '../resolve/index.ts';
import { environmentFor, type SlideEnvironment } from './environment.ts';
import { isEmptyPlaceholder, ownShapes } from './paint.ts';
import { nearestOffset, textPath, type PlacedPosition } from './positions.ts';
import { environmentOf, laidCell, placeOf, tableLayout, textAt, type TextPlace } from './text.ts';

export interface Hit extends TextPlace {
  readonly path: Path;                     // of the drawing, for a DrawingSelection: ['slides', 0, 'shapes', 2, 'children', 0]
  readonly part: 'inside' | 'outline' | 'text';
  readonly text?: PlacedPosition;          // 'text': the nearest place in it, for a TextSelection. In a diagram see slides/layout/diagram
}

export interface HitOptions {
  readonly tolerance?: number;             // how near is on a line, in points: less when zoomed in. Default 3
  readonly prompts?: boolean;              // empty placeholders are hit anywhere, as with those of the environment, also if they are not painted
}

export function hitTest(sheet: Sheet, x: number, y: number, environment: SlideEnvironment, { tolerance = 3, prompts = environment.prompts ?? false }: HitOptions = {}): Hit | undefined {
  const find = (drawings: readonly Drawing[], path: Path, groups: readonly Drawing[]): Hit | undefined => {
    for (let i = drawings.length - 1; i >= 0; i--) {
      const drawing = drawings[i]!;
      if (drawing.hidden) continue;
      const found = drawing.type === 'group' ? find(drawing.children, [...path, i, 'children'], [...groups, drawing])
        : (drawing.type === 'diagram' ? inDiagram(drawing, [...path, i], groups) : undefined) ?? hit({ drawing, ...(groups.length && { groups }) }, path, i);
      if (found) return found;
    }
    return undefined;
  };
  // The diagram itself is what is hit, on one of the shapes that show it.
  const inDiagram = (diagram: DiagramFrame, path: Path, groups: readonly Drawing[]): Hit | undefined => {
    const around = asGroup(diagram, environmentFor(sheet, environment));
    for (let i = around.children.length - 1; i >= 0; i--) {
      const found = hit({ drawing: around.children[i]!, groups: [...groups, around], shown: true }, [...path, 'shapes'], i);
      if (found) return { ...found, path };
    }
    return undefined;
  };
  const hit = (place: TextPlace, list: Path, index: number): Hit | undefined => {
    const { drawing } = place, part = partAt(place, x, y, sheet, environment, tolerance, prompts);
    if (!part) return undefined;
    const path = [...list, index], cell = drawing.type === 'table' ? cellAt(drawing, place, x, y, sheet, environment) : undefined, whole = { ...place, ...(cell && { cell }) };
    if (part !== 'text' && !cell) return { ...whole, path, part };
    return { ...whole, path, part: 'text', text: { path: textPath(path, cell), ...nearestOffset(whole, x, y, sheet, environment) } };
  };
  return find(ownShapes(sheet), [...sheet.path, 'shapes'], []);
}

function partAt(place: TextPlace, x: number, y: number, sheet: Sheet, environment: SlideEnvironment, tolerance: number, prompts: boolean): Hit['part'] | undefined {
  const { drawing } = place, frame = placeOf(place, sheet);
  if (!frame) return undefined;
  const { width, height } = frame;
  const [u, v] = drawing.type !== 'table' && (frame.rotation || frame.flipH || frame.flipV)
    ? transformPoint(invertMatrix(frameMatrix(frame)), x, y) : [x - frame.x, y - frame.y];
  const inBox = u >= -tolerance && v >= -tolerance && u <= width + tolerance && v <= height + tolerance;
  if (drawing.type === 'table') {
    if (inBox) return 'inside';
    if (u < -tolerance || v < -tolerance) return undefined;
    // What is painted can extend past the saved frame, in particular after a row grew to fit its text.
    const { columns, rows } = tableLayout(drawing, environmentOf(drawing, sheet, environment));
    return u <= (columns.at(-1) ?? 0) + tolerance && v <= (rows.at(-1) ?? 0) + tolerance ? 'inside' : undefined;
  }
  if (drawing.type !== 'shape' && drawing.type !== 'picture') return inBox ? 'inside' : undefined;
  if (!inBox && (drawing.type === 'picture' || !drawing.text)) return undefined;
  const resolved = place.shown ? drawing : resolveDrawing(drawing, sheet);
  const clipped = isPictureClip(resolved), prompt = prompts && inBox && isEmptyPlaceholder(drawing);
  if (prompt && !clipped) return drawing.text ? 'text' : 'inside';
  if (resolved.type === 'shape' && resolved.text && (textLength(resolved.text) > 1 || (!clipped && (resolved.textBox || resolved.placeholder))) && onText(place, x, y, sheet, environment)) return 'text';
  if (!inBox) return undefined;
  const { paths } = resolveGeometry(resolved.geometry, width, height, environment.presets), lines = paths.map(({ path, fill }) => ({ outline: flatten(path, 0.5), filled: fill !== 'none' }));
  const inside = () => lines.some(({ filled, outline }) => filled && isInside(outline, [u, v], clipped ? 'evenodd' : 'nonzero'));
  if (prompt && inside()) return drawing.text ? 'text' : 'inside';
  if (lines.some(({ outline }) => outline.some((line) => distanceTo(line, u, v) <= tolerance))) return 'outline';
  const { fill } = resolveLook(resolved, environmentFor(sheet, environment)), filled = resolved.type === 'picture' || (fill !== undefined && fill.value.type !== 'none');
  return filled && inside() ? 'inside' : undefined;
}

// On the room for the text, as high as its lines are.
function onText(place: TextPlace, x: number, y: number, sheet: Sheet, environment: SlideEnvironment): boolean {
  const layout = textAt(place, sheet, environment);
  if (!layout) return false;
  const [u, v] = transformPoint(invertMatrix(layout.matrix), x, y), { block, room } = layout;
  if (block.transform) return u >= 0 && v >= 0 && u <= Math.max(room.width, block.width) && v <= Math.max(room.height, block.height);
  return u >= 0 && u <= room.width && block.parts.some(({ y: top, lines }) => v >= top + lines[0]!.top && v <= top + lines.at(-1)!.top + lines.at(-1)!.height);
}

function cellAt(table: TableFrame, place: TextPlace, x: number, y: number, sheet: Sheet, environment: SlideEnvironment): { row: number; column: number } | undefined {
  const frame = placeOf(place, sheet);
  if (!frame) return undefined;
  const u = x - frame.x, v = y - frame.y, layout = tableLayout(table, environmentOf(table, sheet, environment));
  const row = between(layout.rows, v), column = between(layout.columns, table.table.rtl ? (layout.columns.at(-1) ?? 0) - u : u);
  // A covered cell belongs to an earlier row or column. On a shared border, the first cell in file order wins.
  const found = laidCell(layout, row, column) ?? layout.cells.find(({ box }) => u >= box.x && v >= box.y && u <= box.x + box.width && v <= box.y + box.height);
  return found && { row: found.row, column: found.column };
}

function between(edges: readonly number[], value: number): number {
  let low = 0, high = edges.length - 1;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (edges[mid]! < value) low = mid;
    else high = mid;
  }
  return edges[low]! < value && value < edges[high]! ? low : -1;
}

// ---- outlines ----

function* sides({ points, closed }: Polyline): Generator<readonly [ax: number, ay: number, bx: number, by: number]> {
  for (let i = closed ? 0 : 1; i < points.length; i++) yield [...points.at(i - 1)!, ...points[i]!];
}

function distanceTo(line: Polyline, x: number, y: number): number {
  let nearest = Infinity;
  for (const [ax, ay, bx, by] of sides(line)) {
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy, t = length ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(ax + t * dx - x, ay + t * dy - y));
  }
  return nearest;
}
