// A flat scene as a camera sees it. One that is far away does no more than a matrix can say. One that is near makes larger
// what is nearer: every point has its own place then, letters become outlines, and pictures are put together from pieces.
//
// Whatever cannot be moved point by point (the width of a line, a gradient, an effect) is that of the matrix which comes
// closest to the camera at the middle of the thing.
import type { Fonts } from '../../../fonts/fonts.ts';
import { contentBounds, isNowhere, itemBounds } from '../../../paint/bounds.ts';
import { IDENTITY, invertMatrix, multiply, rectPath, transformPoint, type GroupItem, type ImageItem, type Item, type Matrix, type PathData, type PathItem, type Rect, type Scene, type TextItem } from '../../../paint/scene.ts';
import { distance, pathOf, splitSegment, subpaths, type Point, type Segment } from '../../geometry/path.ts';
import { inkOf, lettersOf, textOutline } from '../glyphs.ts';
import type { View } from './camera.ts';

export type Move = (x: number, y: number) => Point;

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
    case 'image': return inPieces(item, item.bounds, move);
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
  if (!(fill ?? stroke) || isClose(move, transform, bounds)) return [{ type: 'group', transform, items: [item] }];
  const path = textOutline(item, fonts);
  const seen = path ? [movedPath({ type: 'path', path, ...(fill && { fill }), ...(stroke && { stroke }) }, move)] : lettersOf(item, fonts).flatMap((letter) => movedLetter(letter, move, fonts));
  return [...seen, { type: 'group', transform, items: [unseen] }];
}

// A letter whose outline nobody knows: as it is, where it comes closest to what it should be. Its line gets no wider.
export function movedLetter(letter: TextItem, move: Move, fonts: Fonts): Item[] {
  const bounds = inkOf(letter, fonts), [a, b, c, d] = closest(move, bounds), { stroke } = letter, larger = Math.sqrt(Math.abs(a * d - b * c)) || 1;
  return inPieces({ ...letter, ...(stroke && { stroke: { ...stroke, width: stroke.width / larger } }) }, bounds, move, 4, letter.font.size / 4);
}

// Something that cannot be bent, in so many pieces that each has its place to less than half a pixel, if need be.
// `beside`: how far it may reach out of its bounds.
function inPieces(item: ImageItem | TextItem, { x, y, width, height }: Rect, move: Move, finest = 16, beside = HAIR): Item[] {
  const piece = (count: number, i: number, k: number): Rect => ({ x: x + (width * i) / count, y: y + (height * k) / count, width: width / count, height: height / count });
  let count = 1;
  while (count < finest && [0, count - 1].some((i) => [0, count - 1].some((k) => !isClose(move, closest(move, piece(count, i, k)), piece(count, i, k))))) count *= 2;
  const edges = (from: number, length: number, i: number): readonly [number, number] =>
    [from + (length * i) / count - (i ? HAIR : beside), from + (length * (i + 1)) / count + (i < count - 1 ? HAIR : beside)];
  return Array.from({ length: count * count }, (_, at): Item => {
    const column = at % count, row = Math.floor(at / count), transform = closest(move, piece(count, column, row));
    if (count === 1) return { type: 'group', transform, items: [item] };
    const [left, right] = edges(x, width, column), [top, bottom] = edges(y, height, row);
    return { type: 'group', transform, items: [item], clip: movePath(rectPath({ x: left, y: top, width: right - left, height: bottom - top }), beyond(move, transform)) };
  });
}
const HAIR = 0.2;                          // that pieces lie on one another, so that nothing shines through between them

// ---- the matrix that comes closest ----

function closest(move: Move, bounds: Rect): Matrix {
  if (isNowhere(bounds)) return IDENTITY;
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2, across = Math.max(1, bounds.width), down = Math.max(1, bounds.height);
  const [cx, cy] = move(x, y), [left, right, above, below] = [move(x - across / 2, y), move(x + across / 2, y), move(x, y - down / 2), move(x, y + down / 2)];
  const [a, b, c, d] = [(right[0] - left[0]) / across, (right[1] - left[1]) / across, (below[0] - above[0]) / down, (below[1] - above[1]) / down];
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
