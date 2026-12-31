// Text formatting, one vocabulary for Word documents, slides, shapes and cells. Every property is optional: one that
// is absent comes from the style, one that is present overrides it. Each is a value of its own when people edit
// together, so two that change independently of each other are two properties. Lengths are points.
import type { Color } from '../color.ts';
import type { Effects, Fill, Line } from '../drawing/model.ts';

// A font by name, or by its role in the theme. A text's characters choose between them by script.
export interface FontNames {
  readonly latin?: string;
  readonly eastAsian?: string;
  readonly complex?: string;   // Arabic, Hebrew, Thai, Indic…
  readonly symbol?: string;
  readonly other?: string;     // Word's hAnsi: é, – and “, Greek, Cyrillic. Absent: in Word what the style or the defaults have, elsewhere the same as `latin`
  readonly hint?: 'eastAsian' | 'complex'; // which takes the characters that could be of either, such as “ and …
  readonly role?: 'major' | 'minor';       // in a cell: the theme's font counts, whatever the name is
  readonly looks?: FontLooks;              // as the file has them, for writing it
}

// What DrawingML may say beside the name of a font, in its numbers: what to take where the font is missing. It is about
// the font of that name, and means nothing any more when another took its place.
export interface FontLook {
  readonly name: string;
  readonly panose?: string;
  readonly pitchFamily?: number;
  readonly charset?: number;
}
export type FontLooks = Readonly<Partial<Record<'latin' | 'eastAsian' | 'complex' | 'symbol', FontLook>>>;
export const THEME_FONTS = ['+mj-lt', '+mj-ea', '+mj-cs', '+mn-lt', '+mn-ea', '+mn-cs'] as const; // heading (major) and body (minor)

export type UnderlineStyle =
  | 'none' | 'single' | 'words' | 'double' | 'thick' | 'dotted' | 'dottedHeavy' | 'dash' | 'dashedHeavy' | 'dashLong' | 'dashLongHeavy'
  | 'dotDash' | 'dashDotHeavy' | 'dotDotDash' | 'dashDotDotHeavy' | 'wave' | 'wavyHeavy' | 'wavyDouble';

export interface BorderLine {
  readonly style: string;      // 'single', 'double', 'dotted', 'dashed', 'thick', 'wave'…; 'none' overrides a style's border
  readonly width: number;
  readonly color?: Color;
  readonly space?: number;     // between the line and the text
  readonly shadow?: boolean;
  readonly frame?: boolean;    // Word: drawn as if the text stood out from the page
}

// What the box around a paragraph casts, in OpenDocument: so far to the right and down, or left and up if negative. It takes room there.
export interface BoxShadow {
  readonly color: Color;
  readonly x: number;
  readonly y: number;
}

export interface Shading {
  readonly fill?: Color;
  readonly pattern?: string;   // 'solid', 'pct25', 'diagStripe'… drawn in `color` over `fill`
  readonly color?: Color;
}

export interface Hyperlink {
  readonly url?: string;
  readonly anchor?: string;    // a bookmark, a cell, a slide
  readonly tooltip?: string;
  readonly action?: string;    // slides: 'nextslide', 'firstslide'…
  readonly target?: string;    // the window or frame to open it in: '_blank'
  readonly color?: 'text';     // slides: in the color of the text, not in the theme's for links
}

export interface Revision {
  readonly id?: string;
  readonly author?: string;
  readonly date?: string;                // local time, as Word writes it, though it ends in Z
  readonly utc?: string;
}

export interface CharacterProps {
  readonly style?: string;               // the character style's id
  readonly font?: FontNames;
  readonly size?: number;
  readonly sizeComplex?: number;         // for complex scripts, when it differs
  readonly bold?: boolean;
  readonly boldComplex?: boolean;
  readonly italic?: boolean;
  readonly italicComplex?: boolean;
  readonly underline?: UnderlineStyle;
  readonly overline?: boolean;             // Visio character row
  readonly underlineColor?: Color;
  readonly underlineLine?: Line;         // slides: what the line under it is drawn with. Its color loses to `underlineColor`
  readonly strike?: 'none' | 'single' | 'double';
  readonly color?: Color;
  readonly fill?: Fill;                  // slides and shapes: text filled like a shape, when it is more than a color
  readonly outline?: Line | true;        // its contour, or true for Word's plain outline effect
  readonly effects?: Effects;
  readonly highlight?: Color;
  readonly shading?: Shading;
  readonly border?: BorderLine;
  readonly caps?: 'none' | 'small' | 'all';
  readonly script?: 'normal' | 'super' | 'sub'; // small and raised or lowered by the font's own measure
  readonly raise?: number;               // moved up by this many points, at its full size
  readonly baseline?: number;            // slides: raised by this fraction of the size (0.3), and made smaller
  readonly spacing?: number;             // added after every character
  readonly scale?: number;               // width of characters, 1 is normal
  readonly kerning?: number;             // kern pairs from this size up. 0: never
  readonly ligatures?: string;
  readonly numberForm?: string;
  readonly numberSpacing?: string;
  readonly stylisticSets?: readonly number[];
  readonly contextualAlternates?: boolean;
  readonly hidden?: boolean;
  readonly hiddenOnWeb?: boolean;
  readonly runIn?: boolean;              // Word, on a hidden paragraph mark: the next paragraph goes on in the same line (specVanish)
  readonly emboss?: boolean;
  readonly engrave?: boolean;
  readonly shadow?: boolean;
  readonly fitText?: { readonly width: number; readonly id?: string }; // Word: runs of the same id are spaced to fill this width together
  readonly eastAsianLayout?: EastAsianLayout;
  readonly snapToGrid?: boolean;
  readonly emphasis?: string;            // marks over East Asian text: 'dot', 'comma', 'circle', 'underDot'
  readonly rtl?: boolean;
  readonly complex?: boolean;            // treat as complex script whatever the characters are
  readonly language?: string;
  readonly languageEastAsian?: string;
  readonly languageComplex?: string;
  readonly noProof?: boolean;
  readonly link?: Hyperlink;
  readonly hoverLink?: Hyperlink;        // slides: followed as soon as the pointer is on it in a show
  readonly inserted?: Revision;          // tracked changes
  readonly deleted?: Revision;
  readonly movedFrom?: Revision;
  readonly movedTo?: Revision;
  readonly formatChange?: Revision & { readonly before: CharacterProps };
  readonly extra?: string;               // XML of properties not modeled here, kept for writing back
}

// East Asian text set two lines in one, or upright in vertical text.
export interface EastAsianLayout {
  readonly id?: string;
  readonly combine?: 'none' | 'round' | 'square' | 'angle' | 'curly'; // two lines in one, within these brackets
  readonly upright?: boolean;            // horizontal in vertical text
  readonly compress?: boolean;           // and squeezed into the line's width
}

export interface TabStop {
  readonly at: number;
  readonly align?: 'start' | 'center' | 'end' | 'decimal' | 'bar' | 'clear';
  readonly leader?: 'none' | 'dot' | 'hyphen' | 'underscore' | 'heavy' | 'middleDot';
}

export type Alignment = 'start' | 'center' | 'end' | 'left' | 'right' | 'justify' | 'distribute' | 'justifyLow' | 'justifyMedium' | 'justifyHigh' | 'thaiDistribute';

// Its parts are inherited one by one: a paragraph may change the color of the bullet that its level has.
export interface Bullet {
  readonly type?: 'none' | 'character' | 'number' | 'picture';
  readonly text?: string;                // the character
  readonly scheme?: string;              // 'arabicPeriod', 'romanLcParenBoth'…
  readonly start?: number;
  readonly picture?: string;             // id of the media
  readonly font?: string;                // '': the text's, whatever is inherited
  readonly fontLook?: FontLook;
  readonly color?: Color | 'text';       // 'text': the text's
  readonly size?: { readonly relative: number } | { readonly points: number };
}

export interface ParagraphProps {
  readonly style?: string;
  readonly align?: Alignment;
  readonly indentStart?: number;
  readonly indentEnd?: number;
  readonly indentFirst?: number;         // of the first line, relative to indentStart; negative hangs
  readonly indentStartChars?: number;    // the same in characters, which wins where Word finds it
  readonly indentEndChars?: number;
  readonly indentFirstChars?: number;
  readonly mirrorIndents?: boolean;
  readonly spaceBefore?: Spacing;
  readonly spaceAfter?: Spacing;
  readonly lineSpacing?: LineSpacing;
  readonly lineHeight?: 'fonts' | 'size'; // of text in shapes: how high a line is, as its fonts say (in LibreOffice), or 1.2 times its size whatever the font (in PowerPoint, and the default)
  readonly contextualSpacing?: boolean;  // no space between paragraphs of the same style
  readonly tabs?: readonly TabStop[];
  readonly keepWithNext?: boolean;
  readonly keepLines?: boolean;
  readonly pageBreakBefore?: boolean;
  readonly widowControl?: boolean;
  readonly widows?: number;             // minimum lines after a break, where it is counted separately
  readonly orphans?: number;            // minimum lines before the break
  readonly suppressLineNumbers?: boolean;
  readonly suppressHyphens?: boolean;    // no words divided, in a Word document that has that done. false: divided in a shape, where that is only if asked for
  readonly borderTop?: BorderLine;
  readonly borderBottom?: BorderLine;
  readonly borderStart?: BorderLine;
  readonly borderEnd?: BorderLine;
  readonly borderBetween?: BorderLine;
  readonly borderBar?: BorderLine;
  readonly boxShadow?: BoxShadow | 'none';
  readonly shading?: Shading;
  readonly list?: { readonly id: string; readonly level: number } | null; // Word lists: numbering definitions. null: none, though the style has one; so does NO_LIST, for changes, where null takes the property away. An id of '': the style's list, at this level
  readonly bullet?: Bullet;              // slides: the bullet itself
  readonly level?: number;               // slides: the outline level, 0–8, which picks the list style
  readonly outlineLevel?: number;        // Word: 0–8 for headings, 9 for body text
  readonly rtl?: boolean;
  readonly verticalAlign?: 'auto' | 'top' | 'center' | 'baseline' | 'bottom'; // of the characters in a line
  readonly snapToGrid?: boolean;
  readonly adjustRightIndent?: boolean;  // to whole characters of the document grid
  readonly wordWrap?: boolean;           // false: Latin words may break anywhere
  readonly eastAsianLineBreak?: boolean; // the rules on which characters may start or end a line (kinsoku)
  readonly hangingPunctuation?: boolean;
  readonly autoSpaceLatin?: boolean;     // space between East Asian and Latin text
  readonly autoSpaceNumbers?: boolean;
  readonly defaultTabSize?: number;
  readonly frame?: unknown;              // Word: a positioned frame (drop caps, old text frames), a FrameProps of word/model.ts
  readonly suppressOverlap?: boolean;     // keep this frame clear of other frames
  readonly frameDirection?: TextDirection; // how text runs in that frame
  readonly section?: unknown;            // Word: this paragraph is the last of a section with these properties, a SectionProps of word/model.ts
  readonly conditional?: string;         // Word: which parts of the table style apply (cnfStyle)
  readonly formatChange?: Revision & { readonly before: ParagraphProps };
  readonly extra?: string;
}

// How text runs in cells, frames and sections of Word: lrTb, tbRl, btLr, tbRlV, lrTbV, tbLrV there.
export type TextDirection = 'horizontal' | 'down' | 'up' | 'eastAsian' | 'horizontalRotated' | 'downRotated';

export const NO_LIST = Object.freeze({ id: '0', level: 0 });

// Space around paragraphs: in points, as a multiple of the line's height, or as HTML's automatic margin.
export type Spacing = number | { readonly lines: number } | 'auto';

// Points between baselines, at least or exactly; or a multiple of the font's own line height.
export type LineSpacing = { readonly multiple: number } | { readonly atLeast: number } | { readonly exactly: number };
