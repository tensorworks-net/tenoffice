// What stands in a line like a letter: how much room pictures, equations, text with ruby and the line above notes take.
import { layoutParagraph, type LayoutParagraph, type ObjectPiece, type ParagraphLayout, type TextStyle } from '../../core/text/layout.ts';
import { reachFrom } from '../../core/drawing/geometry/reach.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { graphemes, letterCount } from '../../core/text/layout/characters.ts';
import { isParagraph, plainText, type RichText } from '../../core/text/text.ts';
import type { InlineDrawing, Ruby, WordEmbed } from '../model.ts';
import { paintLines } from '../../core/text/layout/paint.ts';
import type { Context } from './context.ts';
import type { Extents, PageFacts } from './format.ts';
import { turnedSides, type Turn } from './turn.ts';

const RULE_LENGTH = 144;                   // of the line above notes: two inches

export function sizeOfObject(context: Context, embed: WordEmbed, style: TextStyle, width: number, facts: PageFacts, turn?: Turn): Extents | undefined {
  switch (embed.type) {
    case 'drawing': return embed.anchor ? undefined : turn && !embed.rule ? uprightExtents(context, embed, style, width, facts, turn) : drawingExtents(context, embed, width, facts);
    case 'separator': { // as high as the letters around it would be
      const { ascent, descent } = context.fonts.metrics({ family: style.font.latin, size: style.size });
      return { width: embed.continued ? width : Math.min(RULE_LENGTH, width), ascent, descent };
    }
    case 'ruby': {
      const { base, above, width: whole, top } = layRuby(context, embed, style), { baseline, height } = base.lines[0]!;
      return { width: whole, ascent: baseline + Math.max(0, -top), descent: Math.max(height, top + above.height) - baseline,
        ...(base.width > width && inPieces(context, embed, style)) };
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

// In a line that runs down or up a picture has its height along it. Between upright letters it is about their middle, like them.
function uprightExtents(context: Context, embed: InlineDrawing, style: TextStyle, column: number, facts: PageFacts, turn: Turn): Extents {
  const { top, right, bottom, left } = turnedSides(turn, sidesOf(context, embed)), { width: across, height: along } = context.drawingSize(embed, facts, column);
  const high = across + top + bottom, { ascent, descent } = context.fonts.metrics({ family: style.font.eastAsian ?? style.font.latin, size: style.size }),
    below = turn === 90 ? Math.max(0, high / 2 - (ascent - descent) / 2) : 0;
  return { width: along + left + right, ascent: high - below, descent: below };
}

// Where a drawing is in the room it has in its line, and in that of the text if this runs down or up.
export function drawingInLine(context: Context, embed: InlineDrawing, box: Rect, facts: PageFacts, turn?: Turn): Rect {
  if (turn && !embed.rule) {
    const { left, top } = turnedSides(turn, sidesOf(context, embed)), { width, height } = context.drawingSize(embed, facts, box.width);
    return { x: box.x + left, y: box.y + top, width: height, height: width };
  }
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
  readonly baseLeft: number;
  readonly left: number;                   // where the small text begins
  readonly top: number;                    // and how far below the top of the base: less than 0, if it is above
}

const rubies = new WeakMap<Ruby, { readonly style: TextStyle; readonly layout: RubyLayout }>();

// The look of the text it stands in, with what its own first letters say of their size and font.
function lookOf({ blocks }: RichText, style: TextStyle): TextStyle {
  const props = blocks.find(isParagraph)?.content.find(({ text }) => text)?.props, { size = style.size, bold = style.bold, italic = style.italic, font } = props ?? {};
  const names = Object.fromEntries(Object.entries(font ?? {}).filter(([, name]) => typeof name === 'string' && !name.startsWith('+')));
  return { ...style, size, font: { ...style.font, ...names }, ...(bold !== undefined && { bold }), ...(italic !== undefined && { italic }) };
}

const lettersOf = ({ blocks }: RichText): string => { const first = blocks.find(isParagraph); return first ? plainText({ blocks: [first] }) : ''; };
function layLine(context: Context, text: string, style: TextStyle, more: Partial<LayoutParagraph> = {}): ParagraphLayout {
  return layoutParagraph({ inlines: text ? [{ text, style }] : [], mark: style, wrap: false,
    ...(context.source.document.settings.textRules !== 'writer' && { compatibility: { lineHeight: 'word' } }), ...more }, { fonts: context.fonts, width: 0 });
}

export function layRuby(context: Context, ruby: Ruby, style: TextStyle): RubyLayout {
  const known = rubies.get(ruby);
  if (known?.style === style) return known.layout;
  const line = (text: RichText, size: number, spacing = style.spacing): ParagraphLayout =>
    layLine(context, lettersOf(text), { ...lookOf(text, style), size, ...(spacing !== undefined && { spacing }) });
  const keep = (layout: RubyLayout): RubyLayout => { rubies.set(ruby, { style, layout }); return layout; };
  if (ruby.position === 'beside') {
    const size = ruby.size ?? style.size / 2, base = line(ruby.base, lookOf(ruby.base, style).size);
    const above = layLine(context, [...graphemes(lettersOf(ruby.text))].join('\v'), { ...lookOf(ruby.text, style), size }, { lineSpacing: { exactly: size } });
    return keep({ base, above, width: base.width + above.width, baseLeft: 0, left: base.width, top: (base.height - above.height) / 2 });
  }
  const size = ruby.size ?? style.size / 2, base = line(ruby.base, lookOf(ruby.base, style).size), plain = line(ruby.text, size), width = Math.max(base.width, plain.width);
  const room = width - plain.width, letters = letterCount(plainText(ruby.text)), { align = 'center', raise } = ruby;
  // Spread: with as much room between the letters as there is, or with half of that also before the first and after the last.
  const gap = room <= 0 ? 0 : align === 'distributeSpace' ? room / letters : align === 'distributeLetter' && letters > 1 ? room / (letters - 1) : 0;
  const above = gap ? line(ruby.text, size, (style.spacing ?? 0) + gap) : plain;
  const left = gap ? (align === 'distributeSpace' ? gap / 2 : 0) : align === 'left' ? 0 : align === 'right' ? room : room / 2;
  const top = ruby.position === 'below' ? base.height : raise === undefined ? -0.8 * above.height : base.lines[0]!.baseline - raise - above.lines[0]!.baseline;
  return keep({ base, above, width, baseLeft: (width - base.width) / 2, left, top });
}

// A base that is longer than a line, word by word and with the small text over the first of them, as LibreOffice has it. Word
// makes no line end in it; doing so here too keeps all of the text on the page.
function inPieces(context: Context, ruby: Ruby, style: TextStyle): Pick<Extents, 'pieces' | 'rtl'> {
  const text = lettersOf(ruby.base), own = lookOf(ruby.base, style), space = context.fonts.width(' ', { family: own.font.latin, size: own.size });
  const pieces = [...text.matchAll(/(\s*)([^\s\u2e80-\u9fff\uac00-\ud7a3]+|\S)/gu)].map(([, before = '', word = ''], i): ObjectPiece => {
    const base = { blocks: ruby.base.blocks.filter(isParagraph).slice(0, 1).map((one) => ({ ...one, content: one.content.slice(0, 1).map((run) => ({ ...run, text: word })) })) };
    const laid = i ? undefined : layRuby(context, { ...ruby, base }, style), line = laid?.base ?? layLine(context, word, own), { baseline, height } = line.lines[0]!;
    const up = Math.max(0, -(laid?.top ?? 0)), scene = paintLines(line, laid?.baseLeft ?? 0, up);
    return { width: laid?.width ?? line.width, ascent: baseline + up, descent: Math.max(height, laid ? laid.top + laid.above.height : 0) - baseline,
      scene: laid ? [...paintLines(laid.above, laid.left, up + laid.top), ...scene] : scene, ...(before && { gap: before.length * space }) };
  });
  return pieces.length > 1 ? { pieces, ...(/^[^\p{L}]*[\u0590-\u08ff]/u.test(text) && { rtl: true }) } : {};
}
