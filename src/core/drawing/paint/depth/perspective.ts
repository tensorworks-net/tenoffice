// A flat scene as a camera sees it. One that is far away does no more than a matrix can say. One that is near makes larger
// what is nearer: every point has its own place then, letters become outlines, and pictures are put together from pieces.
//
// Whatever cannot be moved point by point (the width of a line, a gradient, an effect) is that of the matrix which comes
// closest to the camera at the middle of the thing.
import type { Fonts } from '../../../fonts/fonts.ts';
import { contentBounds, isNowhere, itemBounds } from '../../../paint/bounds.ts';
import { IDENTITY, invertMatrix, multiply, rectPath, transformPoint, type GroupItem, type ImageItem, type Item, type Matrix, type PathData, type PathItem, type Rect, type Scene, type TextItem } from '../../../paint/scene.ts';
import { distance, pathOf, splitSegment, subpaths, type Point, type Segment } from '../../geometry/path.ts';
import { textOutline } from '../glyphs.ts';
import type { View } from './camera.ts';

type Move = (x: number, y: number) => Point;

// What is painted on the page, moved back by `depth` and seen from there.
export function seenBy(view: View, scene: Scene, fonts: Fonts, depth = 0): Scene {
  if (!scene.length) return scene;
  const move: Move = (x, y) => view.at(x, y, -depth);
  if (!view.matrix) return scene.flatMap((item) => moved(item, move, fonts));
  const [a, b, c, d] = view.matrix, [x, y] = move(0, 0);
  return [{ type: 'group', items: scene, transform: [a, b, c, d, x, y] }];
}

function moved(item: Item, move: Move, fonts: Fonts): Item[] {
  switch (item.type) {
    case 'group': return [movedGroup(item, move, fonts)];
    case 'path': return [movedPath(item, move)];
    case 'text': return movedText(item, move, fonts);
    case 'image': return pieces(item, move);
  }
}

function movedGroup(group: GroupItem, move: Move, fonts: Fonts): GroupItem {
  const { transform = IDENTITY, items, clip } = group, all: Move = (x, y) => move(...transformPoint(transform, x, y));
  const matrix = closest(all, contentBounds(group)), rest = beyond(all, matrix);
  return { ...group, transform: matrix, items: items.flatMap((item) => moved(item, rest, fonts)), ...(clip && { clip: movePath(clip, rest) }) };
}

function movedPath(item: PathItem, move: Move): Item {
  if (!item.stroke && item.fill?.type === 'solid') return { ...item, path: movePath(item.path, move) };
  const matrix = closest(move, itemBounds(item));
  return { type: 'group', transform: matrix, items: [{ ...item, path: movePath(item.path, beyond(move, matrix)) }] };
}

// The letters as they are seen, and the text itself to be found and selected.
function movedText(item: TextItem, move: Move, fonts: Fonts): Item[] {
  const bounds = itemBounds(item), transform = closest(move, bounds), { fill, stroke, ...unseen } = item;
  const path = (fill ?? stroke) && !isClose(move, transform, bounds) ? textOutline(item, fonts) : undefined;
  if (!path) return [{ type: 'group', transform, items: [item] }];
  return [movedPath({ type: 'path', path, ...(fill && { fill }), ...(stroke && { stroke }) }, move), { type: 'group', transform, items: [unseen] }];
}

const FINEST = 16;                         // pieces, across and down

function pieces(item: ImageItem, move: Move): Item[] {
  const { bounds: { x, y, width, height } } = item;
  const piece = (count: number, i: number, k: number): Rect => ({ x: x + (width * i) / count, y: y + (height * k) / count, width: width / count, height: height / count });
  let count = 1;
  while (count < FINEST && [0, count - 1].some((i) => [0, count - 1].some((k) => !isClose(move, closest(move, piece(count, i, k)), piece(count, i, k))))) count *= 2;
  return Array.from({ length: count * count }, (_, at): Item => {
    const place = piece(count, at % count, Math.floor(at / count)), transform = closest(move, place), hair = count > 1 ? 0.2 : 0;
    const wider = { x: place.x - hair, y: place.y - hair, width: place.width + 2 * hair, height: place.height + 2 * hair };
    return { type: 'group', transform, items: [item], ...(count > 1 && { clip: movePath(rectPath(wider), beyond(move, transform)) }) };
  });
}

// ---- the matrix that comes closest ----

function closest(move: Move, bounds: Rect): Matrix {
  if (isNowhere(bounds)) return IDENTITY;
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  const [cx, cy] = move(x, y), [left, right, above, below] = [move(x - 0.5, y), move(x + 0.5, y), move(x, y - 0.5), move(x, y + 0.5)];
  const [a, b, c, d] = [right[0] - left[0], right[1] - left[1], below[0] - above[0], below[1] - above[1]];
  return Math.abs(a * d - b * c) > 1e-9 ? [a, b, c, d, cx - a * x - c * y, cy - b * x - d * y] : IDENTITY; // seen from the side
}

function beyond(move: Move, matrix: Matrix): Move {
  const back = invertMatrix(matrix);
  return (x, y) => transformPoint(back, ...move(x, y));
}

const isClose = (move: Move, matrix: Matrix, { x, y, width, height }: Rect): boolean =>
  ([[x, y], [x + width, y], [x, y + height], [x + width, y + height]] as const).every((corner) => distance(move(...corner), transformPoint(matrix, ...corner)) < 0.3);

// Straight lines stay straight, curves are moved in quarters.
export const movePath = (path: PathData, move: Move): PathData => subpaths(path).flatMap(({ segments, closed }) =>
  pathOf({ closed, segments: segments.flatMap((segment) => (segment.length === 2 ? [segment] : halves(segment).flatMap(halves))).map((segment) => segment.map(([x, y]) => move(x, y))) }));
const halves = (segment: Segment): readonly Segment[] => splitSegment(segment, 0.5);
