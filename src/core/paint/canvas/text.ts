// Text on a canvas, as wide as layout found it to be. The fonts here and there are normally the same, and then the
// glyphs only have to be drawn; when they are not, they are stretched sideways, which keeps ligatures and joined
// scripts whole.
import type { Fonts } from '../../fonts/fonts.ts';
import { itemBounds } from '../bounds.ts';
import type { Font, Paint, TextItem } from '../scene.ts';
import { type Context, type Painter, setStroke } from './painter.ts';
import { styleOf, withMask } from './style.ts';

export function drawText(painter: Painter, item: TextItem): void {
  const { fill, stroke } = item;
  if (fill) drawPart(painter, item, fill, 'fill');
  if (stroke) drawPart(painter, item, stroke.paint, 'stroke');
}

function drawPart(painter: Painter, item: TextItem, paint: Paint, part: 'fill' | 'stroke'): void {
  const { context } = painter;
  const glyphs = place(context, item, painter.fonts);
  // Stretching the glyphs would stretch what they are painted with.
  const style = paint.type === 'solid' || glyphs.stretch === 1 ? styleOf(painter, paint) : undefined;
  if (style) {
    context[`${part}Style`] = style;
    draw(context, item, glyphs, part);
  } else {
    withMask(painter, itemBounds(item), paint, ({ context }) => draw(context, item, place(context, item, painter.fonts), part));
  }
}

function draw(context: Context, item: TextItem, { stretch, pieces }: Glyphs, part: 'fill' | 'stroke'): void {
  if (part === 'stroke') setStroke(context, item.stroke!);
  const write = part === 'fill' ? 'fillText' : 'strokeText';
  if (stretch !== 1) {
    context.save();
    context.transform(stretch, 0, 0, 1, item.x * (1 - stretch), 0);
  }
  for (const { text, x } of pieces) context[write](text, item.x + x, item.y);
  if (stretch !== 1) context.restore();
}

// What to write where, relative to the item, before all of it is stretched.
interface Glyphs {
  readonly stretch: number;
  readonly pieces: readonly { readonly text: string; readonly x: number }[];
}

const NEARLY = 0.001;

// Sets the font and all that goes with it on the context.
function place(context: Context, { text, font, width, rtl, spacing = 0, wordSpacing = 0, scale = 1, features = [], language }: TextItem, fonts?: Pick<Fonts, 'resolve'>): Glyphs {
  context.font = cssFont(font, fonts);
  context.textAlign = 'left';
  context.textBaseline = 'alphabetic';
  context.direction = rtl ? 'rtl' : 'ltr';
  if ('lang' in context) context.lang = language ?? 'inherit';
  const spaced = 'letterSpacing' in context;
  if (spaced) {
    context.letterSpacing = `${spacing / scale || (features.includes('-liga') ? NO_LIGATURES : 0)}px`;
    context.wordSpacing = `${wordSpacing / scale}px`;
    context.fontKerning = features.includes('-kern') ? 'none' : 'normal';
    context.fontVariantCaps = features.includes('smcp') ? (features.includes('c2sc') ? 'all-small-caps' : 'small-caps') : 'normal';
    context.textRendering = 'geometricPrecision'; // the same proportions at every zoom
  }
  let natural = context.measureText(text).width;
  let pieces: Glyphs['pieces'] = [{ text, x: 0 }];
  if (!spaced && (spacing || wordSpacing)) {
    ({ pieces, natural } = spread(context, text, natural, spacing / scale, wordSpacing / scale, rtl));
  }
  const stretch = natural > 0 && width > 0 ? width / natural : 1;
  return { stretch: Math.abs(stretch - 1) < NEARLY ? 1 : stretch, pieces };
}

// Any letter spacing turns ligatures off, which canvas has no other way to ask for.
const NO_LIGATURES = 0.0001;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// Letter by letter, where the canvas cannot space them itself.
function spread(context: Context, text: string, width: number, spacing: number, wordSpacing: number, rtl = false) {
  const placed: { text: string; before: number; after: number }[] = [];
  let extra = 0;
  for (const { segment, index } of graphemes.segment(text)) {
    const before = context.measureText(text.slice(0, index)).width + extra;
    extra += spacing + (segment === ' ' || segment === '\u00a0' ? wordSpacing : 0);
    placed.push({ text: segment, before, after: before + context.measureText(segment).width });
  }
  const natural = width + extra;
  return { natural, pieces: placed.map(({ text, before, after }) => ({ text, x: rtl ? natural - after : before })) };
}

const quoted = (family: string): string => `"${family.replace(/["\\]/g, '\\$&')}"`;

export const cssFont = ({ family, size, bold, italic }: Font, fonts?: Pick<Fonts, 'resolve'>): string =>
  `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px ${quoted(fonts?.resolve(family) ?? family)}, sans-serif`;
