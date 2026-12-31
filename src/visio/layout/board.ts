// How shapes look on a board: drawn by hand, or with a ruler, but always with the dashes, the hatching and the arrows of
// Excalidraw, which a board can be saved for. Shapes on pages may be drawn by hand as well (Visio calls that a sketch); there it
// is only their lines that are.
import { entryOf } from '../../core/entries.ts';
import { resolveColor } from '../../core/color.ts';
import { pathOf, reversed, subpaths } from '../../core/drawing/geometry/path.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import type { TextLayout } from '../../core/drawing/paint/text.ts';
import { inflate, isNowhere, sceneBounds, union } from '../../core/paint/bounds.ts';
import { invertMatrix, multiply, rectPath, solid, translation, type GroupItem, type Item, type Matrix, type Page, type PathData, type Rect, type Scene, type Stroke } from '../../core/paint/scene.ts';
import type { VisioPage } from '../model.ts';
import type { Outline } from '../resolve/geometry.ts';
import { boardOf, INCH, matrixOnPage, type PageSize } from '../resolve/pages.ts';
import { containersOf, userCell } from '../resolve/relations.ts';
import type { PageSheets, SheetView } from '../resolve/sheets.ts';
import { fillOf, HATCHES } from './fills.ts';
import { penStroke } from './freehand.ts';
import { headAt, headOf, type Head } from './heads.ts';
import { dashOf } from './lines.ts';
import { hatched, loops, seedOf, STEADY, strokes, type Hand } from './sketch.ts';

export const isOnBoard = (view: SheetView): boolean => boardOf(view) !== undefined;

// ---- the hand ----

const ROUGHEST = 4;                        // more is of no use to anybody

// How rough lines are to be. Undefined: not drawn by hand at all.
export const roughnessOf = (view: SheetView): number => (view.is('SketchEnabled') ? Math.max(0, Math.min(ROUGHEST, view.number('SketchAmount', STEADY) / STEADY)) : 0);

// Who draws a shape of this size. Small ones are drawn with more care, or nobody could tell what they are.
export function handOf(view: SheetView, { width, height }: Rect, scale: number, outlines: readonly Outline[]): Hand | undefined {
  const onBoard = isOnBoard(view), rough = roughnessOf(view);
  if (!onBoard && !rough) return undefined;
  const isRound = outlines.some(({ path }) => path.some(([kind]) => kind === 'C'));
  const unit = (0.75 * scale) / INCH, least = Math.min(width, height) / unit, most = Math.max(width, height) / unit, isLarge = (least >= 20 && most >= 50) || (least >= 15 && isRound) || (view.value('BeginX') !== undefined && most >= 50);
  return { roughness: isLarge ? rough : rough / (most < 10 ? 3 : 2), seed: view.number('SketchSeed') || seedOf(view.id), unit };
}

// ---- fills ----

const HATCHED = 4, DEGREES = { up: -41, down: 41, flat: 0, upright: 90 } as const; // the gap by the width of the line
// How each hatching of Visio is done with a pen.
const WAYS: Readonly<Record<string, readonly (keyof typeof DEGREES)[]>> = {
  upDiag: ['up'], dnDiag: ['down'], dkUpDiag: ['up'], dkDnDiag: ['down'], ltDnDiag: ['down'], diagCross: ['up', 'down'], trellis: ['up', 'down'],
  horz: ['flat'], narHorz: ['flat'], ltHorz: ['flat'], vert: ['upright'], dkVert: ['upright'], ltVert: ['upright'], cross: ['flat', 'upright'], smGrid: ['flat', 'upright'],
};
const ZIGZAG = 'ltUpDiag', NEARLY = 8;     // units between the ends of a line that is taken for closed

// What is inside of outlines that lead back to where they began.
export const insideOf = (outlines: readonly Outline[], { unit }: Hand): PathData => outlines.filter(({ filled }) => filled).flatMap(({ path }) => loops(path, NEARLY * unit));

// A hatching. Undefined if the shape is filled in some other way, or not at all.
export function hatchingOf(view: SheetView, inside: PathData, hand: Hand): Item[] | undefined {
  const fill = fillOf(view);
  if (!isOnBoard(view) || fill?.type !== 'pattern') return undefined;
  const width = view.number('LineWeight') * INCH || hand.unit, gap = HATCHED * width, behind = resolveColor(fill.background), pen: Stroke = { paint: solid(resolveColor(fill.foreground)), width: width / 2, cap: 'round', join: 'round' };
  const ways = fill.preset === ZIGZAG ? [{ angle: DEGREES.up, zigzag: true }] : ((HATCHES.includes(fill.preset) ? entryOf(WAYS, fill.preset) : undefined) ?? ['up']).map((way) => ({ angle: DEGREES[way] }));
  const lines = ways.flatMap((way) => hatched(inside, { gap, ...way }, hand));
  return [...(behind[3] ? [{ type: 'path', path: inside, fill: solid(behind), rule: 'evenodd' } as const] : []), ...(lines.length ? [{ type: 'path', path: lines, stroke: pen } as const] : [])];
}

// ---- lines ----

const DASHED = new Set([2, 9, 16, 23]), DOTTED = new Set([3, 10, 17]);

// The dashes of a board are as long whatever the width of the line; only the gaps between them are not.
function strokeOnBoard(stroke: Stroke, pattern: number, { unit }: Hand): Stroke {
  if (pattern === 1) return { ...stroke, cap: 'round', join: 'round' };
  const { dash: _, ...plain } = stroke, width = stroke.width + 0.5 * unit, dash = DASHED.has(pattern) ? [8 * unit, 8 * unit + stroke.width] : DOTTED.has(pattern) ? [1.5 * unit, 6 * unit + stroke.width] : dashOf(pattern, Math.max(width, 0.25), 'round');
  return { ...plain, width, cap: 'round', join: 'round', ...(dash && { dash }) };
}

export const PEN_CELL = userCell('boardPen'), FREEHAND = 'Freehand';
const EVEN = 'even', EVEN_WIDTH = 2.8;     // of the width that it says

// How hard the pen was pressed at each point: two digits for each, from 00 to ff. Undefined: the shape is no stroke of a pen.
export function penOf(view: SheetView): { readonly even: boolean; readonly pressures?: readonly number[] } | undefined {
  const said = view.hasRow('User', 'boardPen') ? view.string(PEN_CELL) : undefined;
  if (said === undefined) return /^Freehand(?:\.\d+)?$/.test(view.shape?.name ?? '') ? { even: false } : undefined;
  return { even: said === EVEN, ...(/^(?:[\da-f]{2})+$/.test(said) && { pressures: Array.from({ length: said.length / 2 }, (_, i) => Number.parseInt(said.slice(2 * i, 2 * i + 2), 16) / 255) }) };
}

export function linesOnBoard(view: SheetView, outlines: readonly Outline[], stroke: Stroke, hand: Hand): Item[] {
  const items: Item[] = [], pattern = view.number('LinePattern', 1), drawn = strokeOnBoard(stroke, pattern, hand), times = pattern === 1 ? 2 : 1, pen = penOf(view), begin = headOf(view.number('BeginArrow')), end = headOf(view.number('EndArrow'));
  for (const { path, lined } of outlines) {
    if (!lined) continue;
    if (pen) {
      for (const { segments } of subpaths(path)) {
        const points = [segments[0]![0]!, ...segments.map((segment) => segment.at(-1)!)];
        items.push(pen.even ? { type: 'path', path, stroke: { ...drawn, width: stroke.width * EVEN_WIDTH } } : { type: 'path', path: penStroke(points, stroke.width, pen.pressures?.length === points.length ? pen.pressures : undefined), fill: stroke.paint });
      }
      continue;
    }
    items.push({ type: 'path', path: strokes(path, hand, times), stroke: drawn });
    const open = begin || end ? subpaths(path).filter(({ closed }) => !closed) : [], [first] = open, last = open.at(-1);
    if (begin && first) items.push(...headItems(begin, pathOf(first), drawn, stroke.width, hand, view));
    if (end && last) items.push(...headItems(end, pathOf(reversed(last)), drawn, stroke.width, { ...hand, seed: hand.seed + 1 }, view));
  }
  return items;
}

function headItems(head: Head, way: PathData, { dash: _, ...stroke }: Stroke, width: number, hand: Hand, view: SheetView): Item[] {
  const careful: Hand = { ...hand, roughness: Math.min(head.startsWith('circle') ? 0.5 : 1, hand.roughness) }, behind = solid(resolveColor({ rgb: boardOf(view)?.color ?? 'FFFFFF' }));
  return headAt(head, way, hand.unit, width).flatMap(({ path, filled }): Item[] => {
    const line: Item = { type: 'path', path: strokes(path, careful, filled ? 1 : 2), stroke };
    return filled ? [{ type: 'path', path, fill: filled === 'line' ? stroke.paint : behind }, line] : [line];
  });
}

// The lines of a sketch on a page of Visio's: what `lineWithEnds` gives, gone over by hand.
export const sketched = (items: readonly Item[], hand: Hand): Item[] => items.map((item) => (item.type === 'path' && item.stroke && !item.fill ? { ...item, path: strokes(item.path, hand, item.stroke.dash ? 1 : 2) } : item));

// ---- texts on lines ----

const AROUND = 4;                          // units around a text

// A line stops before its text and goes on behind it. Everything else shows through the gap.
export function withGap(items: readonly Item[], { block, matrix }: TextLayout, unit: number): Item[] {
  const lines = block.parts.flatMap(({ x, y, lines: own }) => own.map((line): Rect => ({ x: x + line.x, y: y + line.top, width: line.width, height: line.height }))), all = sceneBounds(items);
  if (!lines.length || !items.length || isNowhere(all) || block.transform) return [...items];
  const gap = transformPath(rectPath(inflate(lines.reduce(union), AROUND * unit)), matrix);
  return [{ type: 'group', items: [...items], clip: [...rectPath(inflate(union(all, sceneBounds([{ type: 'path', path: gap }])), 10 * unit)), ...gap], clipRule: 'evenodd' }];
}

// ---- frames ----

// A frame shows of what is in it only what lies inside of it.
export const isFrame = (view: SheetView): boolean => view.hasRow('User', 'boardFrame');

const cuts = new WeakMap<GroupItem, { readonly key: readonly unknown[]; readonly item: GroupItem }>();
export function cutToFrame(item: GroupItem, view: SheetView, page: PageSize): GroupItem {
  const frame = isOnBoard(view) ? containersOf(view).find(isFrame) : undefined;
  if (!frame) return item;
  const key = [frame.identity, page.height, page.scale], known = cuts.get(item);
  if (known?.key.every((part, i) => part === key[i])) return known.item;
  const into: Matrix = multiply(invertMatrix(item.transform ?? translation(0, 0)), matrixOnPage(frame, page)), cut: GroupItem = { ...item, clip: transformPath(rectPath({ x: 0, y: 0, width: frame.number('Width') * page.scale, height: frame.number('Height') * page.scale }), into) };
  cuts.set(item, { key, item: cut });
  return cut;
}
export const hasFrames = (sheets: PageSheets): boolean => sheets.shapes[0] !== undefined && isOnBoard(sheets.shapes[0]) && sheets.shapes.some(isFrame);

// ---- on paper ----

const MARGIN = 12, LARGEST = 14_400, NOTHING: Rect = { x: 0, y: 0, width: 96, height: 96 }; // points. No PDF has larger pages

// A page as large as what is on the board, in front of its color.
export function boardPage({ board, name }: VisioPage, scene: Scene): Page {
  const all = sceneBounds(scene), { x, y, width, height } = isNowhere(all) || ![all.x, all.y, all.width, all.height].every(Number.isFinite) ? NOTHING : inflate(all, MARGIN), scale = Math.min(1, LARGEST / Math.max(width, height)), page = { width: Math.ceil(width * scale), height: Math.ceil(height * scale) };
  return {
    ...page, anchors: { [name]: [0, 0] },
    scene: [{ type: 'path', path: rectPath({ x: 0, y: 0, ...page }), fill: solid(resolveColor({ rgb: board?.color ?? 'FFFFFF' })) }, { type: 'group', transform: [scale, 0, 0, scale, -x * scale, -y * scale], items: scene }],
  };
}
