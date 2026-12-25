// What the flow has to know about each block of a text, with all styles applied: made by `source.ts`, used everywhere
// else in the layout.
import type { Paint } from '../../core/paint/scene.ts';
import type { LayoutParagraph } from '../../core/text/layout.ts';
import type { BorderLine, ParagraphProps } from '../../core/text/properties.ts';
import type { RichText } from '../../core/text/text.ts';
import type { CellProps, FrameProps, InlineDrawing, Note, RowProps, Table, TableProps } from '../model.ts';

// A text with the formats of its blocks, which are made when they are asked for.
export interface Story {
  readonly text: RichText;
  readonly dynamic: () => boolean;         // something in it depends on the page it is on
  format(index: number): BlockFormat;
}

export type BlockFormat = ParagraphFormat | TableFormat | EmptyFormat;

// Of what takes up no room: a marker between paragraphs, a hidden paragraph, or one shown with the one before.
export interface EmptyFormat { readonly kind: 'empty' }

export interface ParagraphFormat {
  readonly kind: 'paragraph';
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
  readonly frame?: FrameProps;
  readonly floats: readonly { readonly offset: number; readonly drawing: InlineDrawing }[];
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
  readonly props: TableProps;
  readonly rows: readonly RowFormat[];
}
export interface RowFormat {
  readonly props: RowProps;
  readonly cells: readonly CellFormat[];
}
export interface CellFormat {
  readonly props: CellProps;               // the borders are those of the cell's own four sides
  readonly margins: Edges;
  readonly shading?: Paint;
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
  readonly pages: number | undefined;      // unknown until all have been laid out
  readonly section: number;
  readonly sectionPages: number | undefined;
  readonly noteNumber?: (note: Note) => string; // where notes are counted anew on every page
}
export interface PageNumber {
  readonly value: number;
  readonly text: string;                   // as the section wants it: 'iv'
}
