// What laying out a document gives: pages, and on them fragments. A fragment is the part of a block that stands in one
// place: all of a paragraph, or its first three lines at the bottom of a page and the rest at the top of the next.
//
// Fragments know nothing of where they are: their coordinates are those of the story fragment around them, and
// blocks are numbered from the first one in it. So those of a page, a cell or a note can be used again when something
// before them changes, and only the page has to learn where it begins now.
import type { Matrix, Rect } from '../../core/paint/scene.ts';
import type { ParagraphLayout } from '../../core/text/layout.ts';
import type { RichText } from '../../core/text/text.ts';
import type { InlineDrawing, Note } from '../model.ts';
import type { Above } from './flow.ts';
import type { PageFacts, PageNumber, ParagraphFormat, TableFormat } from './format.ts';
import type { TableGrid } from './grid.ts';
import type { PageReferences } from './references.ts';
import type { Section } from './sections.ts';
import type { Turn } from './turn.ts';

// Where a story is broken: the next block to place, and how much of it has been placed already.
export interface Cursor {
  readonly block: number;
  readonly offset?: number;                // a paragraph: what comes from here on
  readonly row?: number;                   // a table: from this row on,
  readonly columnWidth?: number;           // measured in the column where it began
  readonly cells?: readonly CellRest[];    // of which, and of merged cells from above, some content has been placed
}
export interface CellRest {
  readonly row: number;
  readonly cell: number;
  readonly from?: Cursor;                  // absent: all of it has been placed
}

export const START: Cursor = { block: 0 };

// A stretch of a rich text laid out in a box.
export interface StoryFragment extends Rect {
  readonly text: RichText;
  readonly from: Cursor;
  readonly fromLeft?: boolean;             // vertical columns in reading order go from left to right
  readonly columns?: readonly StoryFragment[]; // of a section in a table cell, each with its own blocks and floats
  readonly blocks: readonly BlockFragment[]; // one for each block of the text, in order, from `from.block` on
  readonly floats: readonly FloatFragment[];
}

export type BlockFragment = ParagraphFragment | TableFragment | EmptyFragment;

export interface ParagraphFragment extends Rect { // the text area between the column's edges, borders and padding above and below included
  readonly type: 'paragraph';
  readonly format: ParagraphFormat;
  readonly layout: ParagraphLayout;
  readonly first: number;                  // lines: from this one,
  readonly last: number;                   // to before this one
  readonly begins: boolean;                // the first of them is where the paragraph begins, but for breaks before that
  readonly textTop: number;                // where the top of line `first` is, from the fragment's top
  readonly joinsAbove?: boolean;           // one box of borders with the paragraph before
  readonly joinsBelow?: boolean;
  readonly gapAbove?: number;              // the space above, which shading that goes on from the paragraph before fills
  readonly outside?: number;               // the part of its height that is below its borders and shading
}

export interface TableFragment extends Rect {
  readonly type: 'table';
  readonly format: TableFormat;
  readonly grid: TableGrid;
  readonly rows: readonly RowFragment[];
  readonly partedAbove?: boolean;          // a page begins in it, without header rows,
  readonly partedBelow?: boolean;          // or ends
}

export interface RowFragment {
  readonly row: number;
  readonly y: number;
  readonly height: number;
  readonly repeated?: boolean;             // a header row, shown again on a later page
  readonly cells: readonly CellFragment[]; // those that begin in this row, and at the top of a page those that go on from above
}

export interface CellFragment extends Rect { // in the table's coordinates
  readonly row: number;                    // the row it is in, of which the cell is
  readonly cell: number;
  readonly content: StoryFragment;         // in the cell's coordinates. Those of turned text are its own: see `cellMatrix`
  readonly turn?: 90 | 270;                // the text runs down or up
}

// Whether something has begun on an earlier page, or in another column.
export const isBegun = ({ block, offset = 0, row = 0, cells }: Cursor): boolean => block > 0 || offset > 0 || row > 0 || cells !== undefined;
export const isRowBegun = ({ row, cells }: RowFragment): boolean => cells.some((cell) => cell.row === row && isBegun(cell.content.from));
export function isTableBegun({ rows }: TableFragment): boolean {
  const first = rows.find(({ repeated }) => !repeated);
  return first !== undefined && (first.row > 0 || isRowBegun(first));
}

// Takes up no room: a marker, a hidden paragraph, or one that is shown elsewhere, in a frame or with the one before.
export interface EmptyFragment {
  readonly type: 'empty';
  readonly y: number;
}

// Something that stands beside the text. Its anchor is an offset in a block, counted like the story's.
export interface FloatFragment extends Rect {
  readonly block: number;                  // from the first of the story fragment
  readonly offset: number;
  readonly behind?: boolean;
  readonly z: number;
  readonly drawing?: InlineDrawing;        // either this,
  readonly content?: StoryFragment;        // or paragraphs in a frame, or a table, from the same story
  readonly turn?: Turn;                    // of the text around a drawing, which stands upright in it, or of the content
}

// ---- pages ----

export interface LaidPage {
  readonly index: number;
  readonly number: PageNumber;
  readonly section: Section;               // the one it begins with, which decides its margins and headers
  readonly width: number;
  readonly height: number;
  readonly blank?: boolean;                // left empty so that a section starts on an odd or even page
  readonly body: Rect;                     // the room between header and footer
  // where text runs down the page: from the coordinates of the body, its bands, notes and line numbers to the page's
  readonly turn?: Matrix;
  readonly bands: readonly Band[];         // from top to bottom
  readonly header?: HeaderFragment;
  readonly footer?: HeaderFragment;
  readonly notes: readonly NoteFragment[];
  readonly facts: PageFacts;               // for what is laid out only when it is seen: the text in shapes
  readonly separators: readonly StoryFragment[]; // the lines above notes
  readonly lineNumbers: readonly LineNumber[];
  readonly start: PageStart;
  readonly next?: PageStart;               // absent on the last page
  readonly reach: number;                  // what came of it depends on no block of the body from this one on
  readonly stuck?: boolean;                // nothing more would go on the pages after it: a mistake of ours, but no reason to go on forever
  readonly totals?: Totals | 'unknown';    // something on it says how many pages there are, and went by this
  readonly quoted?: readonly Quoted[];     // what its headers repeat of the text
}

// How many pages there are.
export interface Totals {
  readonly pages: number;
  readonly sections: readonly number[];    // in each section
  readonly references?: PageReferences;
}

// The text of a paragraph of some style, the first (or last) on the page or else the last before it.
export interface Quoted {
  readonly style: string;
  readonly last: boolean;
  readonly number: boolean;
  readonly scope?: 'full' | 'plain';
  readonly digitsOnly?: true;
  readonly text: string | undefined;
}

// The part of a section on a page: its columns side by side.
export interface Band extends Rect {
  readonly section: Section;
  readonly columns: readonly StoryFragment[]; // of the body, in the page's coordinates
}

export interface HeaderFragment {
  readonly id: string;                     // in the document's `headers`
  readonly content: StoryFragment;
  readonly box?: Rect;                     // around it, where its `HeaderRoom` has borders or a fill
}

export interface NoteFragment {
  readonly note: Note;
  readonly place: NotePlace;
  readonly content: StoryFragment;
}

// Where in the body a note is: the block, and the path from there. The first step of it is an offset in the block.
export interface NotePlace {
  readonly block: number;
  readonly path: readonly (string | number)[];
}

export interface NoteRest {
  readonly note: Note;
  readonly place: NotePlace;
  readonly from?: Cursor;                  // if some of it is there already
}

export interface LineNumber {
  readonly x: number;                      // of its right edge
  readonly y: number;                      // of the baseline
  readonly text: string;
}

// Everything that decides how a page and all after it come out. Two that are the same give the same pages.
export interface PageStart {
  readonly section: number;                // index of the section that goes on, or begins, here
  readonly at: Cursor;                     // in the body
  readonly fresh?: boolean;                // the section begins on this page
  readonly hard?: boolean;                 // in a new section, or after a break: the space above the first paragraph stays
  readonly spaceTaken?: number;            // so much of that is there already, below the text before the break
  readonly number: number;
  readonly afterBlank?: number;            // on a blank page before a section, the number the section will start at
  readonly lineNumber: number;             // the last one given
  readonly notes: readonly NoteRest[];     // footnotes that did not fit on the page before,
  readonly tables?: readonly Cursor[];     // and floating tables beside which the text goes on
  readonly above?: Above;                  // without pages: what is right above
  readonly endnotes?: { readonly index: number; readonly from: Cursor }; // the text is done, these are left. Infinity when only footnotes remain
}
