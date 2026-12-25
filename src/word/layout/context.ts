// What everything in a layout shares: the document with its styles applied, the fonts, how this document wants things
// done, and the memory of what has been measured. The memory is keyed by the objects that were measured, so it stays
// good from one version of a document to the next, where all but what was edited are the same objects.
import type { Fonts } from '../../core/fonts/fonts.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { layoutParagraph, type LayoutParagraph, type LineRegion, type ParagraphLayout } from '../../core/text/layout.ts';
import type { WordDocument } from '../model.ts';
import { layStory, type Flowed } from './flow.ts';
import type { PageFacts, Story, TableFormat } from './format.ts';
import { measureWords, type ContentWidth } from './grid.ts';
import type { Source } from './source.ts';
import { measureTable, type MeasuredTable } from './tables.ts';

export interface Memory {
  readonly lines: WeakMap<LayoutParagraph, { readonly width: number; readonly from: number; readonly layout: ParagraphLayout }[]>;
  readonly widths: WeakMap<LayoutParagraph, ContentWidth>;
  readonly cells: WeakMap<Story, { readonly width: number; readonly flowed: Flowed }>;
  readonly tables: WeakMap<TableFormat, { readonly available: number; readonly measured: MeasuredTable }>;
}
export const emptyMemory = (): Memory => ({ lines: new WeakMap(), widths: new WeakMap(), cells: new WeakMap(), tables: new WeakMap() });

const REMEMBERED = 4; // layouts of one paragraph: columns of different widths, the rest of it on the next page

export class Context {
  readonly document: WordDocument;
  readonly source: Source;
  readonly fonts: Fonts;
  readonly memory: Memory;
  readonly addsSpacing: boolean;           // space below one paragraph and above the next: both, instead of the larger
  readonly breakTakesMark: boolean;        // a page break at the end of a paragraph takes the paragraph's mark along
  readonly tableTextLinesUp: boolean;      // the text in a table, not its border, is in line with the text around it

  constructor(source: Source, memory: Memory) {
    this.source = source;
    this.document = source.document;
    this.fonts = source.fonts;
    this.memory = memory;
    const { compatibility } = source.document.settings;
    this.addsSpacing = compatibility.doNotUseHTMLParagraphAutoSpacing === true;
    this.breakTakesMark = compatibility.splitPgBreakAndParaMark === true;
    this.tableTextLinesUp = Number(compatibility.compatibilityMode ?? 12) < 15;
  }

  // The lines of a paragraph in a column of its own, from an offset where a line begins.
  lines(text: LayoutParagraph, width: number, from: number): ParagraphLayout {
    let known = this.memory.lines.get(text);
    if (!known) this.memory.lines.set(text, (known = []));
    const found = known.find((entry) => entry.width === width && (entry.from === from || (from > 0 && entry.from === 0 && entry.layout.lines.some((line) => line.start === from))));
    if (found) return found.layout;
    const layout = layoutParagraph(text, { fonts: this.fonts, width, ...(from && { from }) });
    if (known.length >= REMEMBERED) known.shift();
    known.push({ width, from, layout });
    return layout;
  }

  // The same where the room changes from line to line. `top` is where the first goes.
  linesAround(text: LayoutParagraph, from: number, top: number, region: LineRegion): ParagraphLayout {
    return layoutParagraph(text, { fonts: this.fonts, width: region, top, ...(from && { from }) });
  }

  paragraphWidths(text: LayoutParagraph): ContentWidth {
    let widths = this.memory.widths.get(text);
    if (!widths) this.memory.widths.set(text, (widths = measureWords(text, this.fonts)));
    return widths;
  }

  // All of a text that stands on its own and is as high as it needs: a cell, a note, the text of a shape.
  cell(story: Story, width: number, facts: PageFacts): Flowed {
    const known = this.memory.cells.get(story);
    if (known?.width === width && !story.dynamic()) return known.flowed;
    const flowed = layStory({ context: this, facts, x: 0, y: 0, width, height: Infinity, spaceAbove: true }, story);
    this.memory.cells.set(story, { width, flowed });
    return flowed;
  }

  table(format: TableFormat, available: number, facts: PageFacts): MeasuredTable {
    const known = this.memory.tables.get(format);
    if (known?.available === available) return known.measured;
    const measured = measureTable(this, format, available, facts);
    this.memory.tables.set(format, { available, measured });
    return measured;
  }

  // The line above notes: how much room it takes, and where in that it is drawn.
  noteRule(_kind: 'footnote' | 'endnote', continued: boolean, width: number): { readonly height: number; readonly line: Rect } {
    return { height: 12, line: { x: 0, y: 6, width: continued ? width : Math.min(144, width), height: 0.5 } };
  }
}
