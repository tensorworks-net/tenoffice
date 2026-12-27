// Text inside shapes and cells: the room it has, how it is anchored, turned and shrunk there, and how far a shape has to
// grow for it.
import type { Frame, Shape, TextBody } from '../model.ts';
import { isNowhere, NOWHERE, transformRect, union } from '../../paint/bounds.ts';
import { IDENTITY, invertMatrix, multiply, rectPath, rotation, transformPoint, translation, type GroupItem, type Item, type Matrix, type Rect, type Scene, type Tag } from '../../paint/scene.ts';
import { paragraphTag } from '../../paint/tags.ts';
import { layoutBlock, paintBlock, type BlockLayout, type BlockOptions, type BlockParagraph, type LayoutInline, type ObjectPiece, type TextStyle } from '../../text/layout.ts';
import type { LineSpacing, Spacing } from '../../text/properties.ts';
import type { RichText } from '../../text/text.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import { frameMatrix, isSideways, transformPath } from '../geometry/transform.ts';
import type { DrawingEnvironment, TextOwner } from './environment.ts';
import { firstColor } from './fill.ts';
import { filledOutlines } from './glyphs.ts';
import { resolveLook } from './look.ts';
import { isAlike } from './moved.ts';

export interface TextLayout {
  readonly block: BlockLayout;             // from the top left of the room
  readonly matrix: Matrix;                 // from there to what the drawing is in
  readonly room: Rect;                     // what the insets leave, from 0, 0
  readonly text: RichText;
  readonly overflowFromTop?: boolean;      // an older Impress box that overflowed despite a center or bottom anchor
}

const SIDE = 7.2, ABOVE = 3.6;             // insets where none are given: a tenth of an inch, and half of that
const insetsOf = ({ insetLeft = SIDE, insetTop = ABOVE, insetRight = SIDE, insetBottom = ABOVE }: TextBody) => ({ left: insetLeft, top: insetTop, right: insetRight, bottom: insetBottom });

const DIRECTIONS: Readonly<Record<string, NonNullable<BlockOptions['direction']>>> = {
  rotated90: 'down', rotated270: 'up', eastAsian: 'eastAsian', mongolian: 'mongolian', stacked: 'stackedLtr', stackedRtl: 'stacked',
};
const ANCHORS: Readonly<Record<string, NonNullable<BlockOptions['align']>>> = { center: 'center', bottom: 'bottom', justify: 'justify', distribute: 'justify' };

// ---- in shapes ----

// The box for the text of a shape, 0, 0 to its size, and the way from there to what the shape is in. Text is never
// mirrored: in a shape that is flipped upside down it is turned around instead.
export function textBox({ geometry, body = {}, textFrame }: Shape, frame: Frame, { presets }: DrawingEnvironment): { readonly width: number; readonly height: number; readonly matrix: Matrix } {
  if (textFrame) return { width: textFrame.width, height: textFrame.height, matrix: frameMatrix({ ...textFrame, rotation: turnInDiagram(textFrame, frame) }) };
  const { x, y, width: shapeWidth, height: shapeHeight, rotation: turned = 0, flipH, flipV } = frame;
  const rect = resolveGeometry(geometry, shapeWidth, shapeHeight, presets).textRect;
  const left = flipH ? shapeWidth - rect.x - rect.width : rect.x, top = flipV ? shapeHeight - rect.y - rect.height : rect.y;
  const swapped = body.upright === true && isSideways(turned); // text that stays upright has the room that is there then
  const [width, height] = swapped ? [rect.height, rect.width] : [rect.width, rect.height];
  const own = (body.rotation ?? 0) + (body.upright ? -turned : flipV ? 180 : 0);
  const placed = translation(left + (rect.width - width) / 2, top + (rect.height - height) / 2);
  const inShape = own ? multiply(rotation(own, left + rect.width / 2, top + rect.height / 2), placed) : placed;
  return { width, height, matrix: multiply(translation(x, y), turned ? multiply(rotation(turned, shapeWidth / 2, shapeHeight / 2), inShape) : inShape) };
}

// The angle of such a text counts from its shape's. Some files leave it out where the shape was turned on its side and the
// text was not: that box then lies the other way than its shape.
function turnInDiagram({ width, height, rotation: own }: Frame, shape: Frame): number {
  const { rotation: turned = 0 } = shape;
  return own === undefined && isSideways(turned) && (width > height) !== (shape.width > shape.height) ? 0 : turned + (own ?? 0);
}

// It is remembered, wherever the shape is: whoever drags a thousand of them does not wait for their texts.
export function textLayout(shape: Shape, environment: DrawingEnvironment, frame = shape.frame, fit = fitIn(shape, environment, frame)): TextLayout | undefined {
  if (!shape.text || !frame) return undefined;
  const { width, height, matrix } = textBox(shape, frame, environment), known = laid.get(shape.text);
  let layout = known?.layout;
  if (!known || known.environment !== environment || known.width !== width || known.height !== height || known.fit.scale !== fit.scale || known.fit.spacing !== fit.spacing || !isAlike(known.shape, shape)) {
    layout = layoutText(shape.text, shape.body ?? {}, { width, height, matrix: IDENTITY }, { drawing: shape, defaults: resolveLook(shape, environment).text }, environment, fit);
    laid.set(shape.text, { environment, shape, width, height, fit, layout });
  }
  return layout && { ...layout, matrix: multiply(matrix, layout.matrix) };
}
const laid = new WeakMap<RichText, { readonly environment: DrawingEnvironment; readonly shape: Shape; readonly width: number; readonly height: number; readonly fit: Fit; readonly layout: TextLayout | undefined }>();

interface Fit {
  readonly scale: number;                  // of the letters
  readonly spacing: number;                // 1 less what is taken off the space between lines
  readonly isTheirs?: boolean;             // as LibreOffice does it: letters in whole points, and room between paragraphs shrinks like that between lines
}
const fitOf = (body: TextBody | undefined): Fit => (body?.fit?.type === 'text' ? { scale: body.fit.scale ?? 1, spacing: body.fit.spacing ?? 1 } : { scale: 1, spacing: 1 });

// The same where the file does not say how far the text is to shrink.
function fitIn(shape: Shape, environment: DrawingEnvironment, frame: Frame | undefined): Fit {
  if (shape.body?.fit?.type !== 'text' || !shape.body.fit.isOpen || !shape.text || !frame) return fitOf(shape.body);
  const known = shrunk.get(shape.text);
  if (known && known.environment === environment && known.width === frame.width && known.height === frame.height && isAlike(known.shape, shape)) return known.fit;
  const fit = shrinkToFit(shape, environment, frame);
  shrunk.set(shape.text, { environment, shape, width: frame.width, height: frame.height, fit });
  return fit;
}
const shrunk = new WeakMap<RichText, { readonly environment: DrawingEnvironment; readonly shape: Shape; readonly width: number; readonly height: number; readonly fit: Fit }>();

// What two insets leave of a length: where it starts, and how much. Insets that are too wide leave the place between them.
function within(length: number, before: number, after: number): readonly [start: number, length: number] {
  const left = length - before - after;
  return left > 0 ? [before, left] : [before + left / 2, 0];
}

export function layoutText(
  text: RichText, body: TextBody, box: { readonly width: number; readonly height?: number; readonly matrix: Matrix },
  owner: Omit<TextOwner, 'box'>, environment: DrawingEnvironment, fit: Fit = fitOf(body),
): TextLayout | undefined {
  const { left, top, right, bottom } = insetsOf(body);
  const [startX, width] = within(box.width, left, right), [startY, height] = box.height === undefined ? [top] : within(box.height, top, bottom);
  const room = { x: 0, y: 0, width, height: height ?? 0 };
  const direction = DIRECTIONS[body.direction ?? ''], { columns = 1, columnGap = 0 } = body;
  // In a shape without any width there is nothing to wrap into: the text stands about the place.
  const isNarrow = ((direction ? box.height : box.width) ?? 1) < 0.01, wraps = body.wrap !== false && !isNarrow;
  const length = direction ? height : width, line = length === undefined ? undefined : (length - columnGap * (columns - 1)) / columns / fit.scale;
  let paragraphs = environment.paragraphs?.(text,
    { ...owner, box: room, ...(wraps && line !== undefined && { width: line }), ...(environment.colors && { colors: environment.colors }) });
  if (!paragraphs?.length) return undefined;
  if (fit.scale !== 1 || fit.spacing !== 1) {
    const powerPoint = environment.powerPointFit === true && !fit.isTheirs;
    paragraphs = paragraphs.map((paragraph) => shrink(paragraph, fit, powerPoint));
  }
  if (!wraps) paragraphs = paragraphs.map(({ paragraph, ...space }) => ({ ...space, paragraph: { ...paragraph, wrap: false } }));

  // In both text boxes and table cells PowerPoint 2021 treats the two vertical justification modes as bottom.
  const anchor = ANCHORS[body.anchor ?? ''];
  const align = anchor === 'justify' && paragraphs[0]!.paragraph.compatibility?.lineHeight === 'slides' ? 'bottom' : anchor;
  const lay = (where = align): BlockLayout => layoutBlock(paragraphs!, {
    fonts: environment.fonts, width: Math.max(1, width), ...(height !== undefined && { height }), ...(where && { align: where }), ...(body.spaceFirstLast && { spaceAround: true }),
    ...(direction && { direction }), ...(columns > 1 && { columns: { count: columns, gap: columnGap, ...(body.columnsRtl && { rtl: true }) } }),
  });
  let block = lay();
  // Before tdf#99729 Impress limited the measured height to that of the frame
  // for text aligned to one side or centered, leaving no space to shift it by.
  const overflowFromTop = environment.legacyTextOverflow && !direction && (body.anchorSide || body.anchorCenter)
    && owner.drawing.type === 'shape' && (wraps || owner.drawing.textBox) && (align === 'center' || align === 'bottom')
    && height !== undefined && block.height > height && columns === 1 && !isCut(body.verticalOverflow);
  // Where they shrink a text that ends with empty paragraphs, those hang out of the shape.
  if ((overflowFromTop || (body.fit?.type === 'text' && body.fit.isOpen)) && height !== undefined && !block.transform && block.height > height) {
    const extra = overflowFromTop ? block.height - height : Math.min(block.height - lettersHeight(block), block.height - height);
    const by = extra * (align === 'bottom' ? 1 : align === 'center' ? 0.5 : 0);
    if (by > 0) block = { ...block, parts: block.parts.map((part) => ({ ...part, y: part.y + by })) };
  }
  // Of a text that is cut off one sees the beginning, wherever it is anchored, and only lines that are there as a whole.
  if (height !== undefined && isCut(body.verticalOverflow) && needed(body, { block }) > along(body, width, height)) block = whole(lay('top'), direction ? width : height);
  if (body.anchorCenter || isNarrow) block = centered(block, direction ? height ?? 0 : width);
  else if (body.anchorSide && wraps && !direction && columns < 2) block = atSide(block, paragraphs, width, body.anchorSide);
  return { block, matrix: multiply(box.matrix, translation(startX, startY)), room, text, ...(overflowFromTop ? { overflowFromTop } : {}) };
}

// The same text in a box of this height, if it was laid out without one: what is above it is all that changes. Undefined if
// more does, as in columns.
export function setDown({ block, room, text }: TextLayout, body: TextBody, box: { readonly width: number; readonly height: number; readonly matrix: Matrix }): TextLayout | undefined {
  const { left, top, right, bottom } = insetsOf(body), [startX] = within(box.width, left, right), [startY, height] = within(box.height, top, bottom), align = ANCHORS[body.anchor ?? ''] ?? 'top';
  if (body.direction && body.direction !== 'horizontal' || (body.columns ?? 1) > 1 || align === 'justify' || isCut(body.verticalOverflow)) return undefined;
  const by = align === 'top' ? 0 : (height - block.height) / (align === 'center' ? 2 : 1);
  return { block: by ? { ...block, parts: block.parts.map((part) => ({ ...part, y: part.y + by })) } : block, matrix: multiply(box.matrix, translation(startX, startY)), room: { ...room, height }, text };
}

const whole = (block: BlockLayout, room: number): BlockLayout => ({ ...block, parts: block.parts.flatMap((part) => {
  const lines = part.lines.filter((line) => part.y + line.top + line.height <= room + CLOSE);
  return lines.length ? [{ ...part, lines }] : [];
}) });
const CLOSE = 0.01;

// The text as a whole in the middle, though its lines may start at the left.
function centered(block: BlockLayout, along: number): BlockLayout {
  const { x, width } = linesOf(block), by = width >= 0 ? (along - width) / 2 - x : 0;
  return by ? { ...block, parts: block.parts.map((part) => ({ ...part, x: part.x + by })) } : block;
}

// Its paragraphs are where they would be in a box as wide as the longest line, which is at that side.
function atSide(block: BlockLayout, paragraphs: readonly BlockParagraph[], along: number, side: 'left' | 'right'): BlockLayout {
  // What of the free room is to the left of its lines
  const shareOf = ({ index }: BlockLayout['parts'][number]): number => {
    const { align = 'start', rtl } = paragraphs[index]?.paragraph ?? {};
    return align === 'center' ? 0.5 : align === 'right' || align === (rtl ? 'start' : 'end') ? 1 : 0;
  };
  const free = block.parts.reduce((least, part) => part.lines.reduce((sum, { x, width }) => {
    const after = along - part.x - x - width;
    return Math.min(sum, shareOf(part) === 1 ? along - width : after / (1 - shareOf(part)));
  }, least), along);
  if (!(free > 0)) return block;
  return { ...block, parts: block.parts.map((part) => ({ ...part, x: part.x + free * ((side === 'right' ? 1 : 0) - shareOf(part)) })) };
}

const linesOf = ({ parts }: BlockLayout): Rect =>
  parts.flatMap(({ x, y, lines }) => lines.map((line) => ({ x: x + line.x, y: y + line.top, width: line.width, height: line.height }))).reduce(union, NOWHERE);

const isCut = (overflow: TextBody['verticalOverflow']): boolean => overflow === 'clip' || overflow === 'ellipsis';

export function paintText(layout: TextLayout | undefined, body: TextBody = {}, environment: Pick<DrawingEnvironment, 'colors' | 'fonts' | 'space'>, role: Tag['role'] = 'P'): Scene {
  if (!layout) return [];
  // What stands in the next column has its lines from there on.
  const items = itemsOf(layout, role);
  if (!items.length) return [];
  // "Vertical" is the way the lines go, which in vertical text is across.
  const { width, height } = layout.room, lines = isCut(body.verticalOverflow), letters = body.horizontalOverflow === 'clip';
  const [across, down] = isVertical(body) ? [lines, letters] : [letters, lines];
  const clip = down || across ? rectPath({ x: across ? 0 : -1e5, y: down ? 0 : -1e5, width: across ? width : 2e5, height: down ? height : 2e5 }) : undefined;
  return standing({ type: 'group', items, transform: layout.matrix, ...(clip && { clip }) }, transformRect(layout.block.transform ?? IDENTITY, linesOf(layout.block)), body, environment);
}

// The same ones for the same block, of which whoever draws them remembers how large they are.
function itemsOf({ block, text }: TextLayout, role: Tag['role']): Scene {
  const known = written.get(block);
  if (known?.text === text && known.role === role) return known.items;
  const items = paintBlock(block, 0, 0, ({ index, layout: { lines: [first] }, lines: [top] }) => ({ role, id: paragraphTag(text.blocks[index]!), ...(top !== first && { continued: true }) }));
  written.set(block, { text, role, items });
  return items;
}
const written = new WeakMap<BlockLayout, { readonly text: RichText; readonly role: Tag['role']; readonly items: Scene }>();

// A text may stand in space by itself, with a camera of its own that looks at its middle and with letters that are bodies.
export function standing(written: GroupItem, text: Rect, { scene3d }: TextBody, environment: Pick<DrawingEnvironment, 'colors' | 'fonts' | 'space'>): Scene {
  if (!scene3d || isNowhere(text)) return [written];
  const { transform: matrix = IDENTITY } = written, [x, y] = transformPoint(matrix, text.x + text.width / 2, text.y + text.height / 2), { width, height } = text;
  const space = environment.space?.(scene3d, { x: x - width / 2, y: y - height / 2, width, height, rotation: (Math.atan2(matrix[1], matrix[0]) * 180) / Math.PI });
  if (!space) return [written];
  const items = space.isOld ? withoutLines(written.items) : written.items;
  const outlines = space.isSolid ? filledOutlines(items, environment.fonts) : [];
  const face = { ...written, items: space.face(items, outlines, matrix) };
  return space.place([face], outlines.map((path) => transformPath(path, matrix)), firstColor(items), environment);
}

const withoutLines = (items: Scene): Item[] => items.map((item) => {
  if (item.type === 'group') return { ...item, items: withoutLines(item.items) };
  if (item.type === 'image' || !item.stroke || !item.fill) return item;
  const { stroke: _, ...rest } = item;
  return rest;
});

// ---- fitting text into a shape ----

function shrink({ paragraph, before, after }: BlockParagraph, fit: Fit, powerPoint: boolean): BlockParagraph {
  // PowerPoint changes the font in whole points. Only relative spacing follows the smaller letters.
  const { scale, spacing: share, isTheirs } = fit, points = powerPoint ? 1 : scale;
  const round = isTheirs || (powerPoint && scale !== 1);
  const sized = (size: number): number => (round ? Math.max(1, Math.round(size * scale)) : size * scale);
  const styles = new Map<TextStyle, TextStyle>();
  const style = (own: TextStyle): TextStyle => {
    let smaller = styles.get(own);
    if (!smaller) {
      const { sizeComplex, shift, stroke, spacing } = own;
      styles.set(own, smaller = {
        ...own, size: sized(own.size),
        ...(sizeComplex !== undefined && { sizeComplex: sized(sizeComplex) }), ...(shift && { shift: { ...shift, raise: shift.raise * scale } }),
        ...(stroke && { stroke: { ...stroke, width: stroke.width * scale } }), ...(spacing && { spacing: spacing * points }),
      });
    }
    return smaller;
  };
  const inline = (own: LayoutInline): LayoutInline => {
    if (!('width' in own)) return { ...own, style: style(own.style) };
    const { pieces } = own;
    return { ...own, style: style(own.style), ...smaller(own), ...(pieces && { pieces: pieces.map((piece) => ({ ...piece, ...smaller(piece) })) }) };
  };
  const smaller = ({ width, ascent, descent, gap, scene }: ObjectPiece): ObjectPiece => ({
    width: width * scale, ascent: ascent * scale, descent: descent * scale, ...(gap !== undefined && { gap: gap * scale }),
    ...(scene && { scene: [{ type: 'group', items: scene, transform: [scale, 0, 0, scale, 0, 0] }] }),
  });
  const { label, lineSpacing } = paragraph;
  return {
    paragraph: {
      ...paragraph, inlines: paragraph.inlines.map(inline), mark: style(paragraph.mark),
      ...(label && { label: {
        ...label, style: style(label.style),
        ...(label.width !== undefined && { width: label.width * scale }), ...(label.height !== undefined && { height: label.height * scale }),
      } }),
      lineSpacing: closer(lineSpacing, points, share),
    },
    ...(before !== undefined && { before: smallerSpace(before, isTheirs ? share : points) }),
    ...(after !== undefined && { after: smallerSpace(after, isTheirs ? share : points) }),
  };
}

const closer = (spacing: LineSpacing | undefined, scale: number, share: number): LineSpacing => {
  if (spacing && 'exactly' in spacing) return { exactly: spacing.exactly * scale };
  if (spacing && 'atLeast' in spacing) return { atLeast: spacing.atLeast * scale };
  return { multiple: Math.max(0.1, (spacing?.multiple ?? 1) - (1 - share)) };
};
const smallerSpace = (space: Spacing, scale: number): Spacing => (typeof space === 'number' ? space * scale : space);

// The steps PowerPoint takes until the text fits, by the files it wrote. Titles are only ever made a little smaller.
const STEPS: readonly Fit[] = [
  { scale: 1, spacing: 1 }, { scale: 1, spacing: 0.9 }, { scale: 0.925, spacing: 1 }, { scale: 0.925, spacing: 0.9 }, { scale: 0.925, spacing: 0.8 }, { scale: 0.85, spacing: 0.9 },
  ...[0.85, 0.775, 0.7, 0.625, 0.55, 0.475, 0.4, 0.325, 0.25].map((scale) => ({ scale, spacing: 0.8 })),
];
// And those LibreOffice takes
const THEIR_STEPS: readonly Fit[] = [
  { scale: 1, spacing: 1 }, ...[1, 0.925, 0.85].map((scale) => ({ scale, spacing: 0.9, isTheirs: true })),
  ...[0.85, 0.775, 0.7, 0.625, 0.55, 0.475, 0.4, 0.325, 0.25].map((scale) => ({ scale, spacing: 0.8, isTheirs: true })),
];
const TITLE_STEPS: readonly Fit[] = [{ scale: 1, spacing: 1 }, { scale: 0.9, spacing: 1 }];

// How much the text has to be shrunk to stay inside its shape: what `body.fit` stores.
export function shrinkToFit(shape: Shape, environment: DrawingEnvironment, frame = shape.frame): Fit {
  const isOpen = shape.body?.fit?.type === 'text' && shape.body.fit.isOpen;
  const steps = isOpen ? THEIR_STEPS : /title/i.test(shape.placeholder?.type ?? '') && shape.placeholder?.type !== 'subtitle' ? TITLE_STEPS : STEPS;
  return steps.find((fit) => {
    const layout = textLayout(shape, environment, frame, fit);
    if (!layout) return true;
    const { room } = layout, least = along(shape.body, room.width, room.height) + 0.5;
    return needed(shape.body, layout) <= least || (isOpen === true && lettersHeight(layout.block) <= least);
  }) ?? steps.at(-1)!;
}

// LibreOffice, from whose files that is, does not make room for empty paragraphs at the end.
function lettersHeight({ parts, transform }: BlockLayout): number {
  const last = parts.findLast(({ lines }) => lines.some(({ width }) => width > 0)), line = last?.lines.at(-1);
  return transform ? Infinity : last && line ? last.y + line.top + line.height - Math.min(0, parts[0]!.y) : 0;
}

const isVertical = (body: TextBody | undefined): boolean => DIRECTIONS[body?.direction ?? ''] !== undefined;
const along = (body: TextBody | undefined, width: number, height: number): number => (isVertical(body) ? width : height); // where lines pile up
const needed = (body: TextBody | undefined, { block }: Pick<TextLayout, 'block'>): number => along(body, block.width, block.height);

// PowerPoint since 2007 makes a shape that is as high as its text a trace higher than text and insets are together, though
// not a table: a line of 18 points makes a box of 369332 EMU, for 274320 of text and 91440 of insets.
const FITTED = 1034 / 1024;

// The frame a shape has to have to take in its text, for shapes that grow with it. It stays where the text is anchored.
export function grownFrame(shape: Shape, environment: DrawingEnvironment, frame = shape.frame): Frame | undefined {
  if (!frame) return undefined;
  const { body } = shape, vertical = isVertical(body), { left, top, right, bottom } = insetsOf(body ?? {}), insets = vertical ? left + right : top + bottom;
  let { width, height } = frame;
  // The room for text is not all of the shape, and in what way it grows with it is up to the geometry: approach it.
  for (let i = 0; i < 6; i++) {
    const layout = textLayout(shape, environment, { ...frame, width, height });
    if (!layout) return frame;
    const { room } = layout, across = body?.wrap === false ? naturalWidth(layout) - (vertical ? room.height : room.width) : 0;
    const down = (needed(body, layout) + insets) * FITTED - insets - (vertical ? room.width : room.height);
    const [byWidth, byHeight] = vertical ? [down, across] : [across, down];
    if (Math.abs(byWidth) < 0.05 && Math.abs(byHeight) < 0.005) break;
    width = Math.max(1, width + byWidth);
    height = Math.max(1, height + byHeight);
  }
  const share = body?.anchor === 'center' ? 0.5 : body?.anchor === 'bottom' ? 1 : 0;
  const [shareX, shareY] = vertical ? [1 - share, 0] : [body?.wrap === false && body.anchorCenter ? 0.5 : 0, share];
  const moved: Frame = { ...frame, width, height, x: frame.x + (frame.width - width) * shareX, y: frame.y + (frame.height - height) * shareY };
  if (!frame.rotation) return moved;
  // A turned shape turns about its new middle: move it back so that the side that was to stay does.
  const here = frameMatrix(frame), there = frameMatrix(moved), anchorX = frame.width * shareX, anchorY = frame.height * shareY;
  const [x1, y1] = transformPoint(here, anchorX, anchorY), [x2, y2] = transformPoint(there, width * shareX, height * shareY);
  return { ...moved, x: moved.x + x1 - x2, y: moved.y + y1 - y2 };
}

function naturalWidth({ block }: TextLayout): number {
  let widest = 0;
  for (const { lines } of block.parts) for (const line of lines) widest = Math.max(widest, line.width);
  return widest;
}

// From what the drawing is in to the text's room: for carets and clicks.
export const intoText = ({ matrix }: Pick<TextLayout, 'matrix'>): Matrix => (matrix === IDENTITY ? matrix : invertMatrix(matrix));
