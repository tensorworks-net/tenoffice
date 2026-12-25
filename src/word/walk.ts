// All that stands in a text and in the texts within it: the cells of its tables, text boxes, the codes of fields. Notes
// and comments are texts of their own; `embed.content` leads to a note's.
import type { Drawing } from '../core/drawing/model.ts';
import { isParagraph, type Inline, type RichText } from '../core/text/text.ts';
import type { FieldStart, InlineDrawing, Ruby, Table, WordEmbed } from './model.ts';

const NONE = Object.freeze({});

export function* embedsIn(text: RichText): Generator<{ readonly embed: WordEmbed; readonly props: Inline['props'] }> {
  for (const block of text.blocks) {
    const inlines: readonly Inline[] = isParagraph(block) ? block.content : [{ embed: block, props: NONE }];
    for (const { embed, props } of inlines) {
      if (!embed) continue;
      yield { embed: embed as WordEmbed, props };
      for (const inner of textsOf(embed as WordEmbed)) yield* embedsIn(inner);
    }
  }
}

// A text and every text within it.
export function* textsIn(text: RichText): Generator<RichText> {
  yield text;
  for (const block of text.blocks) {
    for (const embed of isParagraph(block) ? block.content.map(({ embed }) => embed) : [block]) if (embed) for (const inner of textsOf(embed as WordEmbed)) yield* textsIn(inner);
  }
}

function* textsOf(embed: WordEmbed): Generator<RichText> {
  switch (embed.type) {
    case 'table':
      for (const { cells } of (embed as Table).rows) for (const { content } of cells) yield content;
      break;
    case 'drawing':
      for (const drawing of drawingsIn((embed as InlineDrawing).drawing)) if (drawing.type === 'shape' && drawing.text) yield drawing.text;
      break;
    case 'fieldStart':
      if ((embed as FieldStart).code) yield (embed as FieldStart).code!;
      break;
    case 'ruby':
      yield (embed as Ruby).base;
      yield (embed as Ruby).text;
  }
}

// A drawing and all in it, if it is a group.
export function* drawingsIn(drawing: Drawing): Generator<Drawing> {
  yield drawing;
  if (drawing.type === 'group') for (const child of drawing.children) yield* drawingsIn(child);
}
