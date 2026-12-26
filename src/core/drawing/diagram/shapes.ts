// Makes shapes of the boxes of a diagram: their outlines, looks and texts, and what somebody changed on single ones.
import type { Frame, Shape, ShapeLook } from '../model.ts';
import { isSideways } from '../geometry/transform.ts';
import { lookIn } from '../ooxml/diagram-data.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import type { Box } from './boxes.ts';
import { depthOf } from './data.ts';
import type { DiagramSource, PlacedBoxes } from './layout.ts';
import { readLooks } from './looks.ts';
import { geometryOf, roomOf, textTurnOf, turnOf } from './room.ts';
import { layOutText, sizesOf } from './text.ts';

const isTrue = (value: string | undefined): boolean => value === '1' || value === 'true';

export const isSeen = ({ shape, algorithm, connection }: Box): boolean => {
  const { type = 'none', hideGeom } = shape?.attributes ?? {};
  return !isTrue(hideGeom) && (connection !== undefined || (algorithm !== 'conn' && type !== 'none' && type !== 'conn'));
};

// Which looks of the diagram's style and colors it has. Where the layout says nothing it goes by what the box shows, and how
// deep that is.
export const labelOf = (box: Box): string => box.written?.settings['presStyleLbl'] || box.label || usualLabel(box);

function usualLabel({ texts: [shown], point, connection, parent }: Box): string {
  const about = shown ?? point, depth = depthOf(about), upTo4 = (level: number): number => Math.max(0, Math.min(4, level)), joining = connection ?? parent?.connection;
  switch (about.type) {
    case 'asst': return `asst${upTo4(depth - 1)}`;
    case 'parTrans': return `parChTrans${joining?.arrow ? '2D' : '1D'}${upTo4(depth)}`;
    case 'sibTrans': return joining && !joining.arrow ? 'sibTrans1D1' : 'sibTrans2D1';
    default: return `node${upTo4(depth)}`;
  }
}

export function shapesOf({ root, texts }: PlacedBoxes, { colors, style, context }: DiagramSource, environment: DrawingEnvironment, id: string): readonly Shape[] {
  const looks = readLooks(colors, style, environment.colors), boxes = [...inOrder(root)];
  const captions = captionsOf(boxes, (box) => texts.has(box)), spoken = new Set(captions.values());
  const counts = Map.groupBy(boxes.filter(isSeen), labelOf), used = new Map<string, number>();

  const shapes = boxes.flatMap((box, at): { readonly shape: Shape; readonly order: number; readonly moved: number }[] => {
    const isVisible = isSeen(box), caption = captions.get(box), speaker = caption ?? box, text = texts.get(speaker), label = labelOf(box);
    if ((!isVisible && !text) || spoken.has(box)) return [];
    const index = used.get(label) ?? 0, turn = box.connection ? 0 : turnOf(box), frame = box.connection?.frame ?? frameOf(box, turn);
    if (isVisible) used.set(label, index + 1);
    const { presStyleIdx = index, presStyleCnt = counts.get(label)?.length ?? 1 } = box.written?.settings ?? {};
    const { line: ofLabel, ...named } = isVisible ? looks.of(label, Number(presStyleIdx), Number(presStyleCnt)) : { style: looks.of(label, 0, 1).style ?? {}, line: undefined };
    const changed = changedLook(box, isVisible, context);
    const line = changed.style ? undefined : ofLabel; // a style chosen for it has a line of its own
    // Its letters have the color that the box has which holds them.
    const spokenBy = caption && labelOf(caption), { presStyleIdx: nth = Math.max(0, (used.get(spokenBy ?? '') ?? 0) - 1), presStyleCnt: of = 1 } = caption?.written?.settings ?? {};
    const letters = spokenBy === undefined ? undefined : looks.letters(spokenBy, Number(nth), Number(of));
    const lettered = letters && named.style?.font && { style: { ...named.style, font: { ...named.style.font, color: letters } } };
    // Letters stay upright in a box that is turned.
    const room = roomOf(speaker, environment), isApart = turn !== 0 || caption !== undefined, textTurn = textTurnOf(box);
    const textFrame: Frame = { ...room, x: speaker.x + room.x, y: speaker.y + room.y, ...(textTurn && { rotation: textTurn }) };
    const shape: Shape = {
      type: 'shape', id: idOf(box, id), frame, geometry: outlineOf(box, environment),
      ...named, ...lettered, ...changed, ...((line || changed.line) && { line: { ...line, ...changed.line } }),
      ...(text && layOutText(speaker, text, sizesOf(speaker, text))),
      ...(text && isApart && { textFrame }),
    };
    const moved = Number(box.shape?.attributes['zOrderOff'] ?? 0);
    return [{ shape, order: at + moved, moved }];
  });
  // One that is moved to where another is comes before that.
  return shapes.sort((a, b) => a.order - b.order || a.moved - b.moved).map(({ shape }) => shape);
}

// Of the shape that a box becomes: as in the file's own drawing, if the file has the box.
export const idOf = ({ written, name, point }: Box, diagram: string): string => `${diagram}${written?.id ?? `${name}/${point.id}`}`;

const NOTHING: ShapeLook = { fill: { type: 'none' }, line: { fill: { type: 'none' } } };

// From the back to the front.
function* inOrder(box: Box): Generator<Box> {
  if (box.algorithm !== 'conn' || box.connection) yield box;
  for (const one of box.firstOnTop ? [...box.children].reverse() : box.children) yield* inOrder(one);
}

// A text that stands apart from the shape it belongs to is that shape's text for PowerPoint, and so is that on an arrow. Before
// the boxes have their places `isArrow` says what will be one.
export function captionsOf(boxes: readonly Box[], hasText: (box: Box) => boolean, isArrow = ({ connection }: Box): boolean => connection !== undefined): ReadonlyMap<Box, Box> {
  const captions = new Map<Box, Box>(), free = new Set(boxes.filter((box) => hasText(box) && isTrue(box.shape?.attributes['hideGeom'])));
  for (const box of boxes) {
    const { algorithm, texts: [about], shape, parent } = box, isLine = isArrow(box), { type, hideGeom } = shape?.attributes ?? {};
    if (!isLine && !(algorithm === 'sp' && about && type && !isTrue(hideGeom))) continue;
    for (const one of free) if (isLine ? one.parent === box : one.parent === parent && one.texts[0] === about) {
      captions.set(box, one);
      free.delete(one);
      break;
    }
  }
  return captions;
}

function outlineOf(box: Box, { presets }: DrawingEnvironment): Shape['geometry'] {
  const { geometry: custom, arrow } = box.connection ?? {}, geometry = arrow ?? geometryOf(box), known = presets?.shape(geometry.preset)?.adjust;
  if (custom) return { custom };
  // Only by the names that the preset has for them.
  return known && geometry.adjust ? { ...geometry, adjust: Object.fromEntries(Object.entries(geometry.adjust).filter(([name]) => Object.hasOwn(known, name))) } : geometry;
}

// The box as it is before it is turned.
function frameOf(box: Box, turn: number): Frame {
  const [width, height] = isSideways(turn) ? [box.height, box.width] : [box.width, box.height], { custFlipHor, custFlipVert } = box.written?.settings ?? {};
  return {
    x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height, ...(turn && { rotation: (turn + 360) % 360 }),
    ...(isTrue(custFlipHor) && { flipH: true }), ...(isTrue(custFlipVert) && { flipV: true }),
  };
}

// What somebody gave a single box stands with it, or with the first point that it shows. Lines have their ends besides.
function changedLook({ texts: [shown], written, connection }: Box, isVisible: boolean, context: DiagramSource['context']): ShapeLook {
  const own: ShapeLook = { ...lookIn(shown?.element, context), ...lookIn(written?.element, context) };
  const ends = connection?.ends && Object.keys(connection.ends).length ? connection.ends : undefined;
  return { ...own, ...(ends && { line: { ...ends, ...own.line } }), ...(!isVisible && NOTHING) };
}
