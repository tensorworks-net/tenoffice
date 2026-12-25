// The text of a cell in lines: wrapped, rich, or with letters one below the other. The shared text engine breaks the lines;
// how high they are is Excel's affair.
import type { Fonts } from '../../core/fonts/fonts.ts';
import type { Item, Paint, Scene } from '../../core/paint/scene.ts';
import { layoutParagraph, paintLines, type LayoutInline, type LayoutParagraph, type Line } from '../../core/text/layout.ts';
import type { Alignment } from '../../core/text/properties.ts';
import { isParagraph, plainText, type RichText } from '../../core/text/text.ts';
import { readsRightToLeft } from './line.ts';
import type { Look, Looks } from './look.ts';
import { lineSize } from './sizes.ts';

export interface TextBlock {
  readonly width: number;                  // of the widest line
  readonly height: number;
  readonly lines: readonly { readonly top: number; readonly height: number; readonly scene: Scene }[]; // from the block's top left
}

export interface BlockOptions {
  readonly width?: number;                 // where lines are broken. Absent: only where the text says so
  readonly align?: 'left' | 'center' | 'right' | 'justify' | 'distributed';
  readonly justifyLast?: boolean;
  readonly paint?: Paint;                  // the color that a number format asks for
}

export function textBlock(text: string | RichText, look: Look, looks: Looks, options: BlockOptions = {}): TextBlock {
  const { fonts } = looks, { width, align = 'left', justifyLast = align === 'distributed', paint } = options;
  const base = paint ? { ...look.text, fill: paint } : look.text;
  const rtl = look.rtl ?? readsRightToLeft(typeof text === 'string' ? text : plainText(text));
  const stretches = align === 'justify' || align === 'distributed';
  const room = width ?? 0, lines: { top: number; height: number; scene: Scene }[] = [];
  let top = 0, widest = 0;
  for (const inlines of paragraphsOf(text, base, looks)) {
    const paragraph: LayoutParagraph = {
      inlines: stretches && justifyLast ? [...inlines, { text: '\v', style: base }] : inlines, mark: base, rtl, wrap: width !== undefined,
      align: stretches ? 'justify' : align satisfies Alignment, compatibility: { lineHeight: 'cells', expandBrokenLines: true, trailingSpaces: 'hang' },
    };
    const layout = layoutParagraph(paragraph, { fonts, width: room });
    widest = Math.max(widest, layout.width);
    for (const line of stretches && justifyLast ? layout.lines.slice(0, -1) : layout.lines) {
      const placed = asInCells(line, top, look, fonts);
      const middle = align === 'distributed' && line.width < room - 0.1 ? (room - line.width) / 2 - line.x : 0; // a single word has nothing to be spread
      lines.push({ top, height: placed.height, scene: paintLines({ lines: [placed] }, middle, 0) });
      top += placed.height;
    }
  }
  return { width: widest, height: top, lines };
}

function paragraphsOf(text: string | RichText, base: Look['text'], looks: Looks): (readonly LayoutInline[])[] {
  if (typeof text === 'string') return text.split(/\r\n|\r|\n/).map((line) => (line ? [{ text: line, style: base }] : []));
  return text.blocks.filter(isParagraph).map(({ content }) => content.flatMap(({ text, props }) => (text ? [{ text, style: looks.style(props, base) }] : [])));
}

// A line with the height Excel gives it, by the largest font in it.
function asInCells(line: Line, top: number, look: Look, fonts: Fonts): Line {
  let above = 0, below = 0;
  for (const { font, style, kind } of line.fragments) {
    if (kind !== 'text' || !font) continue;
    const { ascent, height } = lineSize(fonts, { ...font, size: style.size });
    above = Math.max(above, ascent);
    below = Math.max(below, height - ascent);
  }
  if (!above) [above, below] = [look.line.ascent, look.line.height - look.line.ascent];
  const moved = above - line.baseline;
  return {
    ...line, top, height: above + below, baseline: above,
    fragments: line.fragments.map((fragment) => ({ ...fragment, y: fragment.y + moved, baseline: fragment.baseline + moved })),
  };
}

// Letters one below the other, each in the middle; a line break begins another column to the right.
export function stackedBlock(text: string, look: Look, looks: Looks, height: number): TextBlock {
  const { fonts } = looks, { font, text: style, line } = look, step = line.height;
  const most = Math.max(1, Math.floor(height / step + 0.01)), columns: string[][] = [];
  for (const part of text.split('\n')) {
    const letters = Array.from(part);
    if (look.wrap) for (let i = 0; i < Math.max(letters.length, 1); i += most) columns.push(letters.slice(i, i + most));
    else columns.push(letters);
  }
  const widths = columns.map((letters) => Math.max(0, ...letters.map((letter) => fonts.width(letter, font))));
  const rows = Math.max(...columns.map(({ length }) => length));
  const lines = Array.from({ length: rows }, (_, row) => {
    let x = 0;
    const scene = columns.flatMap((letters, i): Item[] => {
      const letter = letters[row], left = x;
      x += widths[i]!;
      if (letter === undefined || letter === ' ') return [];
      const width = fonts.width(letter, font);
      return [{ type: 'text', x: left + (widths[i]! - width) / 2, y: row * step + line.ascent, text: letter, font, fill: style.fill, width }];
    });
    return { top: row * step, height: step, scene };
  });
  return { width: widths.reduce((sum, width) => sum + width, 0), height: rows * step, lines };
}
