// A Word document. The body, every table cell, header, footnote and comment is a rich text (core/text); what stands in
// the text besides characters is one of the embeds below. Things that span text (fields, bookmarks, comments, content
// controls) are a start and an end marker in it, as in Word's own files, so they may cross paragraphs and each other.
import type { Color } from '../core/color.ts';
import type { OfficeDocument } from '../core/document/document.ts';
import type { Drawing, Fill } from '../core/drawing/model.ts';
import type { ColorMap, Theme } from '../core/drawing/theme.ts';
import type { BorderLine, CharacterProps, ParagraphProps, Revision, Shading, TextDirection } from '../core/text/properties.ts';
import type { Embed, RichText } from '../core/text/text.ts';

export interface WordDocument extends OfficeDocument {
  readonly kind: 'word';
  readonly body: RichText;
  readonly section: SectionProps;          // of the last section; the others are on the paragraph that ends them (`props.section`)
  readonly headers: Readonly<Record<string, RichText>>; // headers and footers, by the ids that sections refer to
  readonly styles: Readonly<Record<string, Style>>;
  readonly defaults: { readonly character: CharacterProps; readonly paragraph: ParagraphProps };
  readonly listDefinitions: Readonly<Record<string, ListDefinition>>;
  readonly lists: Readonly<Record<string, List>>;       // what a paragraph's `list.id` refers to
  readonly comments: Readonly<Record<string, Comment>>;
  readonly settings: Settings;
  readonly theme: Theme;
  readonly background?: Color;
  readonly backgroundFill?: Fill;          // when it is more than a color
  readonly noteSeparators?: NoteSeparators;
  readonly bibliography?: Bibliography;
}

// What stands between the text and the notes, where it is not the usual line. In it are `separator` embeds.
export interface NoteSeparators {
  readonly footnote?: NoteSeparator;
  readonly endnote?: NoteSeparator;
}
export interface NoteSeparator {
  readonly first?: RichText;               // above the notes that begin on the page
  readonly continued?: RichText;           // above those that go on from the page before
  readonly notice?: RichText;              // below those that go on on the next page
}

// What the fields CITATION and BIBLIOGRAPHY speak of (§22.6).
export interface Bibliography {
  // By its name, or whatever else Word has a style sheet for. word/fields knows how to write the ones with a name here.
  readonly style: 'APA' | 'MLA' | 'Chicago' | 'IEEE' | { readonly name: string; readonly file: string; readonly version?: string };
  readonly sources: readonly Source[];
}
export interface Source extends Readonly<Partial<Record<SourceText, string>>> {
  readonly tag: string;                    // what a CITATION field calls it
  readonly type: SourceType;
  readonly people?: Readonly<Partial<Record<Role, readonly Person[] | string>>>; // a string: an organization
  readonly extra?: string;
}
export interface Person { readonly last?: string; readonly first?: string; readonly middle?: string }
export type SourceType = 'Book' | 'BookSection' | 'JournalArticle' | 'ArticleInAPeriodical' | 'ConferenceProceedings' | 'Report' | 'InternetSite' | 'DocumentFromInternetSite' | 'ElectronicSource'
  | 'Art' | 'SoundRecording' | 'Performance' | 'Film' | 'Interview' | 'Patent' | 'Case' | 'Misc';
export type Role = 'author' | 'bookAuthor' | 'editor' | 'translator' | 'compiler' | 'artist' | 'composer' | 'conductor' | 'performer' | 'writer' | 'director' | 'producer' | 'interviewee' | 'interviewer' | 'inventor' | 'counsel';
export type SourceText = 'title' | 'shortTitle' | 'year' | 'month' | 'day' | 'city' | 'stateProvince' | 'countryRegion' | 'publisher' | 'edition' | 'volume' | 'numberVolumes' | 'issue' | 'pages' | 'chapterNumber'
  | 'bookTitle' | 'journalName' | 'periodicalTitle' | 'publicationTitle' | 'conferenceName' | 'internetSiteTitle' | 'url' | 'yearAccessed' | 'monthAccessed' | 'dayAccessed' | 'doi' | 'standardNumber'
  | 'institution' | 'department' | 'thesisType' | 'medium' | 'version' | 'comments' | 'albumTitle' | 'recordingNumber' | 'productionCompany' | 'distributor' | 'broadcaster' | 'broadcastTitle' | 'station'
  | 'theater' | 'court' | 'reporter' | 'caseNumber' | 'abbreviatedCaseNumber' | 'patentNumber' | 'kind' | 'language' | 'guid' | 'refOrder';

// ---- what stands in the text ----

export type WordEmbed =
  | Table | InlineDrawing | FieldStart | FieldEnd | Note | NoteMark | BookmarkStart | BookmarkEnd | CommentStart | CommentEnd
  | ControlStart | ControlEnd | MathEmbed | Ruby | PositionedTab | ClearingBreak | Separator | MoveMarker | PermissionStart | PermissionEnd
  | RawEmbed;

// Markers (starts and ends) take up no room. Those that stand between paragraphs in a file are at the start of the
// paragraph after them. Only before a table, or around whole paragraphs and tables for content controls, are they
// `block`. A text ends with a paragraph, after which there may be ends of controls but nothing else.

export interface Table extends Embed {
  readonly type: 'table';
  readonly block: true;
  readonly props: TableProps;
  readonly columns: readonly number[];     // the grid: widths, which cells span
  readonly previousColumns?: readonly number[]; // the grid before a tracked change, independently of cell widths
  readonly rows: readonly TableRow[];
}
export interface TableRow {
  readonly props: RowProps;
  readonly cells: readonly TableCell[];
}
export interface TableCell {
  readonly props: CellProps;
  readonly content: RichText;
}

export interface InlineDrawing extends Embed {
  readonly type: 'drawing';
  readonly drawing: Drawing;
  readonly anchor?: Anchor;                // absent: it stands in the line like a letter
  readonly margin?: { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number }; // kept free around it
  readonly overhang?: { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number }; // how far its outline, shadow or rotation reach beyond its box: counts in the line
  readonly rule?: { readonly percent?: number; readonly align: 'left' | 'center' | 'right' }; // a line across the column (<hr>), all of it if it has no width
  readonly vml?: DrawingSource;            // the w:pict or w:object that it was read from, with its texts left out
  readonly canvas?: DrawingSource;         // the a:graphic that a group was read from, if it is a locked canvas: what was pasted from PowerPoint, with text in the way of slides
  readonly alternative?: DrawingSource;    // the mc:Choice with the same in markup that is not understood here, of which this is the fallback
}
// XML that is written again for as long as the drawing is what it was when it was read, which `of` tells.
export interface DrawingSource { readonly xml: string; readonly of: string }

export interface Anchor {
  readonly x: AnchorPosition;
  readonly y: AnchorPosition;
  readonly wrap: 'none' | 'square' | 'tight' | 'through' | 'topAndBottom';
  readonly wrapSide?: 'both' | 'left' | 'right' | 'largest';
  readonly wrapPolygon?: readonly (readonly [number, number])[]; // fractions of the drawing's box
  readonly behind?: boolean;
  readonly z?: number;
  readonly overlap?: boolean;
  readonly locked?: boolean;
  readonly inCell?: boolean;
  readonly width?: { readonly relativeTo: string; readonly percent: number };
  readonly height?: { readonly relativeTo: string; readonly percent: number };
}
export interface AnchorPosition {
  readonly relativeTo: 'margin' | 'page' | 'column' | 'character' | 'paragraph' | 'line' | 'leftMargin' | 'rightMargin' | 'insideMargin' | 'outsideMargin' | 'topMargin' | 'bottomMargin';
  readonly offset?: number;
  readonly align?: 'left' | 'center' | 'right' | 'top' | 'bottom' | 'inside' | 'outside';
  readonly above?: 'space' | 'gap';        // of 'paragraph': counted from the top of the space above it, or of all that is between it and the one before (OpenDocument)
  readonly percent?: number;               // counts before `offset`, which is then for programs that do not know it
}

// The result, as it was last computed, is the text between start and end.
export interface FieldStart extends Embed {
  readonly type: 'fieldStart';
  readonly instruction: string;            // 'PAGE \* roman'. A field within is \x13 its instruction \x14 its result \x15
  readonly code?: RichText;                // the same as it stands in the text, if there is more to it: paragraphs, pictures, tables
  readonly locked?: boolean;
  readonly dirty?: boolean;
  readonly form?: FormField;
  readonly data?: string;                  // what an add-in keeps with it, base64
  readonly extra?: string;                 // the field in the words of its file, where these say more than the instruction: an element of OpenDocument
}
export interface FieldEnd extends Embed { readonly type: 'fieldEnd' }

export interface FormField {
  readonly type: 'text' | 'checkbox' | 'dropdown';
  readonly name?: string;
  readonly enabled?: boolean;
  readonly checked?: boolean;
  readonly default?: string | boolean | number;
  readonly entries?: readonly string[];
  readonly selected?: number;              // of the entries, counted from 0. The text does not have it
  readonly input?: 'number' | 'date' | 'currentTime' | 'currentDate' | 'calculated'; // of a text field, if not any text
  readonly maxLength?: number;
  readonly format?: string;
  readonly size?: number;                  // of a checkbox, if not that of the text
  readonly extra?: string;
}

export interface Note extends Embed {
  readonly type: 'footnote' | 'endnote';
  readonly content: RichText;
  readonly mark?: string;                  // a mark of its own instead of a number. Empty: the text after it is
}
export interface NoteMark extends Embed { readonly type: 'noteMark' } // the number, in the note itself

export interface BookmarkStart extends Embed { readonly type: 'bookmarkStart'; readonly id: string; readonly name: string; readonly columns?: readonly [number, number] }
export interface BookmarkEnd extends Embed { readonly type: 'bookmarkEnd'; readonly id: string }
export interface CommentStart extends Embed { readonly type: 'commentStart'; readonly id: string }
export interface CommentEnd extends Embed { readonly type: 'commentEnd'; readonly id: string } // where its balloon points. May be without a start

// Content controls, and the custom XML and smart tags that surround text in the same way. Around whole paragraphs or
// tables the markers are `block`; around rows and cells they are in the table (`Controls`).
export interface ControlStart extends Embed {
  readonly type: 'controlStart';
  readonly columns?: SectionProps['columns']; // of a Writer section inside a frame or table cell
  readonly id?: string;
  readonly kind: 'richText' | 'text' | 'checkbox' | 'dropdown' | 'comboBox' | 'date' | 'picture' | 'gallery' | 'group' | 'repeating' | 'repeatingItem' | 'citation' | 'bibliography' | 'equation' | 'customXml' | 'smartTag';
  readonly element?: { readonly name: string; readonly uri?: string }; // custom XML and smart tags
  readonly alias?: string;
  readonly tag?: string;
  readonly lock?: 'content' | 'control' | 'both';
  readonly placeholder?: boolean;          // what it shows is its placeholder text
  readonly checked?: boolean;
  readonly items?: readonly { readonly text: string; readonly value: string }[];
  readonly symbols?: { readonly checked: ControlSymbol; readonly unchecked: ControlSymbol }; // of a checkbox
  readonly multiline?: boolean;
  readonly appearance?: 'box' | 'tags' | 'none';
  readonly color?: Color;
  // What it shows is in a custom XML part, or is a property of the document. `shown` is what it showed when it was read:
  // if it shows something else now, that is written there too.
  readonly binding?: { readonly path: string; readonly store?: string; readonly prefixes?: string; readonly version?: 15; readonly shown?: string };
  readonly character?: CharacterProps;     // for what is typed into it
  readonly date?: { readonly value?: string; readonly format?: string; readonly language?: string; readonly calendar?: string; readonly stored?: string };
  readonly extra?: string;
}
export interface ControlEnd extends Embed { readonly type: 'controlEnd' }
export interface ControlSymbol { readonly text: string; readonly font?: string }

// Content controls around rows of a table or cells of a row: those that begin before this one, and how many end after it.
export interface Controls {
  readonly start?: readonly ControlStart[];
  readonly end?: number;
}

export interface MathEmbed extends Embed {
  readonly type: 'math';
  readonly omml: string;                   // an m:oMath element
  readonly display?: 'center' | 'left' | 'right' | 'centerGroup'; // on a line of its own
  readonly margin?: { readonly left: number; readonly right: number }; // kept free beside it: in OpenDocument it is in a frame
}

export interface Ruby extends Embed {
  readonly type: 'ruby';
  readonly base: RichText;
  readonly text: RichText;                 // written small above it
  readonly position?: 'below' | 'beside';  // or there, as OpenDocument has it: beside it one letter stands under the other
  readonly align?: string;
  readonly raise?: number;
  readonly size?: number;
  readonly baseSize?: number;              // of the text below it
  readonly language?: string;
}

export interface PositionedTab extends Embed {
  readonly type: 'positionedTab';
  readonly align: 'left' | 'center' | 'right';
  readonly relativeTo: 'margin' | 'indent';
  readonly leader?: string;
}

// A line break that also goes past what floats on that side.
export interface ClearingBreak extends Embed {
  readonly type: 'clearingBreak';
  readonly side: 'left' | 'right' | 'all';
}

export interface Separator extends Embed { readonly type: 'separator'; readonly continued?: boolean } // the line above notes

// Who may edit this part of a protected document.
export interface PermissionStart extends Embed {
  readonly type: 'permissionStart';
  readonly id: string;
  readonly editor?: string;
  readonly group?: string;                 // 'everyone', 'owners'…
  readonly columns?: readonly [number, number];
}
export interface PermissionEnd extends Embed { readonly type: 'permissionEnd'; readonly id: string }

export interface MoveMarker extends Embed {
  readonly type: 'moveFromStart' | 'moveFromEnd' | 'moveToStart' | 'moveToEnd';
  readonly id: string;
  readonly name?: string;
  readonly revision?: Revision;
}

// XML of the file that has no place in this model, kept for writing back.
export interface RawEmbed extends Embed {
  readonly type: 'raw';
  readonly xml: string;
}

// ---- tables ----

// A width: points, a fraction of what is available, or as the content needs.
export type TableWidth = number | { readonly percent: number } | 'auto';

export interface TableBorders {
  readonly top?: BorderLine;
  readonly bottom?: BorderLine;
  readonly start?: BorderLine;
  readonly end?: BorderLine;
  readonly insideHorizontal?: BorderLine;
  readonly insideVertical?: BorderLine;
  readonly diagonalDown?: BorderLine;
  readonly diagonalUp?: BorderLine;
}
export interface CellMargins {
  readonly top?: number;
  readonly bottom?: number;
  readonly start?: number;
  readonly end?: number;
}

export interface TableProps {
  readonly style?: string;
  readonly width?: TableWidth;
  readonly align?: 'start' | 'center' | 'end';
  readonly indent?: number;
  readonly spaceBefore?: number;           // above and below it, as paragraphs have it. Only OpenDocument knows that
  readonly spaceAfter?: number;
  readonly layout?: 'fixed' | 'auto';
  readonly borders?: TableBorders;
  readonly shading?: Shading;
  readonly cellMargins?: CellMargins;
  readonly cellSpacing?: number;
  readonly look?: { readonly firstRow?: boolean; readonly lastRow?: boolean; readonly firstColumn?: boolean; readonly lastColumn?: boolean; readonly bandedRows?: boolean; readonly bandedColumns?: boolean };
  readonly rowBandSize?: number;
  readonly columnBandSize?: number;
  readonly rtl?: boolean;
  readonly floating?: {
    readonly x?: AnchorPosition;
    readonly y?: AnchorPosition;
    readonly margin?: CellMargins;
    readonly overlap?: boolean;
  };
  readonly title?: string;
  readonly description?: string;
  readonly formatChange?: Revision & { readonly before: TableProps };
  readonly extra?: string;
}

export interface RowProps {
  readonly height?: { readonly points: number; readonly rule: 'atLeast' | 'exactly' };
  readonly header?: boolean;               // repeated on every page
  readonly cantSplit?: boolean;
  readonly hidden?: boolean;
  readonly align?: 'start' | 'center' | 'end';
  readonly cellSpacing?: number;
  readonly columnsBefore?: number;         // of the grid, left empty
  readonly columnsAfter?: number;
  readonly widthBefore?: TableWidth;
  readonly widthAfter?: TableWidth;
  readonly exceptions?: Partial<TableProps>; // table properties this row overrides
  readonly conditional?: string;           // which parts of the table style apply (cnfStyle)
  readonly controls?: Controls;
  readonly inserted?: Revision;
  readonly deleted?: Revision;
  readonly formatChange?: Revision & { readonly before: RowProps };
  readonly extra?: string;
}

export interface CellProps {
  readonly width?: TableWidth;
  readonly span?: number;                  // columns of the grid
  readonly merge?: 'start' | 'continue';   // with the cells below
  readonly borders?: TableBorders;
  readonly shading?: Shading;
  readonly margins?: CellMargins;
  readonly verticalAlign?: 'top' | 'center' | 'bottom' | 'justify';
  readonly direction?: TextDirection;
  readonly noWrap?: boolean;
  readonly fitText?: boolean;
  readonly hideMark?: boolean;
  readonly conditional?: string;
  readonly controls?: Controls;
  readonly inserted?: Revision;
  readonly deleted?: Revision;
  readonly formatChange?: Revision & { readonly before: CellProps };
  readonly extra?: string;
}
export type { TextDirection } from '../core/text/properties.ts';

// ---- sections ----

// OpenDocument says where the text begins by what is above it: a header of at least that height, together with the gap
// between it and the text, which stays however high the header becomes.
export interface HeaderRoom {
  readonly least: number;
  readonly gap: number;
  readonly exact?: boolean;                // it never becomes higher
  readonly borders?: Partial<Record<'top' | 'bottom' | 'left' | 'right', BorderLine>>; // around it, within that height, with `space` inside them
  readonly fill?: Fill;
}
export interface PageBackground {
  readonly fill: Fill;
  readonly withinMargins?: boolean;        // from the header to the footer, and not to the edges of the paper
}
export type PageMargins = Pick<SectionProps, 'marginTop' | 'marginBottom' | 'marginLeft' | 'marginRight' | 'headerDistance' | 'footerDistance' | 'headerRoom' | 'footerRoom'>;
export interface SectionProps {
  readonly start?: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage' | 'nextColumn';
  readonly width: number;
  readonly height: number;
  readonly landscape?: boolean;
  readonly marginTop: number;              // negative: exact, however tall the header is
  readonly marginBottom: number;
  readonly marginLeft: number;
  readonly marginRight: number;
  readonly headerDistance: number;
  readonly footerDistance: number;
  readonly headerRoom?: HeaderRoom;        // decides instead of `marginTop`, which is what it comes to, about
  readonly footerRoom?: HeaderRoom;
  readonly gutter?: number;
  readonly gutterSide?: 'left' | 'right' | 'top';
  readonly columns?: {
    readonly count: number;
    readonly gap: number;
    readonly separator?: boolean;
    // Incomplete unequal columns in Word files use a fallback width for editing.
    // Word stops laying out that section at the first missing width after column one.
    readonly widths?: readonly { readonly width: number; readonly gap: number; readonly missing?: boolean }[];
  };
  readonly headers?: PageVariants;         // absent ones are those of the section before
  readonly footers?: PageVariants;
  readonly firstPageDiffers?: boolean;     // the 'first' header and footer are used
  readonly background?: PageBackground;    // of its pages, where it is not that of the document. Only OpenDocument has more than one
  readonly laterPages?: Partial<PageMargins> & Pick<SectionProps, 'background' | 'extra'>; // of all but the first, where they have other margins. Only OpenDocument knows that
  readonly pageNumbers?: { readonly start?: number; readonly format?: string; readonly chapterStyle?: number; readonly chapterSeparator?: string };
  readonly lineNumbers?: { readonly every: number; readonly start?: number; readonly distance?: number; readonly restart?: 'page' | 'section' | 'continuous' };
  readonly verticalAlign?: 'top' | 'center' | 'justify' | 'bottom';
  readonly borders?: {
    readonly top?: BorderLine; readonly bottom?: BorderLine; readonly left?: BorderLine; readonly right?: BorderLine;
    readonly offsetFrom?: 'page' | 'text'; readonly display?: 'all' | 'first' | 'notFirst'; readonly behind?: boolean;
  };
  readonly footnotes?: NoteProps;
  readonly noteColumns?: number;           // of the footnotes; absent: as many as the text
  readonly endnotes?: NoteProps;
  // `lines` and `ruby` are OpenDocument's: how many lines a page has at most, which stand in the middle of its height then, and the
  // part of the pitch above a line that is left to ruby (below it if less than zero).
  readonly grid?: {
    readonly type?: 'lines' | 'linesAndCharacters' | 'snapToCharacters'; readonly linePitch?: number; readonly characterSpace?: number; readonly lines?: number; readonly ruby?: number;
  };
  readonly direction?: TextDirection;
  readonly rtl?: boolean;
  readonly formProtected?: boolean;
  readonly paper?: number;                 // the printer's code for the paper size
  readonly formatChange?: Revision & { readonly before: SectionProps };
  readonly extra?: string;
}
export interface PageVariants {
  readonly default?: string;               // ids in `headers`
  readonly first?: string;
  readonly even?: string;
}
export interface NoteProps {
  readonly position?: 'pageBottom' | 'beneathText' | 'sectionEnd' | 'documentEnd';
  readonly format?: string;
  readonly start?: number;
  readonly restart?: 'continuous' | 'section' | 'page';
}

// A paragraph that stands where it is told to: drop caps, and what text boxes were before there were any. Paragraphs
// with equal frames that follow each other share one. One that says nothing of its place, its size and what goes around it
// is none: a paragraph with it stands in the text, whatever its style says. `frameOf` goes by that.
export interface FrameProps {
  readonly dropCap?: 'drop' | 'margin';
  readonly lines?: number;                 // the height of a drop cap
  readonly width?: number;
  readonly height?: { readonly points: number; readonly rule: 'atLeast' | 'exactly' };
  readonly x?: AnchorPosition;
  readonly y?: AnchorPosition;
  readonly marginX?: number;               // kept free on both sides
  readonly marginY?: number;
  readonly wrap?: 'auto' | 'around' | 'none' | 'notBeside' | 'through' | 'tight';
  readonly locked?: boolean;
}
export function frameOf(props: ParagraphProps): FrameProps | undefined {
  const frame = props.frame as FrameProps | undefined;
  return frame && (frame.dropCap || frame.width || frame.height || frame.x || frame.y || (frame.wrap ?? 'auto') !== 'auto') ? frame : undefined;
}
export const sectionOf = (props: ParagraphProps): SectionProps | undefined => props.section as SectionProps | undefined;

// Levels 0–8 are headings and 9 is body text. An invalid value leaves the inherited level intact.
export const validOutlineLevel = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isInteger(value) && value >= 0 && value <= 9 ? value : undefined;

// ---- styles and lists ----

export interface Style {
  readonly type: 'paragraph' | 'character' | 'table' | 'list';
  readonly name: string;
  readonly basedOn?: string;
  readonly next?: string;
  readonly linked?: string;                // the character style of a paragraph style, and the other way around
  readonly default?: boolean;
  readonly custom?: boolean;
  readonly quick?: boolean;                // shown in the gallery
  readonly hidden?: boolean;
  readonly unhideWhenUsed?: boolean;
  readonly priority?: number;
  readonly locked?: boolean;
  readonly aliases?: string;
  readonly character?: CharacterProps;
  readonly paragraph?: ParagraphProps;
  readonly table?: TableProps;
  readonly row?: RowProps;
  readonly cell?: CellProps;
  readonly conditions?: Readonly<Partial<Record<TableCondition, StyleCondition>>>; // table styles
  readonly extra?: string;
}
export type TableCondition = 'firstRow' | 'lastRow' | 'firstColumn' | 'lastColumn' | 'oddColumns' | 'evenColumns' | 'oddRows' | 'evenRows' | 'northEast' | 'northWest' | 'southEast' | 'southWest' | 'whole';
export type StyleCondition = Pick<Style, 'character' | 'paragraph' | 'table' | 'row' | 'cell'>;

export interface ListDefinition {          // w:abstractNum
  readonly type?: 'single' | 'multi' | 'hybrid';
  readonly levels: readonly ListLevel[];
  readonly name?: string;
  readonly styleLink?: string;             // this is the definition of that list style
  readonly numberingStyle?: string;        // the definition is that list style's
  readonly code?: string;                  // nsid: definitions with the same one are the same list to Word
  readonly restartAfterBreak?: boolean;    // numbering starts again in every section
  readonly extra?: string;
}
export interface ListLevel {
  readonly start?: number;
  readonly format: string;                 // 'decimal', 'bullet', 'lowerRoman'…
  readonly customFormat?: string;          // with format 'custom': '001, 002, 003, ...'
  readonly text: string;                   // '%1.%2'
  readonly align?: 'start' | 'center' | 'end';
  readonly follow?: 'tab' | 'space' | 'nothing';
  readonly distance?: number;              // the text starts at its indent, or this far behind a number that is too long for that, whatever `follow` says: OpenOffice before version 3
  readonly room?: { readonly width: number; readonly distance: number }; // instead of `follow`, as before Word 97: the number has this width, or that of the hanging indent, and at least the distance behind it
  readonly restart?: number;               // after this level (counted from 1); 0: never
  readonly legal?: boolean;                // all numbers in decimal
  readonly style?: string;                 // the paragraph style that goes with it
  readonly picture?: string;               // a picture bullet: id of the media
  readonly pictureSize?: { readonly width: number; readonly height: number };
  readonly tentative?: boolean;            // not used yet: Word may replace it
  readonly paragraph?: ParagraphProps;
  readonly character?: CharacterProps;
  readonly extra?: string;
}
export interface List {                    // w:num
  readonly definition: string;
  readonly overrides?: Readonly<Record<number, { readonly start?: number; readonly level?: ListLevel }>>;
}

// ---- the rest ----

export interface Comment {
  readonly author: string;
  readonly initials?: string;
  readonly date?: string;                  // local time, though it ends in Z
  readonly utc?: string;
  readonly durableId?: string;             // the same in all copies of the document
  readonly content: RichText;
  readonly parent?: string;                // the comment this answers
  readonly resolved?: boolean;
  readonly extra?: string;
}

// What text documents of OpenOffice and of older versions of LibreOffice do in their own way with the room between lines and
// paragraphs, and with tabs. Whether they add the space of two paragraphs or take the larger is in `compatibility`, as is `noLeading`.
export interface OlderSpacing {
  readonly noneAtStart?: boolean;          // no space above the first paragraph of a page, a column or a cell
  readonly belowCellText?: 'space' | 'nothing'; // what counts below the last line of a cell: the space below the paragraph, or nothing. Absent: also what multiples of the line height add
  readonly linesAbove?: boolean;           // what multiples of the line height add is above a paragraph too, and a space like the others: the larger counts, unless spaces are added
  readonly noneBelowHeaders?: boolean;     // the space below the last paragraph of a header or footer does not count
  readonly emptySides?: boolean;           // the room for text in the borders of a paragraph holds at sides that have no line, too
  readonly fullFirstLines?: boolean;       // multiples of less than one do not make the first line of a paragraph lower
  readonly lineAtCellEnd?: boolean;        // the empty paragraph that a cell ends with has a line after a table, too
  readonly tabsPastMargin?: boolean;       // tab stops beyond the end of the line count
  readonly tabsBreakLines?: boolean;       // a tab to such a stop goes to the next line, not only what follows it
}

export interface Settings {
  readonly evenAndOddHeaders?: boolean;
  readonly mirrorMargins?: boolean;
  readonly gutterAtTop?: boolean;
  readonly defaultTabSize: number;
  readonly trackChanges?: boolean;
  readonly hidesChanges?: boolean;         // tracked changes are shown as if they were accepted
  readonly zoom?: number;
  // From `before` on they are LibreOffice's: the letters that at least stay before a hyphen, go behind it, and have words that are divided;
  // and whether the last word of a paragraph may be.
  readonly hyphenation?: { readonly auto?: boolean; readonly zone?: number; readonly consecutive?: number; readonly caps?: boolean; readonly before?: number; readonly after?: number; readonly word?: number; readonly lastWord?: boolean };
  readonly footnotes?: NoteProps;
  readonly endnotes?: NoteProps;
  readonly protection?: { readonly type: 'readOnly' | 'comments' | 'trackedChanges' | 'forms'; readonly enforced?: boolean; readonly extra?: string };
  readonly colorMap?: ColorMap;
  readonly themeLanguages?: { readonly latin?: string; readonly eastAsian?: string; readonly complex?: string }; // which of the theme's fonts by script are used
  readonly decimalSymbol?: string;
  readonly listSeparator?: string;
  // Characters, instead of the language's own. `strict`: small kana may not start a line either.
  readonly lineBreakRules?: { readonly language?: string; readonly notAtStart?: string; readonly notAtEnd?: string; readonly strict?: boolean };
  readonly bookFold?: boolean;
  readonly showBackground?: boolean;       // of the pages: without it Word has it in its web view only
  readonly updateFields?: boolean;         // compute all fields when the document is opened
  readonly characterSpacing?: 'none' | 'punctuation' | 'punctuationAndKana';
  readonly math?: string;
  readonly variables?: Readonly<Record<string, string>>;
  readonly latentStyles?: string;          // XML: what Word shows of its built-in styles that are not in the document
  readonly shrinkSpaces?: boolean;         // of justified lines, where one more word would nearly fit. Absent: as Word does by `compatibilityMode`
  readonly tabsFromIndent?: boolean;       // the regular tab stops count from the indent, as in LibreOffice. Absent: from the edge of the text, as in Word
  readonly textRules?: 'writer';           // where lines end, and no room beside Hangul: as in LibreOffice Writer. Absent: as in Word
  readonly olderSpacing?: OlderSpacing;
  // Lines in fonts of East Asia are as high as the fonts say, or only in the grid, as in LibreOffice. Absent: higher, as in Word.
  readonly plainEastAsianLines?: true | 'inGrid';
  // Spaces are as wide as the letters of their font are on average, instead of as half a letter of East Asia by `balanceSingleByteDoubleByteWidth`: only
  // RTF can ask for it, by naming no fonts for its styles. In other formats that flag does nothing in Word without such a font, but widens them in LibreOffice.
  readonly averageBlanks?: true;
  readonly compressesAnyFont?: true;       // `characterSpacing` holds whatever font the document has for East Asian text: RTF that names none
  readonly compatibility: Readonly<Record<string, string | boolean>>; // compatibilityMode and the flags of w:compat
  readonly extra?: string;
}

export type { FontInfo } from '../core/document/document.ts';
