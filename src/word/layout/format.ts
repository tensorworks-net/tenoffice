// What the flow has to know about each block of a text, with all styles applied: made by `source.ts`, used everywhere
// else in the layout.
import type { Paint } from '../../core/paint/scene.ts';
import type { LayoutOptions, LayoutParagraph, ObjectPiece, TextStyle } from '../../core/text/layout.ts';
import type { BorderLine, ParagraphProps } from '../../core/text/properties.ts';
import type { Paragraph, RichText } from '../../core/text/text.ts';
import type { Turn } from './turn.ts';
import type { Quoted } from './types.ts';
import type { ClearingBreak, CellProps, FieldStart, FrameProps, InlineDrawing, Note, RowProps, Table, TableBorders, TableProps, WordEmbed } from '../model.ts';

// A text with the formats of its blocks, which are made when they are asked for.
export interface Story {
  readonly text: RichText;
  readonly dynamic: () => boolean;         // something in it depends on the page it is on
  format(index: number): BlockFormat;
}

export type BlockFormat = ParagraphFormat | TableFormat | EmptyFormat;

// Of what takes up no room: a marker between paragraphs, a hidden paragraph, or one shown with the one before.
export interface EmptyFormat {
  readonly kind: 'empty';
  readonly style?: string;                 // of a hidden paragraph: the one after it is compared with that for contextual spacing
}

export interface ParagraphFormat {
  readonly kind: 'paragraph';
  readonly block: Paragraph;               // or the first of several whose text runs on
  readonly props: ParagraphProps;
  text(facts: PageFacts, width: number): LayoutParagraph; // the same object as long as nothing in it depends on them
  readonly dynamic: () => boolean;         // something does
  readonly style: string;                  // its id
  readonly before: number;
  readonly after: number;
  readonly automaticBefore?: boolean;      // HTML's margins, which vanish at the edges of a text
  readonly automaticAfter?: boolean;
  readonly borders?: ParagraphBorders;
  readonly shading?: Paint;
  readonly frame?: FrameProps & Pick<CellFormat, 'vertical'> & { readonly turn?: Turn; readonly suppressOverlap?: boolean };
  readonly turn?: Turn;                    // it runs down or up, and what is drawn in it stands upright all the same
  readonly floats: readonly { readonly offset: number; readonly drawing: InlineDrawing }[];
  // line breaks after which the text goes on below what floats
  readonly clears: readonly { readonly offset: number; readonly side: ClearingBreak['side'] }[];
  readonly notes: readonly { readonly offset: number; readonly note: Note }[];
  readonly changed?: boolean;              // has tracked changes: there is a bar beside its lines
}

export interface ParagraphBorders {
  readonly top?: BorderLine;
  readonly bottom?: BorderLine;
  readonly left?: BorderLine;
  readonly right?: BorderLine;
  readonly between?: BorderLine;
  readonly bar?: BorderLine;
}

export interface TableFormat {
  readonly kind: 'table';
  readonly table: Table;
  readonly nested?: true;                  // in a cell
  readonly autofitToFirstFixedWidthCell?: true;
  readonly props: TableProps;
  readonly rows: readonly RowFormat[];
  readonly begins?: string;                // the style of the first paragraph in it, for contextual spacing
  readonly ends?: string;                  // that of the mark of its last row
  readonly edited?: { readonly before: WeakRef<TableFormat>; readonly rows: readonly number[] }; // only these rows are others than in an earlier version
}
export interface RowFormat {
  readonly props: RowProps;
  readonly cells: readonly CellFormat[];
}
export interface CellFormat {
  readonly props: CellProps;               // the borders are those of the cell's own four sides
  readonly margins: Edges;
  readonly parted?: TableBorders;          // the lines above and below it where a page ends, if they are others
  readonly shading?: Paint;
  readonly vertical?: NonNullable<LayoutOptions['vertical']>; // it will be turned to run down, by itself or with the page
  readonly story: Story;
}

export interface Edges {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

// What fields may want to know of the page they are on.
export interface PageFacts {
  readonly number: PageNumber;
  readonly chapterStart?: string;
  numberAt?(field: FieldStart, block?: number): PageNumber;
  readonly pages: number | undefined;      // unknown until all have been laid out
  readonly section: number;
  readonly sectionPages: number | undefined;
  readonly usesReferences?: boolean;
  reference?(field: FieldStart): string | undefined;
  // in headers: the text on this page, or before it, in a style (or its number)
  readonly styled?: ((quote: Omit<Quoted, 'text'>) => string | undefined) | undefined;
  noteNumber(note: Note): string;
  readonly notesByPage: boolean;           // which depends on the page, for they are counted anew on each
  readonly endless?: true;                 // there are no pages: fields show what they were saved with
  sizeOf(object: WordEmbed, style: TextStyle, width: number, turn?: Turn): Extents | undefined; // of one that takes room in the line
}
export interface Extents {
  readonly width: number;
  readonly ascent: number;
  readonly descent: number;
  readonly pieces?: readonly ObjectPiece[]; // where it does not fit into one line
  readonly rtl?: boolean;
}
export interface PageNumber {
  readonly value: number;
  readonly text: string;                   // as the section wants it: 'iv'
}
