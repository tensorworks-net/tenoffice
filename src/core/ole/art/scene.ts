// What has been painted, as shapes: how older versions, and formats without charts, get to see a chart.
import { toHex, type Color, type Rgba } from '../../color.ts';
import type { Drawing, Fill, Frame, GeometryCommand, Line } from '../../drawing/model.ts';
import type { Fonts } from '../../fonts/fonts.ts';
import { IDENTITY, multiply, transformPoint, type Item, type Matrix, type Paint, type PathData, type PathItem, type Scene, type Stroke, type TextItem } from '../../paint/scene.ts';
import { paragraph, richText } from '../../text/text.ts';

const MOST = 3000;                         // shapes; the rest is left out

// `id` begins the ids of the shapes. What effects and clips would do is not said.
export function sceneShapes(scene: Scene, id: string, fonts: Fonts): Drawing[] {
  const shapes: Drawing[] = [];
  const add = (item: Item, matrix: Matrix, opacity: number): void => {
    if (shapes.length >= MOST) return;
    const next = `${id}:${shapes.length + 1}`;
    switch (item.type) {
      case 'group': {
        const inside = item.transform ? multiply(matrix, item.transform) : matrix, visible = opacity * (item.opacity ?? 1);
        for (const each of item.items) add(each, inside, visible);
        break;
      }
      case 'text': if (item.text.trim() && item.fill) shapes.push(textShape(item, matrix, opacity, next, fonts)); break;
      case 'path': shapes.push(...pathShape(item, matrix, opacity, next)); break;
      case 'image': {
        const { bounds: { x, y, width, height }, crop } = item, [left, top] = transformPoint(matrix, x, y), [right, bottom] = transformPoint(matrix, x + width, y + height);
        shapes.push({
          type: 'picture', id: next, frame: { x: Math.min(left, right), y: Math.min(top, bottom), width: Math.abs(right - left), height: Math.abs(bottom - top) },
          image: { type: 'image', media: item.image, ...(crop && { crop: { left: crop.x, top: crop.y, right: 1 - crop.x - crop.width, bottom: 1 - crop.y - crop.height } }) },
        });
      }
    }
  };
  for (const item of scene) add(item, IDENTITY, 1);
  return shapes;
}

const colorOf = (color: Rgba, opacity: number): Color => {
  const alpha = Math.round(color[3] * opacity * 1000) / 1000;
  return { rgb: toHex(color), ...(alpha < 1 && { changes: [['alpha', alpha]] }) };
};

const scaleOf = ([a, b, c, d]: Matrix): number => Math.sqrt(Math.abs(a * d - b * c));

function textShape({ x, y, width, text, font, fill }: TextItem, matrix: Matrix, opacity: number, id: string, fonts: Fonts): Drawing {
  const { ascent, descent } = fonts.metrics(font), scale = scaleOf(matrix), height = ascent + descent;
  const [middleX, middleY] = transformPoint(matrix, x + width / 2, y - ascent + height / 2), rotation = Math.round((Math.atan2(matrix[1], matrix[0]) * 180) / Math.PI);
  const painted = fill && fillOf(fill, opacity), color = painted?.type === 'solid' ? painted.color : painted?.type === 'gradient' ? painted.stops[0]?.color : undefined;
  return {
    type: 'shape', id, textBox: true, geometry: { preset: 'rect' }, fill: { type: 'none' }, line: { fill: { type: 'none' } },
    frame: { x: middleX - (width * scale) / 2, y: middleY - (height * scale) / 2, width: width * scale, height: height * scale, ...(rotation && { rotation: (rotation + 360) % 360 }) },
    body: { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0, wrap: false, anchor: 'center', anchorCenter: true, fit: { type: 'none' } },
    text: richText([paragraph([{
      text, props: { font: { latin: font.family, eastAsian: font.family }, size: font.size * scale, bold: font.bold ?? false, italic: font.italic ?? false, ...(color && { color }) },
    }], { align: 'center', bullet: { type: 'none' }, spaceBefore: 0, spaceAfter: 0 })]),
  };
}

function fillOf(paint: Paint, opacity: number): Fill {
  if (paint.type === 'solid') return { type: 'solid', color: colorOf(paint.color, opacity) };
  if (paint.type === 'pattern') {
    const found = paint.tile.find((item) => item.type === 'path' && item.fill?.type === 'solid');
    return found?.type === 'path' && found.fill ? fillOf(found.fill, opacity) : { type: 'none' };
  }
  const stops = paint.stops.map(({ at, color }) => ({ at, color: colorOf(color, opacity) }));
  if (paint.type === 'linear') {
    const [[x1, y1], [x2, y2]] = [paint.from, paint.to];
    return { type: 'gradient', stops, angle: (Math.round((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI) + 360) % 360 };
  }
  return { type: 'gradient', stops, path: paint.type === 'radial' ? 'circle' : 'rect', focus: { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 } };
}

const CAPS = { butt: 'flat', round: 'round', square: 'square' } as const;

function lineOf(stroke: Stroke | undefined, scale: number, opacity: number): Line {
  if (!stroke || (stroke.paint.type === 'solid' && !stroke.paint.color[3])) return { fill: { type: 'none' } };
  const width = Math.max(0.25, stroke.width * scale), { dash = [], cap, join } = stroke;
  return { fill: fillOf(stroke.paint, opacity), width, ...(dash.length > 1 && { dash: dash.map((length) => length / (stroke.width || 1)) }), ...(cap && { cap: CAPS[cap] }), ...(join && { join }) };
}

const UNITS = 100;                         // of a path's coordinates to a point

function pathShape({ path, fill, stroke }: PathItem, matrix: Matrix, opacity: number, id: string): Drawing[] {
  const points: [number, number][] = [], place = (x: number, y: number): readonly [number, number] => {
    const point = transformPoint(matrix, x, y);
    points.push(point);
    return point;
  };
  const moved = path.map((command): PathData[number] => {
    switch (command[0]) {
      case 'M': case 'L': return [command[0], ...place(command[1], command[2])];
      case 'Q': return ['Q', ...place(command[1], command[2]), ...place(command[3], command[4])];
      case 'C': return ['C', ...place(command[1], command[2]), ...place(command[3], command[4]), ...place(command[5], command[6])];
      case 'Z': return command;
    }
  });
  if (points.length < 2) return [];
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)], x = least(xs), y = least(ys), width = -least(xs.map((value) => -value)) - x, height = -least(ys.map((value) => -value)) - y;
  const line = lineOf(stroke, scaleOf(matrix), opacity), painted: Fill = fill ? fillOf(fill, opacity) : { type: 'none' }, frame: Frame = { x, y, width, height };
  if (painted.type === 'none' && line.fill?.type === 'none') return [];
  if (points.length === 2) {
    const [[x1, y1], [x2, y2]] = points as [[number, number], [number, number]];
    return [{ type: 'shape', id, geometry: { preset: 'line' }, line, frame: { ...frame, ...((x2 - x1) * (y2 - y1) < 0 && { flipV: true }) } }];
  }
  const isBox = points.length === 4 && path.at(-1)?.[0] === 'Z' && !path.some(([kind]) => kind === 'C' || kind === 'Q')
    && points.every(([px, py]) => (near(px, x) || near(px, x + width)) && (near(py, y) || near(py, y + height))) && new Set(points.map(([px, py]) => `${near(px, x)}${near(py, y)}`)).size === 4;
  if (isBox) return [{ type: 'shape', id, geometry: { preset: 'rect' }, fill: painted, line, frame }];
  const at = (px: number, py: number): [number, number] => [Math.round((px - x) * UNITS), Math.round((py - y) * UNITS)];
  const commands = moved.map((command): GeometryCommand => {
    switch (command[0]) {
      case 'M': return ['moveTo', ...at(command[1], command[2])];
      case 'L': return ['lineTo', ...at(command[1], command[2])];
      case 'Q': return ['quadTo', ...at(command[1], command[2]), ...at(command[3], command[4])];
      case 'C': return ['cubicTo', ...at(command[1], command[2]), ...at(command[3], command[4]), ...at(command[5], command[6])];
      case 'Z': return ['close'];
    }
  });
  const whole = { width: Math.max(1, Math.round(width * UNITS)), height: Math.max(1, Math.round(height * UNITS)) };
  return [{ type: 'shape', id, geometry: { custom: { paths: [{ ...whole, ...(!fill && { fill: 'none' }), commands }] } }, fill: painted, line, frame }];
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.01;
const least = (values: readonly number[]): number => values.reduce((found, value) => Math.min(found, value), Infinity);
