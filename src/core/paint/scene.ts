// What a page, a slide or a stretch of a sheet looks like: a list of things to draw, in order, in points from the top
// left. Layout makes scenes; the backends (canvas, SVG, PDF) draw them and know nothing of documents. A scene is plain
// data, so tests can look at it, and it can be made in a worker and drawn elsewhere.
import type { AccessNode } from '../access/tree.ts';
import type { Rgba } from '../color.ts';
import type { Raster } from '../image/raster.ts';

export type Scene = readonly Item[];
export type Item = TextItem | PathItem | ImageItem | GroupItem;

// [a, b, c, d, e, f] as in CSS and canvas: x' = ax + cy + e, y' = bx + dy + f.
export type Matrix = readonly [number, number, number, number, number, number];

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

// What an item was drawn for, so that a click can be traced to it. Not drawn.
interface Source {
  readonly source?: unknown;
}

// ---- text ----

export interface Font {
  readonly family: string;     // as the document names it; `Fonts` finds what to use for it
  readonly size: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
}

export interface TextItem extends Source {
  readonly type: 'text';
  readonly x: number;          // of the left edge, whichever way the text runs
  readonly y: number;          // of the baseline
  readonly text: string;       // one font, one direction, in logical order
  readonly font: Font;
  readonly fill?: Paint;       // absent: only the outline, or, without one, text to find and select that is not seen
  readonly stroke?: Stroke;
  readonly width: number;      // as laid out, with all of the below. A backend whose font is wider or narrower stretches the glyphs to it
  readonly rtl?: boolean;
  readonly spacing?: number;   // extra after each character (grapheme), the last one too
  readonly wordSpacing?: number; // extra after each space, for justified text
  readonly scale?: number;     // horizontal, of the glyphs, not of the spacing
  readonly features?: readonly string[]; // OpenType: 'smcp', '-liga'…
  readonly language?: string;  // BCP 47: how it is read aloud, and which of the shapes that Chinese, Japanese and Korean give the same characters
  readonly means?: string;     // what it is where the text goes on in the same line, as in a bookmark: '\u00ad' for a hyphen that is only there because the line ends
}

// ---- shapes ----

export type PathCommand =
  | readonly ['M', x: number, y: number]
  | readonly ['L', x: number, y: number]
  | readonly ['C', x1: number, y1: number, x2: number, y2: number, x: number, y: number]
  | readonly ['Q', x1: number, y1: number, x: number, y: number]
  | readonly ['Z'];
export type PathData = readonly PathCommand[];

export interface PathItem extends Source {
  readonly type: 'path';
  readonly path: PathData;
  readonly fill?: Paint;
  readonly rule?: 'nonzero' | 'evenodd';
  readonly stroke?: Stroke;
}

export type Paint =
  | { readonly type: 'solid'; readonly color: Rgba }
  | GradientPaint
  | PatternPaint;

export interface GradientStop {
  readonly at: number;         // 0–1
  readonly color: Rgba;
}

export type GradientPaint =
  | { readonly type: 'linear'; readonly from: readonly [number, number]; readonly to: readonly [number, number]; readonly stops: readonly GradientStop[] }
  // `focus` is where the first color is, if not in the center: a point in the circle.
  | { readonly type: 'radial'; readonly center: readonly [number, number]; readonly radius: number; readonly focus?: readonly [number, number]; readonly transform?: Matrix; readonly stops: readonly GradientStop[] }
  // Rectangles growing from `focus` to `bounds`, as DrawingML's "rect" and "shape" gradients.
  | { readonly type: 'box'; readonly bounds: Rect; readonly focus: Rect; readonly stops: readonly GradientStop[] };

// A tile drawn over and over from its origin.
export interface PatternPaint {
  readonly type: 'pattern';
  readonly tile: Scene;
  readonly bitmap?: Raster;    // the same tile as pixels, to preserve a printer's dots in PDF
  readonly width: number;
  readonly height: number;
  readonly transform?: Matrix; // places the first tile; default at the origin
}

export interface Stroke {
  readonly paint: Paint;
  readonly width: number;      // 0: as thin as the device can
  readonly cap?: 'butt' | 'round' | 'square';
  readonly join?: 'miter' | 'round' | 'bevel';
  readonly miterLimit?: number;
  readonly dash?: readonly number[];  // in points
  readonly dashOffset?: number;
}

// ---- pictures ----

export interface ImageItem extends Source {
  readonly type: 'image';
  readonly image: string;      // the media's id: the backend is given the pictures
  readonly bounds: Rect;       // where the visible part goes
  readonly crop?: Rect;        // which part of the picture is visible, as fractions of it; may reach outside
  readonly opacity?: number;
  readonly filters?: readonly ImageFilter[];
  readonly smooth?: boolean;   // default true
}

export type ImageFilter =
  | { readonly type: 'grayscale' }
  | { readonly type: 'threshold'; readonly at: number }                      // black and white
  | { readonly type: 'duotone'; readonly dark: Rgba; readonly light: Rgba }
  | { readonly type: 'luminance'; readonly brightness: number; readonly contrast: number; readonly gamma?: number; readonly truncate?: boolean } // -1 to 1, then gamma
  | { readonly type: 'median' }                                           // 3 by 3, in place
  | { readonly type: 'convolve'; readonly kernel: readonly number[] }       // along rows from left, then columns from bottom
  | { readonly type: 'recolor'; readonly from: Rgba; readonly to: Rgba };

// ---- groups ----

// Painted in this order: move by `transform`, cut to `clip`, draw the items, apply the effects, make transparent.
export interface GroupItem extends Source {
  readonly type: 'group';
  readonly items: Scene;
  readonly transform?: Matrix;
  readonly clip?: PathData;    // in the group's own coordinates, after `transform`
  readonly clipRule?: 'nonzero' | 'evenodd';
  readonly opacity?: number;   // of the group as a whole
  readonly effects?: readonly Effect[];
  readonly blend?: Blend;      // with the items before it in the group around it, which is then drawn by itself first
  readonly link?: { readonly url?: string; readonly anchor?: string; readonly bounds: Rect }; // PDF and SVG make it clickable
  readonly tag?: Tag;
  readonly field?: Field;      // a PDF can make it a place to fill in
  readonly isLasting?: boolean; // the same object will be painted again, here or elsewhere, as a tile of a sheet that is scrolled: a canvas keeps a picture of it
}

// A place in a form. What the group draws is what is in it now.
export interface Field {
  readonly kind: 'text' | 'choice' | 'checkbox' | 'radio';
  readonly name: string;                   // those of the same name have the same value, and of radio buttons one is on
  readonly bounds: Rect;                   // where to write or click, in the group's coordinates
  readonly label?: string;                 // what it asks for
  readonly value?: string;                 // of a text or a choice, as it is shown
  readonly checked?: boolean;              // of a box or a button,
  readonly other?: Scene;                  // and what it would look like otherwise
  readonly choices?: readonly { readonly text: string; readonly value?: string }[];
  readonly open?: boolean;                 // something else than the choices may be written
  readonly lines?: boolean;                // it may have more than one
  readonly longest?: number;               // so many characters
  readonly required?: boolean;
  readonly font?: Font;                    // of what will be written
  readonly color?: Rgba;
}

// As CSS and PDF have them.
export type Blend = 'multiply' | 'screen' | 'darken' | 'lighten' | 'add'; // 'add': as with light, so that two pictures of which one goes as the other comes are never less than one; a PDF cannot

// What a group is to someone who has it read aloud. PDF makes its structure tree of these, and bookmarks of the headings.
export interface Tag {
  readonly role: 'P' | 'H1' | 'H2' | 'H3' | 'H4' | 'H5' | 'H6' | 'L' | 'LI' | 'Lbl' | 'LBody' | 'Table' | 'TR' | 'TH' | 'TD' | 'Figure' | 'Formula' | 'Sect' | 'Note'
    // 'Lbl' is the bullet or the number before a paragraph
    | 'Artifact';              // page headers, backgrounds, lines: passed over
  readonly alt?: string;
  readonly columns?: number;   // that a TH or TD spans, if more than one
  readonly rows?: number;
  readonly scope?: 'Column' | 'Row' | 'Both'; // what a TH is the head of; absent: its column
  readonly id?: string;        // what it shows, see tags.ts. The same thing may be shown more than once, each time as an element of its own,
  readonly continued?: boolean; // unless this goes on with the last one of that name: a paragraph on the next page, a table in the next column
}

// Lengths are the group's own. `blur` is a radius as CSS has it, twice the standard deviation. A glow and a soft edge
// fade over their radius, outwards and inwards. Shadow, glow and reflection lie behind the group; they are those of what
// the other effects made of it. An inner shadow is that of what is around the group, moved by so much.
// A threshold treats opacity above it as solid when growing or shrinking a
// silhouette. The spread is the distance to grow or shrink before blurring.
export type Effect =
  | { readonly type: 'shadow'; readonly dx: number; readonly dy: number; readonly blur: number; readonly color: Rgba; readonly transform?: Matrix } // the transform skews and scales
  | { readonly type: 'innerShadow'; readonly dx: number; readonly dy: number; readonly blur: number; readonly color: Rgba }
  | { readonly type: 'glow'; readonly radius: number; readonly color: Rgba; readonly threshold?: number; readonly spread?: number }
  | { readonly type: 'blur'; readonly radius: number }
  | { readonly type: 'softEdge'; readonly radius: number; readonly threshold?: number; readonly spread?: number }
  // Turned over by `transform`. It fades from one height in the group to another.
  | { readonly type: 'reflection'; readonly transform: Matrix; readonly blur: number; readonly from: number; readonly to: number; readonly startOpacity: number; readonly endOpacity: number };

export interface Page {
  readonly width: number;
  readonly height: number;
  readonly scene: Scene;
  readonly anchors?: Readonly<Record<string, readonly [x: number, y: number]>>; // what the `anchor` of links leads to: bookmarks, headings, slides
  readonly access?: AccessNode;            // what is on it, for those who do not see it. Its nodes call the groups of the scene by their tags' ids
  readonly notes?: readonly Note[];        // what somebody has remarked on it. Not drawn: a PDF has them to be opened
}

export interface Note {
  readonly text: string;
  readonly author?: string;
  readonly date?: string;                  // ISO 8601
  readonly x: number;                      // where its sign is: its top left on the page
  readonly y: number;
  readonly on?: readonly Rect[];           // or the words that it is about, which are marked instead
  readonly color?: Rgba;
}

export const solid = (color: Rgba): Paint => ({ type: 'solid', color });

// All about the line of a stroke, for backends: what it does not say, and something else for what cannot be.
export function lineOf({ width, cap = 'butt', join = 'miter', miterLimit = 10, dash = [], dashOffset = 0 }: Stroke): Required<Omit<Stroke, 'paint'>> {
  const isDashed = dash.some((length) => length > 0) && dash.every((length) => length >= 0 && length < Infinity);
  return { width: width > 0 ? width : 0, cap, join, miterLimit: Math.max(1, miterLimit || 1), dash: isDashed ? dash : [], dashOffset: dashOffset || 0 };
}

export const rectPath = ({ x, y, width, height }: Rect): PathData => [['M', x, y], ['L', x + width, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']];

const pictures = new WeakMap<Scene, readonly string[]>(); // in groups, most of which are there again in the next picture

// The ids of all pictures a scene shows, also in patterns.
export function imagesIn(scene: Scene, found = new Set<string>()): Set<string> {
  const look = (paint: Paint | undefined) => { if (paint?.type === 'pattern') imagesIn(paint.tile, found); };
  for (const item of scene) {
    if (item.type === 'image') found.add(item.image);
    else if (item.type === 'group') {
      let inside = pictures.get(item.items);
      if (!inside) pictures.set(item.items, inside = [...imagesIn(item.items)]);
      for (const id of inside) found.add(id);
    }
    else {
      look(item.fill);
      look(item.stroke?.paint);
    }
  }
  return found;
}

// ---- matrices ----

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

// First `inner`, then `outer`.
export const multiply = (outer: Matrix, inner: Matrix): Matrix => [
  outer[0] * inner[0] + outer[2] * inner[1],
  outer[1] * inner[0] + outer[3] * inner[1],
  outer[0] * inner[2] + outer[2] * inner[3],
  outer[1] * inner[2] + outer[3] * inner[3],
  outer[0] * inner[4] + outer[2] * inner[5] + outer[4],
  outer[1] * inner[4] + outer[3] * inner[5] + outer[5],
];

export const translation = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];

// Clockwise, in degrees, about a point.
export function rotation(degrees: number, x = 0, y = 0): Matrix {
  const angle = (degrees * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  return [cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y];
}

export const transformPoint = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

export function invertMatrix([a, b, c, d, e, f]: Matrix): Matrix {
  const determinant = a * d - b * c;
  if (!determinant) return [0, 0, 0, 0, 0, 0];
  return [d / determinant, -b / determinant, -c / determinant, a / determinant, (c * f - d * e) / determinant, (b * e - a * f) / determinant];
}
