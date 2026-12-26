// Text on a canvas, as wide as layout found it to be. The fonts here and there are normally the same, and then the
// glyphs only have to be drawn; when they are not, they are stretched sideways, which keeps ligatures and joined
// scripts whole.
import { cssFamilies, type FontNames } from '../../fonts/css.ts';
import type { Font, Paint, TextItem } from '../scene.ts';
import { canSpace, type Context, type Painter, set, setStroke } from './painter.ts';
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
    withMask(painter, item, part, ({ context }) => draw(context, item, place(context, item, painter.fonts), part));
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

// A text that is drawn again, or on the picture that is kept of it, need not be measured again.
const measured = new WeakMap<TextItem, { readonly fonts: FontNames; readonly glyphs: Glyphs }>();

// Sets the font and all that goes with it on the context.
function place(context: Context, item: TextItem, fonts?: FontNames): Glyphs {
  const { text: said, font, width, rtl, spacing = 0, wordSpacing = 0, scale = 1, features = [], language } = item;
  const text = fonts?.written?.(said, font, { features }) ?? said;
  context.font = cssFont(font, fonts, said);
  set(context, 'textAlign', 'left');
  set(context, 'textBaseline', 'alphabetic');
  set(context, 'direction', rtl ? 'rtl' : 'ltr');
  if ('lang' in context && context.lang !== (language ?? 'inherit')) context.lang = language ?? 'inherit';
  const spaced = canSpace(context);
  if (spaced) {
    set(context, 'letterSpacing', `${spacing / scale || (features.includes('-liga') ? NO_LIGATURES : 0)}px`);
    set(context, 'wordSpacing', `${wordSpacing / scale}px`);
    set(context, 'fontKerning', features.includes('-kern') ? 'none' : 'normal');
    set(context, 'fontVariantCaps', features.includes('smcp') ? (features.includes('c2sc') ? 'all-small-caps' : 'small-caps') : 'normal');
    set(context, 'textRendering', 'geometricPrecision'); // the same proportions at every zoom
  }
  const known = fonts && measured.get(item);
  if (known && known.fonts === fonts) return known.glyphs;
  let natural = context.measureText(text).width;
  let pieces: Glyphs['pieces'] = [{ text, x: 0 }];
  if (!spaced && (spacing || wordSpacing)) {
    ({ pieces, natural } = spread(context, text, natural, spacing / scale, wordSpacing / scale, rtl));
  }
  const stretch = natural > 0 && width > 0 ? width / natural : 1;
  const glyphs = { stretch: Math.abs(stretch - 1) < NEARLY ? 1 : stretch, pieces };
  if (fonts) measured.set(item, { fonts, glyphs });
  return glyphs;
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

export const cssFont = (font: Font, fonts?: FontNames, text = ''): string =>
  `${font.italic ? 'italic ' : ''}${font.bold ? 'bold ' : ''}${font.size}px ${cssFamilies(text, font, fonts)}, sans-serif`;
