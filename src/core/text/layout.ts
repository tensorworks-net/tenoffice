// The contract of paragraph layout, which Word pages, shapes on slides and cells share: styles are resolved by the
// application, then `layoutParagraph` breaks the text into lines. All lengths are points.
import type { Paint, Rect, Scene } from '../paint/scene.ts';
import type { Fonts } from '../fonts/fonts.ts';
import type { Alignment, BorderLine, FontNames, LineSpacing, TabStop, UnderlineStyle } from './properties.ts';
import type { Embed } from './text.ts';

// Formatting with nothing left to inherit or look up. Fonts are names, colors are paint.
export interface TextStyle {
  readonly font: Required<Omit<FontNames, 'other' | 'symbol'>> & Pick<FontNames, 'other' | 'symbol'>;
  readonly size: number;
  readonly sizeComplex?: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly boldComplex?: boolean;
  readonly italicComplex?: boolean;
  readonly fill: Paint;
  readonly stroke?: { readonly paint: Paint; readonly width: number };
  readonly underline?: { readonly style: UnderlineStyle; readonly paint?: Paint };
  readonly strike?: 'single' | 'double';
  readonly background?: Paint;             // highlight or shading
  readonly border?: BorderLine & { readonly paint: Paint };
  readonly caps?: 'small' | 'all';
  readonly shift?: { readonly raise: number; readonly scale: number }; // super- and subscript: points up, and size as a fraction
  readonly spacing?: number;
  readonly scale?: number;
  readonly kerning?: boolean;              // default true
  readonly rtl?: boolean;
  readonly complex?: boolean;
  readonly language?: string;
  readonly emphasis?: string;
  readonly effects?: unknown;
}

export type LayoutInline =
  | { readonly text: string; readonly style: TextStyle }
  // An object that takes up room in the line. It stands on the baseline, `descent` below it.
  | { readonly embed: Embed; readonly style: TextStyle; readonly width: number; readonly ascent: number; readonly descent: number; readonly scene?: Scene }
  // One that takes none, but keeps its place in the count of characters: a bookmark, a floating picture's anchor.
  | { readonly embed: Embed; readonly style: TextStyle };

export interface LayoutParagraph {
  readonly inlines: readonly LayoutInline[];
  readonly mark: TextStyle;                // of the paragraph mark: the height of an empty paragraph
  readonly align?: Alignment;
  readonly rtl?: boolean;
  readonly indentStart?: number;
  readonly indentEnd?: number;
  readonly indentFirst?: number;
  readonly lineSpacing?: LineSpacing;
  readonly tabs?: readonly TabStop[];      // from the edge of the text area, not from the indent
  readonly defaultTabSize?: number;
  readonly label?: LayoutLabel;            // the bullet or number
  readonly wordWrap?: boolean;             // false: words may break anywhere
  readonly wrap?: boolean;                 // false: one line, however long
  readonly eastAsianLineBreak?: boolean;
  readonly hangingPunctuation?: boolean;
  readonly autoSpaceLatin?: boolean;
  readonly autoSpaceNumbers?: boolean;
  readonly verticalAlign?: 'auto' | 'top' | 'center' | 'baseline' | 'bottom';
  readonly hyphenate?: (word: string) => readonly number[]; // where a word may be broken
  readonly compatibility?: LineCompatibility;
}

export interface LayoutLabel {
  readonly text?: string;
  readonly image?: string;
  readonly style: TextStyle;
  readonly align?: 'start' | 'center' | 'end'; // about the place it starts from
  readonly follow?: 'tab' | 'space' | 'nothing';
  readonly tab?: number;                   // where the text after the tab starts, if not at the indent
  readonly width?: number;                 // a picture's
  readonly height?: number;
}

// Ways in which the applications differ.
export interface LineCompatibility {
  readonly lineHeight?: 'word' | 'slides' | 'cells';
  readonly trailingSpaces?: 'hang' | 'count';
}

// Where a line may go. Asked for the top of the next line and how high it will be, it gives the free stretches there:
// one, or more where something floats in the middle. An empty answer moves on to `next`.
export type LineRegion = (top: number, height: number) => { readonly spans: readonly Span[]; readonly next?: number };
export interface Span {
  readonly x: number;
  readonly width: number;
}

export interface LayoutOptions {
  readonly fonts: Fonts;
  readonly width: number | LineRegion;
  readonly top?: number;                   // where the first line goes, for the region
}

export interface ParagraphLayout {
  readonly lines: readonly Line[];
  readonly height: number;
  readonly width: number;                  // of the widest line, for shapes that fit their text
}

export interface Line {
  readonly start: number;                  // offsets in the paragraph
  readonly end: number;
  readonly top: number;                    // from the paragraph's top
  readonly height: number;
  readonly baseline: number;               // from the line's top
  readonly fragments: readonly Fragment[]; // in visual order, left to right
  readonly hyphen?: boolean;
  readonly ends?: 'paragraph' | 'line' | 'page' | 'column'; // the break it ends with, if not simply full
}

// A piece of a line of one style and direction.
export interface Fragment extends Rect {   // y is from the line's top
  readonly kind: 'text' | 'tab' | 'object' | 'label' | 'break';
  readonly start: number;
  readonly end: number;
  readonly text?: string;                  // as shown: capitals applied
  readonly style: TextStyle;
  readonly family?: string;
  readonly size?: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly baseline?: number;              // from the line's top, with super- and subscript applied
  readonly rtl?: boolean;
  readonly spacing?: number;               // extra per character, justification included
  readonly wordSpacing?: number;           // extra per space, from justification
  readonly leader?: TabStop['leader'];
  readonly embed?: Embed;
  readonly scene?: Scene;
}
