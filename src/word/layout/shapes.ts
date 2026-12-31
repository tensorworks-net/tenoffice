// The text in shapes and text boxes. It is laid out like that of a cell, in the room the shape leaves inside its
// margins, and may be turned.
import type { Drawing, Frame, Shape, TextBody } from '../../core/drawing/model.ts';
import { DEFAULT_LINE_WIDTH } from '../../core/drawing/geometry/reach.ts';
import { IDENTITY, type Matrix, type Rect } from '../../core/paint/scene.ts';
import type { ParagraphLayout } from '../../core/text/layout.ts';
import type { RichText } from '../../core/text/text.ts';
import type { Context, Vertical } from './context.ts';
import { layStory } from './flow.ts';
import type { PageFacts, Story } from './format.ts';
import type { LinkedBox } from './linked.ts';
import { storyWidth } from './measure-table.ts';
import { acrossColumns, type BoxText } from './shape-columns.ts';
import type { BlockFragment, Cursor, StoryFragment } from './types.ts';

export interface Size {
  readonly width: number;
  readonly height: number;
}
export interface ShapeText {
  readonly content: StoryFragment;         // in the coordinates of the text
  readonly matrix: Matrix;                 // from those to the room for it in the shape
  readonly seen: Rect;                     // what of the text is to be seen, in its coordinates
}

const SIDE = 7.2, ABOVE = 3.6;             // the margins of a text box that names none: a tenth of an inch, half of that
type Turn = 'across' | 'down' | 'up';
const TURNS: Readonly<Record<string, Turn>> = { rotated90: 'down', eastAsian: 'down', mongolian: 'down', stacked: 'down',
  stackedRtl: 'down', rotated270: 'up' };

// Word measures the margins from the inside of the outline, half of which is in the shape, also if the outline is
// invisible: then as wide as the file says, and nothing if it does not.
function insets({ drawings, environment }: Context, shape: Shape) {
  const { insetLeft = SIDE, insetTop = ABOVE, insetRight = SIDE, insetBottom = ABOVE } = shape.body ?? {};
  const line = drawings?.resolveLook(shape, environment).line?.value;
  const half = (line?.width ?? (line?.fill && line.fill.type !== 'none' ? DEFAULT_LINE_WIDTH : 0)) / 2;
  return { left: insetLeft + half, top: insetTop + half, right: insetRight + half, bottom: insetBottom + half };
}
const turnOf = ({ direction }: TextBody): Turn => TURNS[direction ?? ''] ?? 'across';

// `most`: it may be no wider. Then what has text gets higher instead, and all else keeps its proportions. One that grows
// with its text and does not wrap it gets wider too.
export function shapeSize(context: Context, drawing: Drawing, facts: PageFacts, most = Infinity): Size {
  const { width: own = 0, height = 0 } = drawing.frame ?? {}, width = Math.min(own, most);
  // The last frame in a Writer chain can grow to fit the text that remains. Only the first has the text itself.
  if (drawing.type === 'shape' && drawing.textFlow && drawing.body?.fit?.type === 'shape' && context.document.settings.textRules === 'writer' && turnOf(drawing.body) === 'across') {
    const boxes = context.source.linked(drawing), text = boxes[0]?.shape.text;
    if (text && boxes.at(-1)?.shape.textFlow === drawing.textFlow) {
      const part = linkedParts(context, boxes, text, facts).get(drawing.textFlow), { top, bottom } = insets(context, drawing);
      return { width, height: Math.max(height, (part?.height ?? 0) + top + bottom) };
    }
  }
  if (drawing.type !== 'shape' || !drawing.text) return { width, height: width < own ? (height * width) / own : height };
  const fits = drawing.body?.fit?.type === 'shape';
  if (drawing.textFlow || !(fits || width < own) || turnOf(drawing.body ?? {}) !== 'across') return { width, height };
  const { top, right, bottom, left } = insets(context, drawing), room = roomIn(context, drawing, { width, height });
  const story = context.source.textOf(drawing, drawing.text);
  const inside = room.width - left - right, line = lineWidth(context, drawing.body, story, inside, facts);
  const columns = acrossColumns(context, drawing, story, facts, inside, room.height - top - bottom, undefined);
  if (columns) return { width, height: Math.max(height, columns.height + top + bottom + (height - room.height)) };
  const needed = context.cell(story, line, facts).fragment.height + top + bottom + (height - room.height);
  const grows = fits && drawing.body?.wrap === false;
  return { width: grows ? Math.min(most, width + Math.max(0, line - inside)) : width, height: fits ? needed : Math.max(needed, height) };
}

// What the outline of a shape leaves of it for text.
const roomIn = ({ drawings, environment }: Context, shape: Shape, size: Size): Size => drawings?.textBox(shape, { x: 0, y: 0, ...size }, environment) ?? size;

// The frame of a drawing where it is placed, turned and mirrored as it is.
export const framed = ({ frame }: Drawing, { x, y, width, height }: Rect): Frame => ({ ...frame, x, y, width, height });

// The room for the text as it sees it: along its lines, and across them.
function roomFor(context: Context, shape: Shape, { width, height }: Size) {
  const margins = insets(context, shape), { left, top, right, bottom } = margins, { direction } = shape.body ?? {}, turn = turnOf(shape.body ?? {});
  const [along, across] = turn === 'across' ? [width - left - right, height - top - bottom] : [height - top - bottom, width - left - right];
  // In Word text boxes both WordArt directions behave like mongolianVert. PowerPoint stacks the letters instead.
  const stacked = direction === 'stacked' || direction === 'stackedRtl', writer = context.document.settings.textRules === 'writer';
  const vertical: Vertical = direction === 'eastAsian' ? 'eastAsian' : stacked && writer ? 'stacked' : undefined;
  const fromLeft = direction === 'mongolian' || (stacked && (!writer || direction === 'stacked'));
  return { margins, turn, along, across, vertical, fromLeft };
}

export function shapeTexts(context: Context, shape: Shape, size: Size, facts: PageFacts): ShapeText[] {
  const { body = {}, textFlow } = shape, boxes = context.source.linked(shape), text = textFlow ? boxes[0]?.shape.text : shape.text;
  if (!text) return [];
  const { width, height } = size, { turn, along, across, vertical, fromLeft, margins: { left, top, right, bottom } } = roomFor(context, shape, size);
  let fragments: readonly StoryFragment[];
  if (textFlow) fragments = linkedParts(context, boxes, text, facts).get(textFlow)?.fragments ?? [];
  else {
    const story = context.source.textOf(shape, text);
    fragments = acrossColumns(context, shape, story, facts, along, across, vertical)?.fragments
      ?? [context.cell(story, lineWidth(context, body, story, along, facts), facts, vertical).fragment];
  }
  const share = body.anchor === 'center' ? 0.5 : body.anchor === 'bottom' ? 1 : 0;
  const [x, edge] = turn === 'across' ? [left, top] : turn === 'down' ? [top, right] : [bottom, left];
  const matrix: Matrix = turn === 'across' ? IDENTITY : turn === 'down' ? [0, 1, -1, 0, width, 0] : [0, -1, 1, 0, 0, height];
  return fragments.map((fragment, i) => {
    // Text too high for its box starts at its top, also in the middle. The space after the last paragraph is of its height.
    const free = across - fragment.height, shift = Math.max(0, free * share), down = fromLeft ? free - shift : shift;
    const content = { ...(fromLeft ? reverseColumns(fragment) : fragment), x: x + fragment.x, y: edge + down };
    // Word cuts off what is above and below the margins, but not beside them. Each column has half the gap on its side.
    const step = body.columnsRtl ? -1 : 1, before = fragments[i - step], after = fragments[i + step];
    const start = before ? x + (before.x + before.width + fragment.x) / 2 : 0;
    const end = after ? x + (fragment.x + fragment.width + after.x) / 2 : turn === 'across' ? width : height;
    return { content, matrix, seen: { x: start, y: edge, width: end - start, height: across } };
  });
}

// A quarter turn puts the first line at the right. Move the boxes, then the lines within them, keeping each
// line itself and the order of the text. A paragraph can run through several linked boxes.
const columns = new WeakMap<StoryFragment, StoryFragment>();
const reversed = new WeakMap<ParagraphLayout, ParagraphLayout>();
function reverseColumns(story: StoryFragment): StoryFragment {
  const known = columns.get(story);
  if (known) return known;
  const blocks = story.blocks.map((block): BlockFragment => {
    if (block.type === 'empty') return { ...block, y: story.height - block.y };
    const y = story.height - block.y - block.height;
    if (block.type === 'table') return { ...block, y };
    const { layout, first, textTop, height } = block;
    let turned = reversed.get(layout);
    if (!turned) {
      const lines = layout.lines.map((line) => ({ ...line, top: layout.height - line.top - line.height }));
      reversed.set(layout, (turned = { ...layout, lines }));
    }
    return { ...block, y, layout: turned, textTop: height - textTop - layout.lines[first]!.height };
  });
  const floats = story.floats.map((box) => ({ ...box, y: story.height - box.y - box.height }));
  const result = { ...story, fromLeft: true, blocks, floats };
  columns.set(story, result);
  return result;
}

// Text that only breaks where it is told to needs the room of its longest line, in which the shorter ones are aligned.
function lineWidth(context: Context, { wrap, direction }: TextBody = {}, story: Story, along: number, facts: PageFacts): number {
  if (wrap !== false) return Math.max(along, 1);
  return Math.max(along, direction?.startsWith('stacked') && context.document.settings.textRules === 'writer' ? WIDE : storyWidth(context, story, facts).max + 0.1);
}
const WIDE = 10_000; // more than letters that stand on each other need

// ---- linked boxes ----

type Parts = ReadonlyMap<NonNullable<Shape['textFlow']>, BoxText>;
const known = new WeakMap<readonly LinkedBox[], Parts>();

// What is in each of them.
function linkedParts(context: Context, boxes: readonly LinkedBox[], text: RichText, facts: PageFacts): Parts {
  let parts = known.get(boxes);
  if (!parts) {
    const story = context.source.textOf(boxes[0]!.shape, text), found = new Map<NonNullable<Shape['textFlow']>, BoxText>();
    let from: Cursor | undefined = { block: 0 };
    for (const [i, { shape }] of boxes.entries()) {
      if (!from) break;
      const { width = 0, height = 0 } = shape.frame ?? {};
      const { along, across, vertical } = roomFor(context, shape, roomIn(context, shape, { width, height }));
      const last = i === boxes.length - 1;
      let part = acrossColumns(context, shape, story, facts, along, across, vertical, from, last);
      if (!part) {
        const { fragment, next } = layStory({ context, facts, x: 0, y: 0, width: Math.max(along, 1), height: last ? Infinity : Math.max(across, 1),
          spaceAbove: !i, ...(vertical && { vertical }) }, story, from);
        part = { fragments: [fragment], height: fragment.height, ...(next && { next }) };
      }
      found.set(shape.textFlow!, part);
      from = part.next;
    }
    known.set(boxes, (parts = found));
  }
  return parts;
}
