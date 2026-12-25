// How narrow and how wide a paragraph can be, for the columns of a table that fit their content.
import type { Fonts } from '../../fonts/fonts.ts';
import type { LayoutParagraph } from '../layout.ts';
import { analyze } from './analyze.ts';
import { layoutParagraph } from './paragraph.ts';

export interface ContentWidth {
  readonly min: number;                    // no word is divided
  readonly max: number;                    // no line is broken but where the text says so
}

export function contentWidth(paragraph: LayoutParagraph, fonts: Fonts): ContentWidth {
  const max = layoutParagraph(paragraph, { fonts, width: 1e7 }).width;
  const first = paragraph.indentFirst ?? 0, sides = (paragraph.indentStart ?? 0) + (paragraph.indentEnd ?? 0);
  let min = 0, word = first;
  for (const { width, space, breakBefore, join, item } of analyze(paragraph, fonts).pieces) {
    if (breakBefore || item.kind === 'break' || item.kind === 'tab') { min = Math.max(min, word); word = 0; }
    if (!space && item.kind !== 'tab') word += width + (word ? join : 0);
  }
  return { min: Math.min(max, sides + Math.max(min, word)), max };
}
