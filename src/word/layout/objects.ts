// What stands in a line like a letter: how much room pictures, equations, text with ruby and the line above notes take.
import { layoutParagraph, type LayoutParagraph, type ParagraphLayout, type TextStyle } from '../../core/text/layout.ts';
import { reachFrom } from '../../core/drawing/geometry/reach.ts';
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

const NONE = { top: 0, right: 0, bottom: 0, left: 0 };
const overhangOf = ({ overhang, drawing: { frame } }: InlineDrawing): NonNullable<InlineDrawing['overhang']> => (frame ? reachFrom(frame, overhang) : overhang) ?? NONE;
// In Writer the margins of a drawing count in a line, too.
function sidesOf({ countsMargins }: Context, embed: InlineDrawing): NonNullable<InlineDrawing['overhang']> {
  const sides = overhangOf(embed), { margin } = embed;
  return countsMargins && margin ? { top: sides.top + margin.top, right: sides.right + margin.right, bottom: sides.bottom + margin.bottom, left: sides.left + margin.left } : sides;
}

// A rule takes all of the line, wherever in it it is drawn.
function drawingExtents(context: Context, embed: InlineDrawing, column: number, facts: PageFacts): Extents {
  const { top, right, bottom, left } = sidesOf(context, embed),
    { width, height } = context.drawingSize(embed, facts, column - left - right);
  return { width: embed.rule ? Math.max(column, 0) : width + left + right, ascent: height + top + bottom, descent: 0 };
}

// Where a drawing is in the room it has in its line.
export function drawingInLine(context: Context, embed: InlineDrawing, box: Rect, facts: PageFacts): Rect {
  const { left, top, right } = sidesOf(context, embed), { rule } = embed;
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

// The look of the text it stands in, with what its own first letters say of their size and font.
function lookOf({ blocks }: RichText, style: TextStyle): TextStyle {
  const props = blocks.find(isParagraph)?.content.find(({ text }) => text)?.props, { size = style.size, bold = style.bold, italic = style.italic, font } = props ?? {};
  const names = Object.fromEntries(Object.entries(font ?? {}).filter(([, name]) => typeof name === 'string' && !name.startsWith('+')));
  return { ...style, size, font: { ...style.font, ...names }, ...(bold !== undefined && { bold }), ...(italic !== undefined && { italic }) };
}

export function layRuby(context: Context, ruby: Ruby, style: TextStyle): RubyLayout {
  const known = rubies.get(ruby);
  if (known?.style === style) return known.layout;
  const line = (text: RichText, size: number, spacing = style.spacing): ParagraphLayout => {
    const own: TextStyle = { ...lookOf(text, style), size, ...(spacing !== undefined && { spacing }) }, first = text.blocks.find(isParagraph);
    const paragraph: LayoutParagraph = { inlines: first ? [{ text: plainText({ blocks: [first] }), style: own }] : [], mark: own,
      wrap: false, ...(context.source.document.settings.textRules !== 'writer' && { compatibility: { lineHeight: 'word' } }) };
    return layoutParagraph(paragraph, { fonts: context.fonts, width: 0 });
  };
  const size = ruby.size ?? style.size / 2, base = line(ruby.base, lookOf(ruby.base, style).size), plain = line(ruby.text, size), width = Math.max(base.width, plain.width);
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
