// What stands in a line like a letter: how much room pictures, equations, text with ruby and the line above notes take.
import { layoutParagraph, type LayoutParagraph, type ObjectPiece, type ParagraphLayout, type TextStyle } from '../../core/text/layout.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { graphemes, letterCount } from '../../core/text/layout/characters.ts';
import { isParagraph, plainText, type RichText } from '../../core/text/text.ts';
import type { InlineDrawing, Ruby, WordEmbed } from '../model.ts';
import { paintLines } from '../../core/text/layout/paint.ts';
import type { Context } from './context.ts';
import type { Extents, PageFacts } from './format.ts';
import { keptFree, overhangOf } from './obstacles.ts';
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
        ...(whole > width && base.width > width && inPieces(context, embed, style)) };
    }
    default: return undefined;
  }
}

// In Writer the margins of a drawing count in a line, too.
const sidesOf = ({ countsMargins }: Context, embed: InlineDrawing): NonNullable<InlineDrawing['overhang']> => (countsMargins ? keptFree : overhangOf)(embed);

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

const rubies = new WeakMap<Ruby, { readonly style: TextStyle; readonly fonts: Context['fonts']; readonly writer: boolean; readonly layout: RubyLayout }>();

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
  const known = rubies.get(ruby), writer = context.source.document.settings.textRules === 'writer', { fonts } = context;
  if (known?.style === style && known.fonts === fonts && known.writer === writer) return known.layout;
  const keep = (layout: RubyLayout): RubyLayout => { rubies.set(ruby, { style, fonts, writer, layout }); return layout; };
  const word = lettersOf(ruby.base), small = lettersOf(ruby.text), own = lookOf(ruby.base, style), base = layLine(context, word, own);
  const size = ruby.size ?? style.size / 2, look = { ...lookOf(ruby.text, style), size };
  if (ruby.position === 'beside') {
    const above = layLine(context, [...graphemes(small)].join('\v'), look, { lineSpacing: { exactly: size } });
    return keep({ base, above, width: base.width + above.width, baseLeft: 0, left: base.width, top: (base.height - above.height) / 2 });
  }
  const plain = layLine(context, small, look), width = Math.max(base.width, plain.width), { raise } = ruby;
  // Writer aligns the shorter of the two lines, even if it is the base (OpenOffice TESTMETA.odt).
  const under = base.width < plain.width, align = under && !writer ? 'center' : ruby.align;
  const room = Math.abs(base.width - plain.width), letters = letterCount(under ? word : small);
  // Spread: with as much room between the letters as there is, or with half of that also before the first and after the last.
  const gap = letters < 2 ? 0 : align === 'distributeSpace' ? room / letters : align === 'distributeLetter' ? room / (letters - 1) : 0;
  const spread = (text: string, style: TextStyle): ParagraphLayout => layLine(context, text, { ...style, spacing: (style.spacing ?? 0) + gap });
  const above = gap && !under ? spread(small, look) : plain;
  const left = gap ? (align === 'distributeSpace' ? gap / 2 : 0) : align === 'left' ? 0 : align === 'right' ? room : room / 2;
  const top = ruby.position === 'below' ? base.height : raise === undefined ? -(writer ? 1 : 0.8) * above.height : base.lines[0]!.baseline - raise - above.lines[0]!.baseline;
  return keep({ base: gap && under ? spread(word, own) : base, above, width, baseLeft: under ? left : 0, left: under ? 0 : left, top });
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
