// What painting a drawing needs from the document and the application around it.
import type { Rgba, ColorContext } from '../../color.ts';
import type { Chart } from '../../chart/model.ts';
import type { ChartText } from '../../chart/paint/texts.ts';
import type { OfficeDocument } from '../../document/document.ts';
import type { Fonts } from '../../fonts/fonts.ts';
import type { Hyphenate } from '../../text/hyphenation.ts';
import type { SetEquations } from '../../math/in-text.ts';
import type { Rect, Scene } from '../../paint/scene.ts';
import type { ThemedClass } from '../../paint/themed.ts';
import type { BlockParagraph, LayoutParagraph } from '../../text/layout.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { RichText } from '../../text/text.ts';
import type { Presets } from '../geometry/presets.ts';
import type { DiagramFrame, DrawingTableStyle, Fill, Frame, Group, Shape, TableFrame } from '../model.ts';
import type { Theme } from '../theme.ts';
import type { SpaceOf } from './depth/space.ts';

export type TablePainter = Pick<typeof import('./table.ts'), 'layoutTable' | 'paintTable'>;

// For fills and lines alone.
export interface PaintEnvironment {
  readonly colors?: ColorContext;
  // A picture's own size in points: its pixels at its resolution. Undefined while unknown.
  readonly images?: (media: string) => { readonly width: number; readonly height: number } | undefined;
  readonly themed?: (svg: string) => readonly ThemedClass[]; // what in a picture takes the theme's colors
}

export interface DrawingEnvironment extends PaintEnvironment {
  readonly fonts: Fonts;
  readonly hyphenate?: Hyphenate;          // for paragraphs that want words divided (`suppressHyphens: false`)
  readonly theme?: Theme;                  // for the looks that styles point into; `colors` has its colors, with the map
  readonly presets?: Presets;              // see loadPresets(): until it is there, shapes are rectangles
  // The paragraphs of a text with all formatting resolved. Not called for a text that `shapeText` paints.
  readonly paragraphs?: (text: RichText, owner: TextOwner) => readonly BlockParagraph[];
  // For applications that lay out the text of their shapes themselves, as Word does: the scene of a shape's text in the
  // room of this size that its outline leaves, from 0, 0. The insets are still to be taken off.
  readonly shapeText?: (shape: Shape, width: number, height: number) => Scene;
  readonly tableStyle?: (id: string) => DrawingTableStyle | undefined; // the document's own; those every PowerPoint knows are known here
  readonly chart?: (chart: Chart, width: number, height: number, environment: DrawingEnvironment) => Scene;
  readonly chartText?: ChartText;          // where the texts in that scene are, for who writes in them
  readonly diagram?: (diagram: DiagramFrame, environment: DrawingEnvironment) => readonly Shape[]; // of one whose file has no drawing of it: see ../diagram/
  readonly equations?: SetEquations;       // in the text of shapes. Absent: their letters in a line
  readonly inEquations?: typeof import('../../math/in-text.ts'); // where a place in one is, for whoever writes there
  readonly tables?: TablePainter;          // absent: nothing is where a table is
  readonly warp?: (shape: Shape, frame: Frame, environment: DrawingEnvironment) => Scene | undefined; // WordArt. Absent: it stands in lines
  readonly wordFonts?: Pick<OfficeDocument, 'fonts' | 'media'>; // Word's old WordArt takes the embedded fonts but ignores the alternatives
  readonly space?: SpaceOf;                // absent: all is as flat as the page
  readonly stageOf?: (drawing: Group | DiagramFrame, box: Frame) => Stage | undefined; // absent: everything stands by itself
  readonly stage?: Stage;                  // of the group or diagram being painted: set on the way
  readonly paragraphSpace?: 'larger';      // see `Presentation.paragraphSpace`
  readonly lineBreakRules?: LayoutParagraph['lineBreakRules'];
  readonly legacyTextOverflow?: boolean;   // see `Presentation.legacyTextOverflow`
  readonly powerPointFit?: boolean;        // round shrunken fonts to whole points and keep fixed spacing
  readonly background?: SharedFill;        // the slide's, for shapes that are filled with it
  readonly group?: SharedFill;             // that of the group being painted: set on the way
}

// Whose text it is, and what that means for its formatting. `defaults` come from the style of the shape or table: they
// win over the defaults of the document, and lose to list styles of the shape and of its placeholder.
export interface TextOwner {
  readonly drawing: Shape | TableFrame;
  readonly cell?: { readonly row: number; readonly column: number };
  readonly defaults: CharacterProps;
  readonly colors?: ColorContext;
  readonly box: Rect;                      // where the text goes, in the shape: gradients in letters span it
  readonly width?: number;                 // of its lines, before the letters are shrunk to fit. Absent: they have no end
}

export const withPlaceholder = <E extends PaintEnvironment>(environment: E, placeholder: Rgba | undefined): E =>
  (placeholder ? { ...environment, colors: { ...environment.colors, placeholder } } : environment);

// What things that stand in space together have in common: one camera and one light, which go by the middle of this box.
export interface Stage {
  readonly scene3d: string;
  readonly box: Frame;                     // in the coordinates of what is being painted
}

// A fill that spans more than the shape it is seen in: a group's, or a slide's background. The box is in the
// coordinates of what is being painted, turned by `rotation` about its middle.
export interface SharedFill {
  readonly fill: Fill;
  readonly box: Rect;
  readonly rotation?: number;
}
