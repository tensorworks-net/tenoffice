// What stands in a line like a letter: how much room pictures, equations, text with ruby and the line above notes take.
import { layoutParagraph, type LayoutParagraph, type ParagraphLayout, type TextStyle } from '../../core/text/layout.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { letterCount } from '../../core/text/layout/characters.ts';
import { isParagraph, plainText, type RichText } from '../../core/text/text.ts';
import type { InlineDrawing, Ruby, WordEmbed } from '../model.ts';
import type { Context } from './context.ts';
import type { Extents, PageFacts } from './format.ts';

const RULE_LENGTH = 144;                   // of the line above notes: two inches

export function sizeOfObject(context: Context, embed: WordEmbed, style: TextStyle, width: number, facts: PageFacts): Extents | undefined {
  switch (embed.type) {
    case 'drawing': return embed.anchor ? undefined : drawingExtents(context, embed, width, facts);
    case 'separator': { // as high as the letters around it would be
      const { ascent, descent } = context.fonts.metrics({ family: style.font.latin, size: style.size });
      return { width: embed.continued ? width : Math.min(RULE_LENGTH, width), ascent, descent };
    }
    case 'ruby': {
      const { base, width: whole, top } = layRuby(context, embed, style), [line] = base.lines;
      return { width: whole, ascent: line!.baseline + Math.max(0, -top), descent: line!.height - line!.baseline };
    }
    default: return undefined;
  }
}

// How far a drawing reaches beyond its box. Only .docx says it; a turned one needs the box around it all the same.
function overhangOf({ overhang, drawing: { frame } }: InlineDrawing): NonNullable<InlineDrawing['overhang']> {
  if (overhang || !frame?.rotation) return overhang ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const turn = (frame.rotation * Math.PI) / 180, cos = Math.abs(Math.cos(turn)), sin = Math.abs(Math.sin(turn)), { width, height } = frame;
  const beside = (width * cos + height * sin - width) / 2, above = (width * sin + height * cos - height) / 2;
  return { top: above, right: beside, bottom: above, left: beside };
}

// A rule takes all of the line, wherever in it it is drawn.
function drawingExtents(context: Context, embed: InlineDrawing, column: number, facts: PageFacts): Extents {
  const { top, right, bottom, left } = overhangOf(embed),
    { width, height } = context.drawingSize(embed, facts, column - left - right);
  return { width: embed.rule ? Math.max(column, 0) : width + left + right, ascent: height + top + bottom, descent: 0 };
}

// Where a drawing is in the room it has in its line.
export function drawingInLine(context: Context, embed: InlineDrawing, box: Rect, facts: PageFacts): Rect {
  const { left, top, right } = overhangOf(embed), { rule } = embed;
  const { width, height } = context.drawingSize(embed, facts, box.width - left - right);
  if (!rule) return { x: box.x + left, y: box.y + top, width, height };
  const own = rule.percent !== undefined ? box.width * rule.percent : width ? Math.min(width, box.width) : box.width;
  return { x: box.x + (box.width - own) * SHARE[rule.align], y: box.y + top, width: own, height };
}
const SHARE = { left: 0, center: 0.5, right: 1 } as const;

// ---- ruby ----

export interface RubyLayout {
  readonly base: ParagraphLayout;
  readonly above: ParagraphLayout;
  readonly width: number;
  readonly left: number;                   // where the small text begins
  readonly top: number;                    // and how far below the top of the base, which is less than 0
}

const rubies = new WeakMap<Ruby, { readonly style: TextStyle; readonly layout: RubyLayout }>();

export function layRuby(context: Context, ruby: Ruby, style: TextStyle): RubyLayout {
  const known = rubies.get(ruby);
  if (known?.style === style) return known.layout;
  const line = (text: RichText, size: number, spacing = style.spacing): ParagraphLayout => {
    const own: TextStyle = { ...style, size, ...(spacing !== undefined && { spacing }) }, first = text.blocks.find(isParagraph);
    const paragraph: LayoutParagraph = { inlines: first ? [{ text: plainText({ blocks: [first] }), style: own }] : [], mark: own,
      wrap: false };
    return layoutParagraph(paragraph, { fonts: context.fonts, width: 0 });
  };
  const size = ruby.size ?? style.size / 2, base = line(ruby.base, style.size), plain = line(ruby.text, size), width = Math.max(base.width, plain.width);
  const room = width - plain.width, letters = letterCount(plainText(ruby.text)), { align = 'center', raise } = ruby;
  // Spread: with as much room between the letters as there is, or with half of that also before the first and after the last.
  const gap = room <= 0 ? 0 : align === 'distributeSpace' ? room / letters : align === 'distributeLetter' && letters > 1 ? room / (letters - 1) : 0;
  const above = gap ? line(ruby.text, size, (style.spacing ?? 0) + gap) : plain;
  const left = gap ? (align === 'distributeSpace' ? gap / 2 : 0) : align === 'left' ? 0 : align === 'right' ? room : room / 2;
  const top = raise === undefined ? -0.8 * above.height : base.lines[0]!.baseline - raise - above.lines[0]!.baseline;
  const layout = { base, above, width, left, top };
  rubies.set(ruby, { style, layout });
  return layout;
}
