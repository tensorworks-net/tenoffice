// Draws what stands in Word's text but is no text: drawings, ruby, the line above notes. Shapes, pictures and charts are
// core/drawing/paint's; what it needs from here is where they are and the text in them, which is laid out as Word does.
import { paintDrawing } from '../../core/drawing/paint/drawing.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { rectPath, type Rect, type Scene } from '../../core/paint/scene.ts';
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
  readonly environment: DrawingEnvironment;
  story(fragment: StoryFragment): Scene;
}

export const drawingEnvironment = (context: Context, facts: PageFacts, story: DrawingPainter['story']): DrawingEnvironment => ({
  ...context.environment,
  shapeText: (shape, width, height) => {
    const text = shapeText(context, shape, { width, height }, facts);
    return text ? [{ type: 'group', items: story(text.content), transform: text.matrix }] : [];
  },
  // For text that is bent into a form.
  paragraphs: (text, { box: { width } }) => {
    const formats = context.source.story(text);
    return text.blocks.flatMap((_, i) => {
      const format = formats.format(i);
      return format.kind === 'paragraph' ? [{ paragraph: format.text(facts, width), before: format.before, after: format.after }] : [];
    });
  },
});

// `box` is the room it has in the line.
export function paintObject({ context, facts, environment }: DrawingPainter, embed: WordEmbed, style: TextStyle, box: Rect): Scene {
  switch (embed.type) {
    case 'drawing': return paintDrawing(embed.drawing, environment, framed(embed.drawing, drawingInLine(context, embed, box, facts)));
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
