// The text in shapes and text boxes. It is laid out like that of a cell, in the room the shape leaves inside its
// margins, and may be turned.
import type { Drawing, Frame, Shape, TextBody } from '../../core/drawing/model.ts';
import { DEFAULT_LINE_WIDTH } from '../../core/drawing/paint/line.ts';
import { resolveLook } from '../../core/drawing/paint/look.ts';
import { textBox } from '../../core/drawing/paint/text.ts';
import { IDENTITY, type Matrix, type Rect } from '../../core/paint/scene.ts';
import type { RichText } from '../../core/text/text.ts';
import type { Context, Vertical } from './context.ts';
import { layStory, type Flowed } from './flow.ts';
import type { PageFacts } from './format.ts';
import type { LinkedBox } from './linked.ts';
import type { Cursor, StoryFragment } from './types.ts';

export interface Size {
  readonly width: number;
  readonly height: number;
}
export interface ShapeText {
  readonly content: StoryFragment;         // in the coordinates of the text
  readonly matrix: Matrix;                 // from those to the room for it in the shape
}

const SIDE = 7.2, ABOVE = 3.6;             // the margins of a text box that names none: a tenth of an inch, half of that
type Turn = 'across' | 'down' | 'up';
const TURNS: Readonly<Record<string, Turn>> = { rotated90: 'down', eastAsian: 'down', mongolian: 'down', stacked: 'down',
  stackedRtl: 'down', rotated270: 'up' };

const VERTICALS: Readonly<Record<string, Vertical>> = { eastAsian: 'eastAsian', mongolian: 'eastAsian', stacked: 'stacked',
  stackedRtl: 'stacked' };

// Word measures the margins from the inside of the outline, half of which is in the shape, also if the outline is
// invisible: then as wide as the file says, and nothing if it does not.
function insets(context: Context, shape: Shape) {
  const { insetLeft = SIDE, insetTop = ABOVE, insetRight = SIDE, insetBottom = ABOVE } = shape.body ?? {};
  const line = resolveLook(shape, context.environment).line?.value;
  const half = (line?.width ?? (line?.fill && line.fill.type !== 'none' ? DEFAULT_LINE_WIDTH : 0)) / 2;
  return { left: insetLeft + half, top: insetTop + half, right: insetRight + half, bottom: insetBottom + half };
}
const turnOf = ({ direction }: TextBody): Turn => TURNS[direction ?? ''] ?? 'across';

// `most`: it may be no wider. Then what has text gets higher instead, and all else keeps its proportions.
export function shapeSize(context: Context, drawing: Drawing, facts: PageFacts, most = Infinity): Size {
  const { width: own = 0, height = 0 } = drawing.frame ?? {}, width = Math.min(own, most);
  if (drawing.type !== 'shape' || !drawing.text) return { width, height: width < own ? (height * width) / own : height };
  const fits = drawing.body?.fit?.type === 'shape';
  if (drawing.textFlow || !(fits || width < own) || turnOf(drawing.body ?? {}) !== 'across') return { width, height };
  const { top, right, bottom, left } = insets(context, drawing),
    room = textBox(drawing, { x: 0, y: 0, width, height }, context.environment);
  const { fragment } = context.cell(context.source.story(drawing.text), Math.max(room.width - left - right, 1), facts);
  const needed = fragment.height + top + bottom + (height - room.height);
  return { width, height: fits ? needed : Math.max(needed, height) };
}

// The frame of a drawing where it is placed, turned and mirrored as it is.
export const framed = ({ frame }: Drawing, { x, y, width, height }: Rect): Frame => ({ ...frame, x, y, width, height });

export function shapeText(context: Context, shape: Shape, { width, height }: Size, facts: PageFacts): ShapeText | undefined {
  const { body = {}, textFlow } = shape, boxes = context.source.linked(shape), text = textFlow ? boxes[0]?.shape.text : shape.text;
  if (!text) return undefined;
  const turn = turnOf(body), { left, top, right, bottom } = insets(context, shape);
  // The room as the text sees it: along its lines, and across them.
  const [along, across] = turn === 'across' ? [width - left - right, height - top - bottom] : [height - top - bottom, width - left - right];
  const flowed = textFlow
    ? linkedParts(context, boxes, text, facts)[boxes.findIndex((box) => box.shape.textFlow === textFlow)]
    : context.cell(context.source.story(text), body.wrap === false ? WIDE : Math.max(along, 1), facts, VERTICALS[body.direction ?? '']);
  if (!flowed) return undefined;
  const { fragment } = flowed, free = across - fragment.height;
  const share = body.anchor === 'center' ? 0.5 : body.anchor === 'bottom' ? 1 : 0;
  // text too high for its box starts at its top, unless it is in the middle
  const shift = share && (free > 0 || share === 0.5) ? free * share : 0;
  const [x, y] = turn === 'across' ? [left, top + shift] : turn === 'down' ? [top, right + shift] : [bottom, left + shift];
  const matrix: Matrix = turn === 'across' ? IDENTITY : turn === 'down' ? [0, 1, -1, 0, width, 0] : [0, -1, 1, 0, 0, height];
  return { content: { ...fragment, x, y }, matrix };
}
const WIDE = 10_000; // for text that only breaks where it is told to

// ---- linked boxes ----

const known = new WeakMap<readonly LinkedBox[], readonly (Flowed | undefined)[]>();

// What is in each of them.
function linkedParts(context: Context, boxes: readonly LinkedBox[], text: RichText, facts: PageFacts): readonly (Flowed | undefined)[] {
  let parts = known.get(boxes);
  if (!parts) {
    const story = context.source.story(text), found: Flowed[] = [];
    let from: Cursor | undefined = { block: 0 };
    for (const [i, { shape }] of boxes.entries()) {
      if (!from) break;
      const { left, top, right, bottom } = insets(context, shape), { width = 0, height = 0 } = shape.frame ?? {};
      const room = textBox(shape, { x: 0, y: 0, width, height }, context.environment);
      const flowed = layStory({ context, facts, x: 0, y: 0, width: Math.max(room.width - left - right, 1),
        height: i === boxes.length - 1 ? Infinity : Math.max(room.height - top - bottom, 1), spaceAbove: !i }, story, from);
      found.push(flowed);
      from = flowed.next;
    }
    known.set(boxes, (parts = found));
  }
  return parts;
}
