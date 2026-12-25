// Word count.
import { countText, piecesIn, textOf, type TextCount, type TextSelection } from '../../core/text/edit/index.ts';
import { plainText, textLength, type RichText } from '../../core/text/text.ts';
import type { InlineDrawing, Note, Ruby, Table, WordDocument, WordEmbed } from '../model.ts';
import { drawingsIn } from '../walk.ts';
import { rangesOf } from './cells.ts';

export interface Statistics extends TextCount {
  readonly paragraphs: number;             // that say something
  readonly tables: number;
  readonly objects: number;                // pictures, drawings, charts
}

// Of a selection, or of the whole text. `within` is whether text boxes, footnotes and endnotes count as well. Headers and
// comments do not, nor does what has been deleted while that is still there. Pages and lines are known to the layout.
export function statisticsOf(document: WordDocument, { selection, within = true }: { readonly selection?: TextSelection; readonly within?: boolean } = {}): Statistics {
  const sum = { words: 0, characters: 0, withSpaces: 0, paragraphs: 0, tables: 0, objects: 0 };
  for (const { path, from, to } of selection ? rangesOf(document, selection) : [{ path: ['body'], from: 0, to: textLength(document.body) }]) count(textOf(document, path), from, to);
  return sum;

  function count(text: RichText, from = 0, to = textLength(text)): void {
    let line = '';
    const end = (): void => {
      const { words, characters, withSpaces } = countText(line);
      sum.words += words;
      sum.characters += characters;
      sum.withSpaces += withSpaces;
      if (words) sum.paragraphs++;
      line = '';
    };
    for (const { text: run, embed, mark, props } of piecesIn(text, from, to)) {
      if (props.deleted || props.movedFrom) continue;
      if (run !== undefined) line += run;
      else if (mark) end();
      else if (embed) line += inside(embed as WordEmbed);
    }
    end();
  }

  // What it says in the line that it is in.
  function inside(embed: WordEmbed): string {
    switch (embed.type) {
      case 'table':
        sum.tables++;
        for (const { props, cells } of (embed as Table).rows) if (!props.deleted) for (const { content } of cells) count(content);
        return '';
      case 'drawing':
        sum.objects++;
        if (within) for (const drawing of drawingsIn((embed as InlineDrawing).drawing)) if (drawing.type === 'shape' && drawing.text) count(drawing.text);
        return '';
      case 'footnote': case 'endnote':
        if (within) count((embed as Note).content);
        return '';
      case 'ruby': return plainText((embed as Ruby).base);
      default: return '';
    }
  }
}
