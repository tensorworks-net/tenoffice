// Draws what stands in Word's text but is no text: drawings, ruby, the line above notes. Shapes, pictures and charts are
// core/drawing/paint's; what it needs from here is where they are and the text in them, which is laid out as Word does.
import { equal } from '../../core/equal.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { paintDrawing } from '../../core/drawing/paint/drawing.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { rectPath, translation, type Rect, type Scene } from '../../core/paint/scene.ts';
import { paintLines, type TextStyle } from '../../core/text/layout.ts';
import type { Ruby, WordEmbed } from '../model.ts';
import type { Context } from './context.ts';
import type { PageFacts } from './format.ts';
import { drawingInLine, layRuby } from './objects.ts';
import { framed, shapeText } from './shapes.ts';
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
export function paintPlaced(painter: DrawingPainter, drawing: Drawing, { x, y, width, height }: Rect): Scene {
  const { context, facts, texts: around } = painter, { environment } = context, all = known.get(drawing) ?? [];
  let painted = all.find((one) => one.environment === environment && one.width === width && one.height === height
    && one.texts.every(({ look, saw }) => equal(look(context, facts), saw)));
  if (!painted) {
    const texts: TextUse[] = painter.texts = [];
    const items = paintDrawing(drawing, withText(painter, texts), framed(drawing, { x: 0, y: 0, width, height }));
    painted = { environment, width, height, texts, items };
    painter.texts = around;
    known.set(drawing, [...all.slice(1 - REMEMBERED), painted]);
  }
  around?.push(...painted.texts);
  return painted.items.length ? [{ type: 'group', items: painted.items, transform: translation(x, y) }] : [];
}

function withText(painter: DrawingPainter, texts: TextUse[]): DrawingEnvironment {
  const { context, facts } = painter;
  const use = <Seen>(look: (context: Context, facts: PageFacts) => Seen): Seen => {
    const saw = look(context, facts);
    texts.push({ look, saw });
    return saw;
  };
  return {
    ...context.environment,
    shapeText: (shape, width, height) => {
      const text = use((now, page) => shapeText(now, shape, { width, height }, page));
      return text ? [{ type: 'group', items: painter.story(text.content), transform: text.matrix }] : [];
    },
    // For text that is bent into a form.
    paragraphs: (text, { box: { width } }) => use((now, page) => {
      const formats = now.source.story(text);
      return text.blocks.flatMap((_, i) => {
        const format = formats.format(i);
        return format.kind === 'paragraph' ? [{ paragraph: format.text(page, width), before: format.before, after: format.after }] : [];
      });
    }),
  };
}

// `box` is the room it has in the line.
export function paintObject(painter: DrawingPainter, embed: WordEmbed, style: TextStyle, box: Rect): Scene {
  const { context, facts } = painter;
  switch (embed.type) {
    case 'drawing': return paintPlaced(painter, embed.drawing, drawingInLine(context, embed, box, facts));
    case 'ruby': return paintRuby(context, embed, style, box);
    case 'separator': return [{ type: 'path', path: rectPath({ ...box, y: box.y + box.height / 2, height: 0.5 }), fill: style.fill }];
    default: return [];
  }
}

function paintRuby(context: Context, ruby: Ruby, style: TextStyle, { x, y, width, height }: Rect): Scene {
  const { base, above } = layRuby(context, ruby, style), [line] = base.lines;
  return [...paintLines(above, x + (width - above.width) / 2, y), ...paintLines(base, x + (width - base.width) / 2,
    y + height - line!.height)];
}
