// Upright letters below each other, in columns: a line break begins the next one, and so does the end of the cell if text is
// wrapped. They follow each other from left to right, those of East Asian text from right to left.
import type { Item, Scene } from '../../core/paint/scene.ts';
import { graphemes } from '../../core/text/layout/characters.ts';
import type { Look, Looks } from './look.ts';
import { EAST_ASIAN } from './sizes.ts';

interface Column {
  readonly letters: readonly string[];
  readonly width: number;
  readonly ends: boolean;                  // a line of the text, which goes on in the next column otherwise
}

export interface StackedText {
  readonly columns: readonly Column[];     // from left to right
  readonly rightToLeft: boolean;
  readonly width: number;
  readonly height: number;
}


export function stackedText(text: string, look: Look, { fonts, rules }: Looks, height: number): StackedText {
  const { font, line: { height: step } } = look, most = look.wrap ? Math.max(1, Math.floor(height / step + 0.01)) : Infinity;
  const columns = text.split(/\r\n|\r|\n/).flatMap((line) => {
    const letters = [...graphemes(line)], parts: Column[] = [];
    for (let at = 0; at === 0 || at < letters.length;) {
      let end = at + most, next = end;
      if (rules.excelText && end < letters.length) {
        // Excel breaks a column at a space if the next word would not fit.
        for (let i = end; i > at; i--) if (letters[i] === ' ') {
          end = i;
          next = i + 1;
          break;
        }
      }
      const part = letters.slice(at, end);
      const width = rules.excelText ? step : Math.max(0, ...part.map((letter) => fonts.width(letter, font)));
      parts.push({ letters: part, width, ends: next >= letters.length });
      at = next;
    }
    return parts;
  });
  const rightToLeft = EAST_ASIAN.test(text);
  return {
    columns: rightToLeft ? columns.reverse() : columns, rightToLeft,
    width: columns.reduce((sum, { width }) => sum + width, 0), height: Math.max(...columns.map(({ letters }) => letters.length)) * step,
  };
}

// The columns with the same room between them over a width, and each aligned in a height as the cell is vertically.
export function paintStacked(
  { columns, width: narrowest }: StackedText, look: Look, { fonts, rules }: Looks, x: number, y: number, width: number, height: number,
): Scene {
  const { font, line, text: style, vertical } = look, gap = columns.length > 1 ? (width - narrowest) / (columns.length - 1) : 0;
  let left = x;
  return columns.flatMap(({ letters, width: own, ends }): Item[] => {
    const start = left, free = Math.max(0, height - letters.length * line.height);
    left += own + gap;
    const spreads = !rules.excelText && letters.length > 1 && (vertical === 'distributed' || (vertical === 'justify' && !ends));
    const top = y + (spreads ? 0 : vertical === 'bottom' ? free : vertical === 'center' || vertical === 'distributed' ? free / 2 : 0);
    const step = line.height + (spreads ? free / (letters.length - 1) : 0);
    return letters.flatMap((letter, i): Item[] => {
      if (!letter.trim()) return [];
      const width = fonts.width(letter, font);
      return [{ type: 'text', x: start + (own - width) / 2, y: top + i * step + line.ascent, text: letter, font, fill: style.fill, width }];
    });
  });
}
