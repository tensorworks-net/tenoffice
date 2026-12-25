// A presentation. Slides are drawn over their layout, and that over its master: a shape that is a placeholder takes
// from the shape of the same kind there whatever it does not say itself (its place, its text's formatting).
import type { OfficeDocument } from '../core/document/document.ts';
import type { Drawing, DrawingTableStyle, Effects, Fill, ListStyle, StyleReference } from '../core/drawing/model.ts';
import type { ColorMap, Theme } from '../core/drawing/theme.ts';
import type { RichText } from '../core/text/text.ts';

export interface Presentation extends OfficeDocument {
  readonly kind: 'slides';
  readonly width: number;
  readonly height: number;
  readonly notesWidth?: number;
  readonly notesHeight?: number;
  readonly slides: readonly Slide[];
  readonly layouts: Readonly<Record<string, Layout>>;
  readonly masters: Readonly<Record<string, Master>>;
  readonly masterOrder: readonly string[];
  readonly notesMaster?: Master;
  readonly handoutMaster?: Master;
  readonly themes: Readonly<Record<string, Theme>>;
  readonly defaultText?: ListStyle;        // for text in shapes that are not placeholders
  readonly tableStyles: Readonly<Record<string, DrawingTableStyle>>;
  readonly defaultTableStyle?: string;
  readonly sections?: readonly { readonly id: string; readonly name: string; readonly slides: readonly string[] }[]; // ids of slides
  readonly customShows?: readonly { readonly name: string; readonly slides: readonly string[] }[];
  readonly commentAuthors?: Readonly<Record<string, { readonly name: string; readonly initials?: string; readonly color?: number }>>;
  readonly firstSlideNumber?: number;
  readonly rtl?: boolean;
  readonly show?: ShowSettings;
  readonly extra?: string;
}

// What slides, layouts and masters are all made of.
export interface SlideBase {
  readonly name?: string;
  readonly background?: Background;
  readonly shapes: readonly Drawing[];     // from the back to the front
  readonly transition?: Transition;
  readonly timing?: Timing;
  readonly extra?: string;
}

export interface Slide extends SlideBase {
  readonly id: string;
  readonly layout: string;
  readonly hidden?: boolean;
  readonly showMasterShapes?: boolean;     // default true: the layout's and master's shapes that are not placeholders
  readonly colorMap?: ColorMap;            // instead of the master's
  readonly notes?: Notes;
  readonly comments?: readonly SlideComment[];
}

export interface Notes extends SlideBase {
  readonly showMasterShapes?: boolean;
  readonly colorMap?: ColorMap;
}

export interface Layout extends SlideBase {
  readonly master: string;
  readonly type?: string;                  // 'title', 'obj', 'twoObj'…
  readonly showMasterShapes?: boolean;
  readonly colorMap?: ColorMap;
  readonly headerFooter?: HeaderFooter;
}

export interface Master extends SlideBase {
  readonly theme: string;
  readonly colorMap: ColorMap;
  readonly layouts: readonly string[];     // in order
  readonly titleStyle?: ListStyle;
  readonly bodyStyle?: ListStyle;
  readonly otherStyle?: ListStyle;
  readonly headerFooter?: HeaderFooter;
}

export interface HeaderFooter {
  readonly slideNumber?: boolean;
  readonly header?: boolean;
  readonly footer?: boolean;
  readonly date?: boolean;
}

export type Background =
  | { readonly fill: Fill; readonly effects?: Effects }
  | { readonly style: StyleReference };    // into the theme's: 1001 and up are its background fills

// Embeds in the text of shapes.
export interface SlideField {              // a slide number, a date: shown as `text` was when last computed
  readonly type: 'field';
  readonly id?: string;
  readonly field: string;                  // 'slidenum', 'datetime1'…
  readonly text: string;
}
export interface SlideMath {
  readonly type: 'math';
  readonly omml: string;
  readonly display?: boolean;
}

export interface Transition {
  readonly type: string;                   // 'fade', 'push', 'morph'…
  readonly options?: Readonly<Record<string, string>>;
  readonly duration?: number;              // seconds
  readonly speed?: 'slow' | 'medium' | 'fast';
  readonly onClick?: boolean;
  readonly after?: number;                 // seconds, then the next slide by itself
  readonly sound?: string;                 // id of the media
  readonly extra?: string;
}

// Animations, as PresentationML has them: a tree of parts that play at once or one after another.
export interface Timing {
  readonly root?: TimeNode;
  readonly builds?: string;                // XML
  readonly extra?: string;
}
export interface TimeNode {
  readonly type: 'parallel' | 'sequence' | 'exclusive' | 'animate' | 'color' | 'effect' | 'motion' | 'rotate' | 'scale' | 'set' | 'command' | 'audio' | 'video';
  readonly attributes: Readonly<Record<string, string>>;
  readonly duration?: number | 'indefinite'; // seconds
  readonly repeat?: number | 'indefinite';
  readonly fill?: string;
  readonly preset?: { readonly class: string; readonly id: number; readonly subtype?: number };
  readonly nodeType?: string;              // 'clickEffect', 'withEffect', 'afterEffect'…
  readonly start?: readonly TimeCondition[];
  readonly end?: readonly TimeCondition[];
  readonly target?: { readonly shape?: string; readonly paragraphs?: readonly [number, number]; readonly part?: string };
  readonly attribute?: readonly string[];  // 'style.visibility', 'ppt_x'…
  readonly keyframes?: readonly { readonly at: number; readonly value: string; readonly formula?: string }[];
  readonly children?: readonly TimeNode[];
  readonly extra?: string;
}
export interface TimeCondition {
  readonly event?: string;
  readonly delay?: number | 'indefinite';
  readonly target?: string;
}

export interface SlideComment {
  readonly id: string;
  readonly author: string;                 // id in `commentAuthors`
  readonly date?: string;
  readonly x?: number;
  readonly y?: number;
  readonly text: RichText;
  readonly parent?: string;
  readonly resolved?: boolean;
}

export interface ShowSettings {
  readonly loop?: boolean;
  readonly kiosk?: boolean;
  readonly narration?: boolean;
  readonly animation?: boolean;
  readonly useTimings?: boolean;
  readonly extra?: string;
}

