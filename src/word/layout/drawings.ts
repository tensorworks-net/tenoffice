// Draws what stands in Word's text but is no text: drawings, ruby, the line above notes. Shapes, pictures and charts are
// core/drawing/paint's; what it needs from here is where they are and the text in them, which is laid out as Word does.
import { equal } from '../../core/equal.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { emptyFrame, type Painters } from '../../core/drawing/paint/load.ts';
import { isNowhere, NOWHERE, union } from '../../core/paint/bounds.ts';
import { rectPath, translation, type Rect, type Scene } from '../../core/paint/scene.ts';
import { paintLines, type TextStyle } from '../../core/text/layout.ts';
import type { Ruby, WordEmbed } from '../model.ts';
import type { Context } from './context.ts';
import type { PageFacts } from './format.ts';
import { drawingInLine, layRuby } from './objects.ts';
import { framed, shapeTexts } from './shapes.ts';
import { uprightFrame, uprightMatrix, type Turn } from './turn.ts';
import type { StoryFragment } from './types.ts';

export interface DrawingPainter {
  readonly context: Context;
  readonly facts: PageFacts;
  texts?: TextUse[];                       // those in the drawing that is being painted, and in the ones that stand in them
  story(fragment: StoryFragment): Scene;
}

// Word's text in a drawing. It can change though the drawing does not: a page number, a linked box, a style.
interface TextUse {
  readonly look: (context: Context, facts: PageFacts) => unknown;
  readonly saw: unknown;
}

interface Painted {
  readonly environment: DrawingEnvironment;
  readonly width: number;
  readonly height: number;
  readonly texts: readonly TextUse[];
  readonly items: Scene;
}
const known = new WeakMap<Drawing, readonly Painted[]>();
const REMEMBERED = 4; // of one drawing, which may be on several pages with their numbers in it

// A drawing where it belongs. What is drawn is the same items as before if nothing in it has changed, also when it has moved:
// whoever draws them keeps shadows, charts and the like by these objects.
// `turn`: of the text around it, in which it stands upright.
export function paintPlaced(painter: DrawingPainter, drawing: Drawing, box: Rect, turn?: Turn): Scene {
  const { width, height } = turn ? uprightFrame(turn, box) : box, at = turn ? uprightMatrix(turn, box) : translation(box.x, box.y);
  const { context, facts, texts: around } = painter, { environment, drawings } = context;
  if (!drawings) return emptyFrame(box);
  const all = known.get(drawing) ?? [];
  let painted = all.find((one) => one.environment === environment && one.width === width && one.height === height
    && one.texts.every(({ look, saw }) => equal(look(context, facts), saw)));
  if (!painted) {
    const texts: TextUse[] = painter.texts = [];
    const items = drawings.paintDrawing(drawing, withText(painter, drawings, texts), framed(drawing, { x: 0, y: 0, width, height }));
    painted = { environment, width, height, texts, items };
    painter.texts = around;
    known.set(drawing, [...all.slice(1 - REMEMBERED), painted]);
  }
  around?.push(...painted.texts);
  return painted.items.length ? [{ type: 'group', items: painted.items, transform: at }] : [];
}

function withText(painter: DrawingPainter, { standing }: NonNullable<Painters['drawings']>, texts: TextUse[]): DrawingEnvironment {
  const { context, facts } = painter;
  const use = <Seen>(look: (context: Context, facts: PageFacts) => Seen): Seen => {
    const saw = look(context, facts);
    texts.push({ look, saw });
    return saw;
  };
  return {
    ...context.environment,
    shapeText: (shape, width, height) => {
      const columns = use((now, page) => shapeTexts(now, shape, { width, height }, page));
      return columns.flatMap((text) => {
        const lines = linesOf(text.content), isCut = !isNowhere(lines) && !contains(text.seen, lines);
        return standing({ type: 'group', items: painter.story(text.content), transform: text.matrix, ...(isCut && { clip: rectPath(text.seen) }) },
          lines, shape.body ?? {}, context.environment);
      });
    },
    // For text that is bent into a form.
    paragraphs: (text, { drawing, box: { width } }) => use((now, page) => {
      const formats = now.source.textOf(drawing, text);
      return text.blocks.flatMap((_, i) => {
        const format = formats.format(i);
        return format.kind === 'paragraph' ? [{ paragraph: format.text(page, width), before: format.before, after: format.after }] : [];
      });
    }),
  };
}

const contains = (room: Rect, { x, y, width, height }: Rect): boolean =>
  x > room.x - 0.5 && y > room.y - 0.5 && x + width < room.x + room.width + 0.5 && y + height < room.y + room.height + 0.5;

// Where the text itself is, about whose middle it stands in space.
function linesOf({ x, y, blocks }: StoryFragment): Rect {
  const boxes = blocks.flatMap((block): readonly Rect[] => {
    if (block.type !== 'paragraph') return block.type === 'table' ? [block] : [];
    const lines = block.layout.lines.slice(block.first, block.last), top = block.y + block.textTop - (lines[0]?.top ?? 0);
    return lines.map((line) => ({ x: block.x + line.x, y: top + line.top, width: line.width, height: line.height }));
  });
  const { x: left, y: top, width, height } = boxes.reduce(union, NOWHERE);
  return { x: x + left, y: y + top, width, height };
}

// `box` is the room it has in the line.
export function paintObject(painter: DrawingPainter, embed: WordEmbed, style: TextStyle, box: Rect, turn?: Turn): Scene {
  const { context, facts } = painter;
  switch (embed.type) {
    case 'drawing': return paintPlaced(painter, embed.drawing, drawingInLine(context, embed, box, facts, turn), embed.rule ? undefined : turn);
    case 'ruby': return paintRuby(context, embed, style, box);
    case 'separator': return [{ type: 'path', path: rectPath({ ...box, y: box.y + box.height / 2, height: 0.5 }), fill: style.fill }];
    default: return [];
  }
}

function paintRuby(context: Context, ruby: Ruby, style: TextStyle, { x, y }: Rect): Scene {
  const { base, above, baseLeft, left, top } = layRuby(context, ruby, style), down = y + Math.max(0, -top);
  return [...paintLines(above, x + left, down + top), ...paintLines(base, x + baseLeft, down)];
}
