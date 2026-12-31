// The contract of paragraph layout, which Word pages, shapes on slides and cells share: styles are resolved by the
// application, then `layoutParagraph` breaks the text into lines, `paintLines` draws them, and the functions of
// layout/caret.ts go between offsets and places. All lengths are points.
import type { FontMetrics, Fonts } from '../fonts/fonts.ts';
import type { Effect, Font, Paint, Rect, Scene, Stroke } from '../paint/scene.ts';
import type { Alignment, BorderLine, FontNames, LineSpacing, TabStop, UnderlineStyle } from './properties.ts';
import type { Embed } from './text.ts';

export { layoutParagraph, openingOf } from './layout/paragraph.ts';
export { contentWidth, type ContentWidth } from './layout/width.ts';
export { paintLines } from './layout/paint.ts';
export { caretAt, endOf, lineAt, moveVisually, offsetAt, selectionRects, type Caret, type TextPoint } from './layout/caret.ts';
export { nextLetter, nextWord, previousLetter, previousWord, wordAt } from './layout/words.ts';
export { blockCaretAt, blockOffsetAt, blockSelectionRects, layoutBlock, paintBlock, type BlockLayout, type BlockOptions,
  type BlockParagraph, type BlockPart } from './layout/block.ts';

// Where a line is that letters stand in.
export interface LineOfLetters { readonly baseline: number; readonly bottom: number }

// Formatting with nothing left to inherit or look up. Fonts are names, colors are paint.
export interface TextStyle {
  readonly font: FontNames & { readonly latin: string }; // those absent are as `latin`
  readonly size: number;
  readonly sizeComplex?: number;           // absent: the same as for other text; so with bold and italic
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly boldComplex?: boolean;
  readonly italicComplex?: boolean;
  readonly fill: Paint;
  // instead of `fill` for the letters, where it begins anew with each line, as gradients do
  readonly fillAt?: (place: Rect) => Paint;
  readonly stroke?: Stroke;
  readonly underline?: { readonly style: UnderlineStyle; readonly paint?: Paint; readonly width?: number }; // where it is not the font's
  readonly strike?: 'single' | 'double';
  readonly overline?: boolean;
  readonly lines?: 'drawing';               // under, through and behind letters: as Office has them in drawings, and not as in Word
  readonly background?: Paint;             // highlight or shading
  readonly border?: BorderLine & { readonly paint: Paint };
  readonly caps?: 'small' | 'all';
  readonly smallCapitals?: number;         // how large the small ones are, as a fraction: all blanks too then, as in Word, but not those that do not break. Absent: 0.8
  // Super- and subscript: points up, and size as a fraction. With `withinLine` no further up than to where the letters would
  // reach at their full size, so that the line does not become higher. With `inFull` the line has room for them as if they
  // had their full size and were raised by only so much, as in Word.
  readonly shift?: { readonly raise: number; readonly scale: number; readonly withinLine?: boolean; readonly inFull?: number };
  readonly spacing?: number;
  readonly scale?: number;
  readonly kerning?: boolean;              // default true
  readonly features?: readonly string[];   // OpenType: 'onum', 'dlig'… There are ligatures only with 'liga', as in Office
  readonly advanceStep?: number;           // PowerPoint rounds letter advances to eighths of a point
  readonly rtl?: boolean;
  readonly complex?: boolean;
  readonly language?: string;
  readonly languageEastAsian?: string;     // of the letters of East Asia, where that is another
  readonly undivided?: boolean;            // no hyphens in its words, though the paragraph has them
  readonly offGrid?: boolean;              // not in the units of the paragraph's grid
  readonly emphasis?: string;
  // All letters take one place in the line: in two lines of small ones, between `brackets` if there are ('()'), or, where
  // lines run down, beside each other as one that stands upright, `squeezed` to the width of a letter.
  readonly together?: { readonly lines: true; readonly brackets?: string } | { readonly upright: true; readonly squeezed?: boolean };
  // Text that fills this width, and is on one line: letters stand apart for it or are narrower. Runs of one id fill it together.
  readonly fit?: { readonly width: number; readonly id?: string };
  readonly effects?: readonly Effect[] | ((place: Rect, line?: LineOfLetters) => readonly Effect[]); // a function where they depend on where the text is
  readonly link?: { readonly url?: string; readonly anchor?: string };
}

export type LayoutInline =
  | { readonly text: string; readonly style: TextStyle; readonly hidden?: boolean } // hidden: not shown, but counted
  // An object that takes up room in the line. It stands on the baseline, `descent` below it. Its scene starts at its top left.
  // With `pieces` these are laid out in its place, and a line may end between them; `rtl` says which way they go.
  | { readonly embed: Embed; readonly style: TextStyle; readonly width: number; readonly ascent: number; readonly descent: number;
    readonly scene?: Scene; readonly pieces?: readonly ObjectPiece[]; readonly rtl?: boolean }
  // Text that is not in the document and counts as the one object it comes from: a field's result, which is text for what is beside it, or a note's
  // number, which is none.
  | { readonly embed: Embed; readonly style: TextStyle; readonly shows: string; readonly isText?: true }
  // A tab that goes to a place of its own, whatever the tab stops: Word's w:ptab. `at` is from the edge of the text area.
  | { readonly embed: Embed; readonly style: TextStyle; readonly tab: TabStop }
  // One that takes no room, but keeps its place in the count of characters: a bookmark, a floating picture's anchor.
  | { readonly embed: Embed; readonly style: TextStyle };

// A part of an object that may be in several lines, such as a long formula. The parts share its place in the count of
// characters: the second of three is from a third of it to two thirds, and so may a line begin or end there.
export interface ObjectPiece {
  readonly width: number;
  readonly ascent: number;
  readonly descent: number;
  readonly scene?: Scene;
  readonly gap?: number;                   // before it, unless a line begins with it
  readonly breaks?: boolean;               // the line ends after it
}

export interface LayoutParagraph {
  readonly inlines: readonly LayoutInline[];
  readonly mark: TextStyle;                // of the paragraph mark: the height of an empty paragraph
  readonly align?: Alignment;
  readonly rtl?: boolean;
  readonly indentStart?: number;
  readonly indentEnd?: number;
  readonly indentFirst?: number;
  readonly lineSpacing?: LineSpacing;
  // Of several paragraphs shown as one: where the text of each but the first begins, and its line spacing. A line has that of the
  // paragraph it ends in.
  readonly parts?: readonly { readonly start: number; readonly lineSpacing: LineSpacing | undefined }[];
  readonly tabs?: readonly TabStop[];      // from the edge of the text area, not from the indent
  readonly defaultTabSize?: number;        // default 36
  readonly label?: LayoutLabel;            // the bullet or number
  readonly wordWrap?: boolean;             // false: words may break anywhere
  readonly wrap?: boolean;                 // false: one line, however long
  readonly eastAsianLineBreak?: boolean;   // default true
  // Characters that may not start or end a line in text of East Asia, instead of those that usually may not. `strict`:
  // small kana may not start one either. `byLanguage`: which these are goes by the language of the text, as in Word, where text
  // in no language of East Asia has no such rules. PowerPoint has its own lists for the same languages.
  readonly lineBreakRules?: { readonly notAtStart?: string; readonly notAtEnd?: string; readonly strict?: boolean; readonly byLanguage?: boolean | 'powerPoint'; readonly language?: string } | undefined;
  readonly hangingPunctuation?: boolean;
  readonly compressPunctuation?: boolean;  // full-width punctuation gives up its empty half if a letter more fits into the line for it
  readonly autoSpaceLatin?: boolean;
  readonly autoSpaceNumbers?: boolean;
  readonly verticalAlign?: 'auto' | 'top' | 'center' | 'baseline' | 'bottom';
  // Word's document grid. Lines are as many pitches high as they need. With `characters` lines are divided into units of that
  // width: a letter of East Asia stands in the middle of one, other text in the middle of as many as it needs, and indents
  // and tabs lead to the next one. With `fills` the units are as much wider as it takes for whole ones to fill the lines.
  // `above`: the part of a pitch that is left to ruby in OpenDocument, below the text if less than zero.
  // In Writer an unsnapped grid puts text at the start of each cell. With Word compatibility metrics,
  // only East Asian letters use cells and the other scripts retain their natural advances.
  readonly grid?: { readonly pitch: number; readonly above?: number; readonly characters?: number; readonly fills?: boolean;
    readonly snap?: boolean; readonly onlyEastAsian?: boolean };
  readonly hyphenate?: (word: string, language?: string) => readonly number[]; // where a word may be broken
  // Words are left whole if less than `zone` stays empty at the end of the line then (Word has 18 points unless told
  // otherwise), and after so many lines in a row that end with a broken word. At least so many letters stay before a hyphen
  // and go behind it, if the dictionary does not want more, and only words of at least so many are divided. `lastWord`: false
  // leaves that of the paragraph whole.
  // `room`: what has to fit behind the letters, the hyphen (default) or, as in shapes of LibreOffice, the letter that follows.
  readonly hyphenation?: { readonly zone?: number; readonly consecutive?: number; readonly before?: number; readonly after?: number; readonly word?: number; readonly lastWord?: boolean; readonly room?: 'hyphen' | 'letter' };
  readonly compatibility?: LineCompatibility;
}

// The label stands in a room of its own, and the text begins where that ends: as wide as this, as the hanging indent, or as
// the label with the distance behind it, whichever is most.
export interface LabelRoom {
  readonly width: number;
  readonly distance: number;
}
export interface LayoutLabel {
  readonly text?: string;
  readonly image?: string;
  readonly style: TextStyle;
  readonly align?: 'start' | 'center' | 'end'; // about the place it starts from
  readonly follow?: 'tab' | 'space' | 'nothing';
  readonly tab?: number;                   // where the text after the tab starts, if not at the indent
  readonly distance?: number;              // instead of `follow`: the text starts at its indent, or this far behind a label that is too long for that
  readonly room?: LabelRoom;               // likewise
  readonly width?: number;                 // a picture's
  readonly height?: number;
}

// Distances from the centre of a vertical column and the top of a letter,
// in parts of the font size.
export interface VerticalType {
  readonly baseline: number;              // turned letters, relative to the middle
  readonly ascent: number;                // upright letters, from the top of their place
  readonly advance: number;
  readonly forms: boolean;
}

// Ways in which the applications differ.
export interface LineCompatibility {
  // How high a line is, and where multiples of it go. 'word' (default): with the font's line gap, multiples add below, and
  // fonts of East Asia have more room. 'writer': the same without that room.
  // 'slides': the same for every font, and multiples move the baseline down. 'cells': as the font says, without its line
  // gap, which is how LibreOffice does it on slides too. 'solid': as 'writer', without the line gap.
  // 'charts': as 'slides', a trace higher. Visio adds the largest typographic ascent and descent.
  readonly lineHeight?: 'word' | 'writer' | 'solid' | 'slides' | 'charts' | 'cells' | 'visio';
  readonly typographicAscent?: (font: Font) => number; // share of the size above the baseline
  readonly verticalType?: (font: Font) => VerticalType;
  readonly letterLines?: (fragments: readonly Fragment[], x: number, y: number) => Scene; // Visio measures its lines across runs
  readonly bidiLevels?: (text: string, rtl: boolean) => Uint8Array;
  readonly fullFirstLine?: boolean;        // multiples of less than one do not make the first line of a paragraph lower
  readonly trailingSpaces?: 'hang' | 'count'; // at the end of a paragraph: outside of its line (default), or part of its width
  readonly breaks?: 'word' | 'spaces' | 'unicode'; // after which characters a line may end: see layout/breaks.ts. ODF documents: 'unicode'
  // The room between scripts is a quarter of the size of what stands before it (Word), and not a fifth of that of the East
  // Asian letters (Writer).
  readonly gapOfLettersBefore?: boolean;
  readonly stretchesEastAsian?: boolean;   // justified lines have room between East Asian letters too, not only in spaces: unless false
  readonly gapBesideHangul?: boolean;      // `autoSpaceLatin` and `autoSpaceNumbers` are also for Korean: Word unless told otherwise
  // Justified lines may squeeze their spaces to take in one more word: as Word does from 2013 on, or as in documents that came from WordPerfect.
  readonly shrinkSpaces?: boolean | 'wordPerfect';
  // Spaces give way for one more word, however the line is aligned, until they are half as wide as letters of their font are on average, or a quarter
  // of its size if they are balanced as `half`. If balanced as `average`, only those between letters that are all as wide do. Word up to 2010.
  readonly spacesGiveWay?: boolean;
  readonly expandBrokenLines?: boolean;    // justify also lines that end in a line break: Word unless told otherwise
  readonly tabsPastMargin?: boolean;       // tab stops beyond the end of the line count: Word up to 2010. `false`: text that would end or be centered at one ends with the line
  readonly tabsFillLine?: boolean;         // a tab to a stop beyond the end of the line takes the rest of it, and only what follows goes on in the next: Writer
  readonly tabsFromIndent?: boolean;       // the regular stops count from the indent: Writer
  // The indent of a hanging paragraph is a tab stop that comes before all regular ones. `late`: after a label only if no regular one comes first.
  readonly hangingStop?: 'late' | 'never';
  // Tabs as Word has them: a word that does not fit behind one takes it along to the next line.
  readonly wordTabs?: boolean;
  readonly wordBlanks?: boolean;           // in a paragraph that runs right to left, spaces after English words run with them if the words are not marked `rtl`
  // Spaces beside one another, an object or a letter of East Asia, where a line begins and after tabs are half as wide as such a letter, or as the letters of
  // their own font are on average: Word, in documents made for East Asia and in old RTF.
  readonly balanceSpaces?: 'half' | 'average';
}

// Where a line may go, if not everywhere from 0 to the width. Asked for the top of the next line and how high it will be,
// it gives the free stretches there, from left to right: one, or more where something floats in the middle. Where there
// are none, or no word fits into them, the line moves down to `next`.
export type LineRegion = (top: number, height: number) => { readonly spans: readonly Span[]; readonly next?: number };
export interface Span {
  readonly x: number;
  readonly width: number;
}

export interface LayoutOptions {
  readonly fonts: Fonts;
  readonly width: number;                  // of the text area, which indents and tab stops are measured in
  readonly region?: LineRegion;
  readonly top?: number;                   // where the first line goes, for the region
  // lay out only from this offset, the start of a line: the rest of a paragraph on the next page
  readonly from?: number;
  // the line will be turned to run down: letters of East Asia (or all) stand upright in it
  readonly vertical?: 'eastAsian' | 'stacked';
}

export interface ParagraphLayout {
  readonly paragraph: LayoutParagraph;     // what was laid out
  readonly lines: readonly Line[];         // never empty
  readonly height: number;
  readonly width: number;                  // of the widest line with its indents, for shapes that fit their text
}

export interface Line {
  readonly start: number;                  // offsets in the paragraph. A line's end is the start of the next
  readonly end: number;
  readonly top: number;                    // from the paragraph's top
  readonly height: number;
  readonly baseline: number;               // from the line's top
  readonly added?: number;                 // the part of its height that is below the text by a multiple of the line height, or a grid (height.ts)
  readonly x: number;                      // where its text starts and how far it goes, without the spaces at its end
  readonly width: number;
  readonly fragments: readonly Fragment[]; // in visual order, left to right
  readonly ends?: 'paragraph' | 'line' | 'page' | 'column'; // the break it ends with, if not simply full
}

// A piece of a line of one style, font and direction.
export interface Fragment extends Rect {   // x is from the edge of the text area, y from the line's top: what a selection covers
  readonly kind: 'text' | 'tab' | 'object' | 'label' | 'break' | 'mark'; // 'mark': of no width and nothing to see
  readonly start: number;                  // a label, and a hyphen that is not in the document, start where they end
  readonly end: number;
  readonly style: TextStyle;
  readonly baseline: number;               // from the line's top, with super- and subscript applied
  // as shown, capitals and symbols applied: one for each in the document, or any number for a single one
  readonly text?: string;
  readonly drawn?: string;                 // instead of `text`, where that joins with the letters beside it
  readonly font?: Font;                    // what it is set in, at the size it finally has
  readonly language?: string;              // where it is not that of the style
  readonly metrics?: FontMetrics;
  readonly rtl?: boolean;
  readonly spacing?: number;               // extra per character, justification included
  readonly wordSpacing?: number;           // extra per space, from justification
  readonly features?: readonly string[];
  readonly upright?: boolean;              // in a line that runs down: each letter is turned back
  readonly verticalType?: VerticalType;
  readonly letterWidths?: readonly number[]; // how wide each of those is by itself, for centering it
  readonly parts?: readonly FragmentPart[]; // what is drawn instead of `text`: letters that stand together, or a label in two fonts or directions
  readonly leader?: { readonly text: string; readonly width: number }; // the dots of a tab, which end where it ends
  readonly hangs?: boolean;                // spaces that a line was broken at: nothing goes below or through them
  readonly bar?: boolean;                  // a bar tab: a line from top to bottom at x
  readonly embed?: Embed;
  readonly image?: string;                 // a label's picture
  readonly scene?: Scene;
}

// From the fragment's left and its baseline, or in one that is `upright` from the middle of its place.
export interface FragmentPart {
  readonly text: string;
  readonly font: Font;
  readonly x: number;
  readonly raise: number;
  readonly width: number;
  readonly rtl?: boolean;
}
