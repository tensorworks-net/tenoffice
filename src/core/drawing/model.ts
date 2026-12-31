// Shapes, pictures, charts and what they look like, one model for slides, sheets and Word documents: DrawingML's, in
// which VML, the old binary drawings and OpenDocument's draw elements are read as well.
import type { Color } from '../color.ts';
import type { CharacterProps, Hyperlink, ParagraphProps } from '../text/properties.ts';
import type { Embed, RichText } from '../text/text.ts';
import type { Chart } from '../chart/model.ts';
import type { Blend } from '../paint/scene.ts';
import type { ArtisticName } from './picture-effects.ts';

// Where a drawing is: its box before rotation, in points. In a group these are the group's inner coordinates; on a
// slide, the slide's. In text and on sheets, x and y are 0 and the anchor says where it goes.
export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: number;      // degrees clockwise, about the middle
  readonly flipH?: boolean;
  readonly flipV?: boolean;
}

interface DrawingBase {
  readonly id: string;             // unique in the document; in presentations, on its slide, layout or master
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;   // alternative text
  readonly hidden?: boolean;
  readonly decorative?: boolean;
  readonly frame?: Frame;          // absent: the placeholder's
  readonly link?: Hyperlink;
  readonly hoverLink?: Hyperlink;
  readonly locks?: readonly string[];      // what must not be changed: 'aspect', 'move', 'resize', 'rotate', 'select', 'text', 'group'…
  readonly placeholder?: Placeholder;
  readonly extra?: string;                 // XML not modeled, for writing back: what is left of the element, as ooxml/extra.ts has it
}

export type Drawing = Shape | Picture | Group | ChartFrame | TableFrame | DiagramFrame | ObjectFrame | InkDrawing;

export interface Shape extends DrawingBase, ShapeLook {
  readonly type: 'shape';
  readonly connector?: Connector;          // a line that joins shapes
  readonly textBox?: boolean;
  readonly text?: RichText;
  readonly body?: TextBody;
  readonly listStyle?: ListStyle;          // the shape's own defaults for its text
  readonly textFlow?: { readonly id: string; readonly part: number }; // Word: the boxes of one id share a text, which the first (0) holds
  readonly formula?: string;               // sheets: the cell whose value is the text
  readonly backgroundFill?: boolean;       // slides: filled with the slide's background
  readonly textFrame?: Frame;              // diagrams: where the text goes, if not in the shape's own box; its rotation counts from the shape's
}

export interface ShapeLook {
  readonly geometry?: Geometry;
  readonly fill?: Fill;
  readonly line?: Line;
  readonly effects?: Effects;
  readonly style?: ShapeStyle;             // the theme's looks, which the properties here override
  readonly scene3d?: string;               // XML of the camera, lights and bevels
  readonly blackWhite?: string;
}

export interface Connector {
  readonly start?: { readonly shape: string; readonly site: number };
  readonly end?: { readonly shape: string; readonly site: number };
}

export interface Picture extends DrawingBase, ShapeLook {
  readonly type: 'picture';
  readonly image: ImageFill;
  readonly media?: MediaPlayback;          // the picture stands for a video or a sound
}

export interface MediaPlayback {
  readonly kind: 'video' | 'audio';
  readonly media?: string;                 // id of the media, or
  readonly url?: string;
  readonly start?: number;                 // seconds cut off at the start and at the end
  readonly end?: number;
  readonly fadeIn?: number;                // seconds
  readonly fadeOut?: number;
  readonly bookmarks?: readonly { readonly name: string; readonly at: number }[];
  readonly extra?: string;                 // captions, among others
}

export interface Group extends DrawingBase, Pick<ShapeLook, 'fill' | 'effects'> {
  readonly type: 'group';
  readonly inner: Frame;                   // the box of the inner coordinates that fills `frame`
  readonly children: readonly Drawing[];
  readonly scene3d?: string;               // as in ShapeLook, but only the camera and the lights: all children stand before them together
  readonly background?: Backdrop;          // of a canvas in Word, {} if nothing is to be seen of it. Absent: a plain group
}

// What is behind the drawings of a canvas or a diagram.
export interface Backdrop {
  readonly fill?: Fill;
  readonly line?: Line;
  readonly effects?: Effects;
}

export interface ChartFrame extends DrawingBase {
  readonly type: 'chart';
  readonly chart: Chart;
  readonly standIn?: { readonly image: ImageFill; readonly of: string }; // its picture for programs that do not know charts of its kind, and a digest of the chart when it was made
}

export interface TableFrame extends DrawingBase {
  readonly type: 'table';
  readonly table: DrawingTable;
}

// SmartArt: what it says, the program that lays it out with the looks of that, and the shapes that this last came to. Ask
// `drawnShapes` (diagram-shapes.ts) for those: once the diagram has been edited they are no longer what it is, and it is laid
// out by whoever paints or writes it, see diagram/.
export interface DiagramFrame extends DrawingBase {
  readonly type: 'diagram';
  readonly shapes?: readonly Drawing[];
  readonly drawn?: DiagramDrawn;           // what the shapes were made from. Absent: they are right
  readonly content?: DiagramContent;       // what it says. This counts, and not what the part `data` has of it
  readonly parts: { readonly data?: string; readonly layout?: string; readonly style?: string; readonly colors?: string; readonly drawing?: string }; // ids of the media that hold them
  readonly background?: Backdrop;
}

export interface DiagramDrawn {
  readonly size?: { readonly width: number; readonly height: number }; // of the frame, where the file says it there
  readonly parts: Pick<DiagramFrame['parts'], 'layout' | 'style' | 'colors'>;
  readonly content: string;                // a digest of it
  readonly shapes?: string;                // a digest of what came out: another one means that somebody has changed them since
}

export interface DiagramContent {
  readonly points: readonly DiagramPoint[]; // as an outline, in the order they are read in
  readonly reversed?: boolean;             // from right to left
}

export interface DiagramPoint {
  readonly id: string;                     // the file's modelId, unique in the diagram
  readonly level: number;                  // 0 for the outermost. It is below the last point before it that has a lower one
  readonly text: RichText;
  readonly assistant?: true;               // in a chart of an organization: beside the line to the others
  readonly branch?: 'standard' | 'both' | 'left' | 'right'; // there: how those below it hang. Absent: as the layout has it
  readonly look?: ShapeLook;               // set by hand for the shape that shows it
}

// An embedded or linked document, shown by its picture. Also whatever else stands in a frame that this library does not
// know, such as a 3D model or a slicer: then `extra` has all there is.
export interface ObjectFrame extends DrawingBase {
  readonly type: 'object';
  readonly program?: string;               // 'Excel.Sheet.12'
  readonly label?: string;                 // what the program calls it: 'Worksheet'
  readonly data?: string;                  // id of the media
  readonly url?: string;                   // if linked
  readonly icon?: boolean;
  readonly follows?: 'scheme' | 'text';    // the colors of the slide that its program is to take: all, or those of text and background
  readonly image?: ImageFill;
  readonly instead?: Shape;                // what is shown for one that is not known, where that is no picture
  readonly look?: ShapeLook;               // around the picture
  readonly chart?: Chart;                  // what the data shows, when it is a chart of Microsoft Graph or Excel. If it is edited, it counts and not the data
  readonly chartMark?: string;             // a digest of the chart as it was read (object-charts.ts)
}

export interface InkDrawing extends DrawingBase {
  readonly type: 'ink';
  readonly data: string;                   // id of the media (InkML)
  readonly image?: ImageFill;              // `stretch` says how far it reaches beyond the frame, by the width of the pen
}

export interface Placeholder {
  readonly type: 'title' | 'centeredTitle' | 'subtitle' | 'body' | 'object' | 'chart' | 'table' | 'clipArt' | 'diagram' | 'media' | 'picture'
    | 'slideImage' | 'date' | 'footer' | 'header' | 'slideNumber';
  readonly index?: number;
  readonly size?: 'full' | 'half' | 'quarter';
  readonly vertical?: boolean;
  readonly customPrompt?: boolean;
}

// ---- geometry ----

export type Geometry =
  | { readonly preset: string; readonly adjust?: Readonly<Record<string, number>> } // 'roundRect', { adj: 16667 }
  | { readonly custom: CustomGeometry };

// DrawingML's: guides are formulas ('*/ w 1 2') and coordinates are numbers or the names of guides.
export interface CustomGeometry {
  readonly adjust?: Readonly<Record<string, number>>;
  readonly guides?: readonly (readonly [name: string, formula: string])[];
  readonly handles?: readonly AdjustHandle[];
  readonly sites?: readonly { readonly angle: Coordinate; readonly x: Coordinate; readonly y: Coordinate }[];
  readonly textRect?: { readonly left: Coordinate; readonly top: Coordinate; readonly right: Coordinate; readonly bottom: Coordinate };
  readonly paths: readonly GeometryPath[];
}
export type Coordinate = number | string;

// What a person can drag to change the adjustments: sideways and up and down, or around the middle.
export type AdjustHandle = { readonly x: Coordinate; readonly y: Coordinate } & (
  | { readonly type: 'xy'; readonly horizontal?: AdjustRange; readonly vertical?: AdjustRange }
  | { readonly type: 'polar'; readonly radius?: AdjustRange; readonly angle?: AdjustRange });
export interface AdjustRange {
  readonly adjust: string;                 // the adjustment that it changes
  readonly min?: Coordinate;
  readonly max?: Coordinate;
}
export interface GeometryPath {
  readonly width?: number;                 // of the path's own coordinates; absent: EMU of the shape
  readonly height?: number;
  readonly fill?: 'norm' | 'none' | 'lighten' | 'lightenLess' | 'darken' | 'darkenLess';
  readonly stroke?: boolean;
  readonly rule?: 'evenodd';               // an outline in another is a hole, whichever way it goes round: in OpenDocument
  readonly commands: readonly GeometryCommand[];
}
export type GeometryCommand =
  | readonly ['moveTo' | 'lineTo', Coordinate, Coordinate]
  | readonly ['arcTo', widthRadius: Coordinate, heightRadius: Coordinate, startAngle: Coordinate, sweepAngle: Coordinate]
  | readonly ['quadTo', Coordinate, Coordinate, Coordinate, Coordinate]
  | readonly ['cubicTo', Coordinate, Coordinate, Coordinate, Coordinate, Coordinate, Coordinate]
  | readonly ['close'];

// ---- fills and lines ----

export type Fill =
  | { readonly type: 'none' }
  | { readonly type: 'solid'; readonly color: Color }
  | GradientFill
  | { readonly type: 'pattern'; readonly preset: string; readonly foreground: Color; readonly background: Color }
  | ImageFill
  | { readonly type: 'group' };            // the group's fill, which spans all of the group

export interface GradientFill {
  readonly type: 'gradient';
  readonly stops: readonly { readonly at: number; readonly color: Color }[]; // 0–1
  readonly angle?: number;                 // linear: degrees clockwise from left-to-right
  readonly scaled?: boolean;               // the angle is stretched with the shape
  readonly path?: 'circle' | 'rect' | 'shape';
  readonly focus?: Insets;                 // path: the box of the first stop, from which the others spread, as fractions of the shape
  readonly rotateWithShape?: boolean;
  readonly tile?: Insets;
  readonly flip?: 'none' | 'x' | 'y' | 'xy';
}

export interface Insets {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface ImageFill {
  readonly type: 'image';
  readonly media?: string;                 // id in the document's media
  readonly url?: string;                   // a linked picture
  readonly svg?: string;                   // id of the vector original, of which `media` is the fallback
  readonly crop?: Insets;                  // fractions cut off each side; negative adds room
  readonly stretch?: Insets;               // where in the shape it goes; absent with no tile: all of it
  readonly tile?: {
    readonly x?: number; readonly y?: number;
    readonly scaleX?: number; readonly scaleY?: number;
    readonly align?: string;               // 'tl', 'ctr'…
    readonly flip?: 'none' | 'x' | 'y' | 'xy';
  };
  readonly rotateWithShape?: boolean;
  readonly opacity?: number;
  readonly changes?: readonly ImageChange[];
  // What was computed into `media`, in this order, and the picture before it. Changing this alone changes nothing that is seen: see
  // edit/effects.ts.
  readonly layer?: { readonly media?: string; readonly effects: readonly PictureEffect[] };
  readonly dpi?: number;
  readonly extra?: string;
}

export type ImageChange =
  | { readonly type: 'grayscale' }
  | { readonly type: 'threshold'; readonly at: number }
  | { readonly type: 'duotone'; readonly colors: readonly [Color, Color] }
  | { readonly type: 'luminance'; readonly brightness: number; readonly contrast: number }
  | { readonly type: 'recolor'; readonly from: Color; readonly to: Color };

export type PictureEffect = { readonly hidden?: true } & (
  | { readonly type: 'light'; readonly brightness: number; readonly contrast: number } // -1–1
  | { readonly type: 'temperature'; readonly kelvin: number }                          // 1500–11500: colder below 6500
  | { readonly type: 'saturation'; readonly amount: number }                           // 0–4: 1 changes nothing
  | { readonly type: 'sharpness'; readonly amount: number }                            // -1–1: softer below 0
  | { readonly type: 'artistic'; readonly name: ArtisticName; readonly amount?: number; readonly transparency?: number } // see picture-effects.ts
  // The background is gone, and all outside of the box. The lines that somebody drew over what has to stay or to go: their ends, 0–1.
  | { readonly type: 'background'; readonly box: Insets; readonly keep?: readonly PictureMark[]; readonly drop?: readonly PictureMark[] }
  | { readonly type: 'other'; readonly extra: string });
export type PictureMark = readonly [x1: number, y1: number, x2: number, y2: number];

export interface Line {
  readonly fill?: Fill;
  readonly width?: number;
  readonly dash?: string | readonly number[]; // a preset ('dash', 'sysDot', 'lgDashDot'…), or dash and space lengths as multiples of the width
  readonly cap?: 'flat' | 'round' | 'square';
  readonly join?: 'miter' | 'round' | 'bevel';
  readonly miterLimit?: number;
  readonly compound?: 'single' | 'double' | 'thickThin' | 'thinThick' | 'triple';
  readonly align?: 'center' | 'inside';
  readonly head?: LineEnd;                 // at the start of the path
  readonly tail?: LineEnd;                 // at its end
  readonly extra?: string;
}

export interface LineEnd {
  readonly type: 'none' | 'triangle' | 'stealth' | 'diamond' | 'oval' | 'arrow';
  readonly width?: 'small' | 'medium' | 'large';
  readonly length?: 'small' | 'medium' | 'large';
}

export interface Effects {                 // absent parts are not inherited one by one: a list replaces the style's
  readonly outerShadow?: Shadow;
  readonly innerShadow?: Shadow;
  readonly glow?: { readonly radius: number; readonly color: Color };
  readonly softEdge?: { readonly radius: number };
  readonly blur?: { readonly radius: number; readonly grow?: boolean };
  readonly reflection?: Reflection;
  readonly overlay?: { readonly fill: Fill; readonly blend?: Blend }; // a second fill, over the first
  readonly extra?: string;
}
export interface Shadow {
  readonly color: Color;
  readonly preset?: number;              // outer shadow 1–20 of Office 97–2003, with a placement of its own
  readonly blur: number;
  readonly distance: number;
  readonly direction: number;              // degrees clockwise from the right
  readonly scaleX?: number;
  readonly scaleY?: number;
  readonly skewX?: number;
  readonly skewY?: number;
  readonly align?: string;
  readonly rotateWithShape?: boolean;
}
export interface Reflection extends Omit<Shadow, 'color' | 'preset'> {
  readonly startOpacity: number;
  readonly endOpacity: number;
  readonly startAt: number;
  readonly endAt: number;
  readonly fadeDirection: number;
}

export interface ShapeStyle {              // into the theme's format scheme, counted as the file does (0: none)
  readonly line?: StyleReference;
  readonly fill?: StyleReference;
  readonly effect?: StyleReference;
  readonly font?: { readonly role: 'major' | 'minor' | 'none'; readonly color?: Color };
}
export interface StyleReference {
  readonly index: number;
  readonly color?: Color;
}

// ---- text in shapes ----

export interface TextBody {
  readonly insetLeft?: number;
  readonly insetTop?: number;
  readonly insetRight?: number;
  readonly insetBottom?: number;
  readonly anchor?: 'top' | 'center' | 'bottom' | 'justify' | 'distribute';
  readonly anchorCenter?: boolean;         // the text block is centered sideways as a whole
  readonly anchorSide?: 'left' | 'right';  // or it is there, and only as wide as its longest line: in OpenDocument
  readonly wrap?: boolean;
  readonly direction?: 'horizontal' | 'rotated90' | 'rotated270' | 'eastAsian' | 'mongolian' | 'stacked' | 'stackedRtl';
  readonly rotation?: number;
  readonly upright?: boolean;
  readonly columns?: number;
  readonly columnGap?: number;
  readonly columnsRtl?: boolean;
  // Grow the shape, or shrink the text to these fractions. `isOpen`: how far is not said, and whoever paints it finds out.
  readonly fit?: { readonly type: 'none' } | { readonly type: 'shape' } | { readonly type: 'text'; readonly scale?: number; readonly spacing?: number; readonly isOpen?: boolean };
  readonly spaceFirstLast?: boolean;       // space before the first and after the last paragraph counts
  readonly horizontalOverflow?: 'overflow' | 'clip';
  readonly verticalOverflow?: 'overflow' | 'clip' | 'ellipsis';
  readonly warp?: { readonly preset: string; readonly adjust?: Readonly<Record<string, number>> }; // WordArt
  readonly fromWordArt?: boolean;          // of the older kind: a line that it follows is filled from end to end
  readonly fullLines?: boolean;            // of that kind: its form is filled by the lines with the room around their letters, and not by the letters
  readonly scene3d?: string;
  readonly flat?: boolean;                 // it is not turned by the camera that looks at the shape
  readonly extra?: string;
}

// Embeds in the text of shapes and tables.
export interface TextField extends Embed { // a slide number, a date: shown as `text` was when last computed
  readonly type: 'field';
  readonly id?: string;
  readonly field: string;                  // 'slidenum', 'datetime1'…
  readonly text: string;
}
export interface TextMath extends Embed {  // what its inline says of size, color, bold and italic counts for all of it (`dressed` of core/math)
  readonly type: 'math';
  readonly omml: string;
  readonly display?: boolean;
}

// Defaults for text by outline level: `levels[0]` is the first.
export interface ListStyle {
  readonly base?: TextLevel;               // of all levels, below what they say themselves
  readonly levels: readonly TextLevel[];   // {} for one that says nothing
  readonly extra?: string;
}
export interface TextLevel {
  readonly paragraph?: ParagraphProps;
  readonly character?: CharacterProps;
}

// ---- tables on slides ----

export interface DrawingTable {
  readonly style?: string;                 // id in the document's table styles; without one it has no lines and fills but its own
  readonly ownStyle?: DrawingTableStyle & { readonly id: string }; // where there is no `style`: one that only this table has
  readonly parts?: {
    readonly firstRow?: boolean; readonly lastRow?: boolean; readonly firstColumn?: boolean; readonly lastColumn?: boolean;
    readonly bandedRows?: boolean; readonly bandedColumns?: boolean;
  };
  readonly rtl?: boolean;
  readonly fill?: Fill;
  readonly effects?: Effects;
  readonly columns: readonly { readonly id: string; readonly width: number }[];
  readonly rows: readonly DrawingTableRow[];
  readonly extra?: string;
}
export interface DrawingTableRow {
  readonly id: string;
  readonly height: number;                 // at least
  readonly cells: readonly DrawingTableCell[];
}
export interface DrawingTableCell {
  readonly text: RichText;
  readonly listStyle?: ListStyle;          // the cell's own defaults for its text
  readonly body?: TextBody;
  readonly fill?: Fill;
  readonly borders?: CellBorders;
  readonly rowSpan?: number;
  readonly columnSpan?: number;
  readonly merged?: 'across' | 'down' | 'both';     // covered by the cell to the left or above
  readonly extra?: string;
}
export interface CellBorders {
  readonly left?: Line;
  readonly right?: Line;
  readonly top?: Line;
  readonly bottom?: Line;
  readonly insideHorizontal?: Line;        // in table styles
  readonly insideVertical?: Line;
  readonly diagonalDown?: Line;
  readonly diagonalUp?: Line;
}
export type TablePart = 'whole' | 'band1Horizontal' | 'band2Horizontal' | 'band1Vertical' | 'band2Vertical'
  | 'firstRow' | 'lastRow' | 'firstColumn' | 'lastColumn' | 'northWest' | 'northEast' | 'southWest' | 'southEast';
export interface DrawingTableStyle {
  readonly name: string;
  readonly background?: { readonly fill?: Fill; readonly effects?: Effects; readonly style?: ShapeStyle };
  readonly parts: Readonly<Partial<Record<TablePart, {
    readonly text?: Pick<CharacterProps, 'bold' | 'italic' | 'color' | 'font'>;
    readonly fontRole?: 'major' | 'minor' | 'none';
    readonly fill?: Fill;
    readonly fillStyle?: StyleReference;
    readonly borders?: CellBorders;
    readonly borderStyles?: Readonly<Partial<Record<keyof CellBorders, StyleReference>>>;
  }>>>;
}
