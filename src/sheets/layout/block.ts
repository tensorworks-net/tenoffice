// The text of a cell in lines, wrapped or rich. The shared text engine breaks the lines; how high they are is Excel's affair.
import type { Item, Paint, Scene } from '../../core/paint/scene.ts';
import { layoutParagraph, paintLines, type LayoutInline, type LayoutParagraph, type Line } from '../../core/text/layout.ts';
import type { Alignment } from '../../core/text/properties.ts';
import { isParagraph, plainText, type RichText } from '../../core/text/text.ts';
import { cellLetters, readsRightToLeft } from './line.ts';
import type { Look, Looks } from './look.ts';
import { soundsOf } from './phonetics.ts';

export interface TextBlock {
  readonly width: number;                  // of the widest line
  readonly height: number;
  readonly lines: readonly BlockLine[];
}
export interface BlockLine {
  readonly top: number;                    // from the block's top left
  readonly height: number;
  readonly scene: Scene;
  readonly line?: Line;                    // as it has been laid out. Absent: how the line below it is pronounced
}

export interface BlockOptions {
  readonly width?: number;                 // where lines are broken. Absent: only where the text says so
  readonly wrap?: boolean;                 // false: lines are aligned in the width, but not broken
  readonly align?: 'left' | 'center' | 'right' | 'justify' | 'distributed';
  readonly justifyLast?: boolean;
  readonly paint?: Paint;                  // the color that a number format asks for
  readonly sounds?: string;                // how it is pronounced, to be written above
}

export function textBlock(text: string | RichText, look: Look, looks: Looks, options: BlockOptions = {}): TextBlock {
  const { fonts } = looks, { width, wrap = width !== undefined, align = 'left', justifyLast = align === 'distributed', paint } = options;
  const base = paint ? { ...look.text, fill: paint } : look.text;
  const rtl = look.rtl ?? readsRightToLeft(typeof text === 'string' ? text : plainText(text));
  const stretches = align === 'justify' || align === 'distributed';
  const room = width ?? 0, lines: BlockLine[] = [];
  const sounds = options.sounds === undefined ? undefined : soundsOf(options.sounds, look, looks);
  let top = 0, widest = 0, start = 0;
  for (const inlines of paragraphsOf(text, base, looks)) {
    const paragraph: LayoutParagraph = {
      inlines: stretches && justifyLast ? [...inlines, { text: '\v', style: base }] : inlines, mark: base, rtl, wrap,
      // Excel may end a line with an opening bracket or start one with Japanese punctuation.
      ...(looks.rules.excelText && { eastAsianLineBreak: false }),
      align: stretches ? 'justify' : align satisfies Alignment, compatibility: { lineHeight: 'cells', expandBrokenLines: true, trailingSpaces: 'hang' },
    };
    const layout = layoutParagraph(paragraph, { fonts, width: room });
    widest = Math.max(widest, layout.width);
    const above = sounds?.above(layout, start);
    start += inlines.reduce((sum, inline) => sum + ('text' in inline ? inline.text.length : 0), 1);
    for (const [i, line] of (stretches && justifyLast ? layout.lines.slice(0, -1) : layout.lines).entries()) {
      if (sounds && above?.[i]) {
        lines.push({ top, height: sounds.height, scene: above[i] });
        top += sounds.height;
      }
      const middle = align === 'distributed' && line.width < room - 0.1 ? (room - line.width) / 2 - line.x : 0; // a single word has nothing to be spread
      const placed = asInCells(line, top, middle, look, looks);
      lines.push({ top, height: placed.height, scene: paintLines({ lines: [placed] }, 0, 0), line: placed });
      top += placed.height;
    }
  }
  return { width: widest, height: top, lines };
}

function paragraphsOf(text: string | RichText, base: Look['text'], looks: Looks): (readonly LayoutInline[])[] {
  if (typeof text === 'string') return cellLetters(text).split(/\r\n|\r|\n/).map((line) => (line ? [{ text: line, style: base }] : []));
  return text.blocks.filter(isParagraph)
    .map(({ content }) => content.flatMap(({ text, props }) => (text ? [{ text: cellLetters(text), style: looks.style(props, base) }] : [])));
}

// A line with the height Excel gives it, by the largest font in it, and moved to the right.
function asInCells(line: Line, top: number, right: number, look: Look, looks: Looks): Line {
  let above = 0, below = 0;
  for (const { font, style, kind, text } of line.fragments) {
    if (kind !== 'text' || !font) continue;
    const { ascent, height } = looks.line({ ...font, size: style.size }, text);
    above = Math.max(above, ascent);
    below = Math.max(below, height - ascent);
  }
  if (!above) [above, below] = [look.line.ascent, look.line.height - look.line.ascent];
  const moved = above - line.baseline;
  return {
    ...line, x: line.x + right, top, height: above + below, baseline: above,
    fragments: line.fragments.map((fragment) => ({ ...fragment, x: fragment.x + right, y: fragment.y + moved, baseline: fragment.baseline + moved })),
  };
}
