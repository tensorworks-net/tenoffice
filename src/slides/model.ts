// A presentation. Slides are drawn over their layout, and that over its master: a shape that is a placeholder takes
// from the shape of the same kind there whatever it does not say itself (its place, its text's formatting).
//
// Shapes have ids that are unique on their slide (layout, master, notes page), not in the presentation: animations,
// connectors and comments refer to shapes by them, and go on doing so when a slide is copied.
import type { Color } from '../core/color.ts';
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
  readonly notesMaster?: NotesMaster;
  readonly handoutMaster?: NotesMaster;
  readonly themes: Readonly<Record<string, Theme>>;
  readonly defaultText?: ListStyle;        // for text in shapes that are not placeholders
  readonly tableStyles: Readonly<Record<string, DrawingTableStyle>>; // those the file brings; PowerPoint's own are known to core/drawing/paint
  readonly defaultTableStyle?: string;
  readonly sections?: readonly Section[];
  readonly customShows?: readonly CustomShow[];
  readonly commentAuthors?: Readonly<Record<string, CommentAuthor>>;
  readonly firstSlideNumber?: number;      // default 1
  readonly hideTitleFooters?: boolean;     // slides with the title layout show no date, footer or number
  readonly rtl?: boolean;
  readonly paragraphSpace?: 'larger';      // of the space after a paragraph and that before the next one the larger counts. Default: both
  readonly lineBreakRules?: LineBreakRules;
  readonly legacyTextOverflow?: boolean;   // older Impress starts overfull, side-aligned text boxes at the top
  readonly show?: ShowSettings;
  readonly print?: PrintSettings;          // as somebody wants it printed: for `pages` of slides/layout
  readonly guides?: readonly Guide[];
  readonly notesGuides?: readonly Guide[];
  readonly extra?: string;
}

// PowerPoint uses strict Japanese line breaks unless told otherwise. A custom pair of lists replaces one language's rules.
export interface LineBreakRules {
  readonly strict: boolean;
  readonly custom?: {
    readonly language: 'ja-JP' | 'zh-CN' | 'zh-TW' | 'ko-KR';
    readonly notAtStart: string;
    readonly notAtEnd: string;
  };
}

export interface Section {
  readonly id: string;
  readonly name: string;
  readonly slides: readonly string[];      // their ids
}

export interface CustomShow {
  readonly id: string;
  readonly name: string;
  readonly slides: readonly string[];
}

// A line to align shapes with, shown while editing.
export interface Guide {
  readonly direction: 'horizontal' | 'vertical';
  readonly at: number;
  readonly color?: Color;
  readonly userDrawn?: boolean; // of the presentation's own: somebody added it. Those of masters and layouts always are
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
  readonly showMasterAnimations?: boolean; // default true
  readonly colorMap?: ColorMap;            // instead of the master's
  readonly theme?: Partial<Theme>;         // what it has of its own instead of the master's theme
  readonly notes?: Notes;
  readonly comments?: readonly SlideComment[];
}

export interface Notes extends SlideBase {
  readonly showMasterShapes?: boolean;
  readonly showMasterAnimations?: boolean;
  readonly colorMap?: ColorMap;
  readonly theme?: Partial<Theme>;
}

export interface Layout extends SlideBase {
  readonly master: string;
  readonly type?: string;                  // 'title', 'obj', 'twoObj'…
  readonly showMasterShapes?: boolean;
  readonly showMasterAnimations?: boolean;
  readonly colorMap?: ColorMap;
  readonly theme?: Partial<Theme>;
  readonly headerFooter?: HeaderFooter;
  readonly guides?: readonly Guide[];
}

export interface Master extends SlideBase {
  readonly theme: string;
  readonly colorMap: ColorMap;
  readonly layouts: readonly string[];     // in order
  readonly titleStyle?: ListStyle;
  readonly bodyStyle?: ListStyle;
  readonly otherStyle?: ListStyle;
  readonly headerFooter?: HeaderFooter;
  readonly guides?: readonly Guide[];
}

// The master of notes pages or of handouts.
export interface NotesMaster extends SlideBase {
  readonly theme: string;
  readonly colorMap: ColorMap;
  readonly textStyle?: ListStyle;          // of the notes
  readonly headerFooter?: HeaderFooter;
}

// Which of these new slides get. All default to true.
export interface HeaderFooter {
  readonly slideNumber?: boolean;
  readonly header?: boolean;
  readonly footer?: boolean;
  readonly date?: boolean;
}

export type Background =
  | { readonly fill: Fill; readonly effects?: Effects; readonly followsTitle?: boolean; readonly blackWhite?: string } // followsTitle: a gradient spreads from the title
  | { readonly style: StyleReference; readonly blackWhite?: string }; // into the theme's: 1001 and up are its background fills

export interface Transition {
  readonly type: string;                   // 'fade', 'push', 'morph'…: pptx/transition.ts lists them with their options. 'none' for the time and clicks alone
  readonly options?: Readonly<Record<string, string>>;
  readonly duration?: number;              // seconds
  readonly speed?: 'slow' | 'medium' | 'fast';
  readonly onClick?: boolean;              // default true
  readonly after?: number;                 // seconds, then the next slide by itself
  readonly sound?: { readonly media: string; readonly name?: string; readonly loop?: boolean } | 'stop'; // 'stop' ends the one that plays
  readonly extra?: string;
}

// ---- animations ----

// As PresentationML has them: a tree of parts that play at once or one after another. The root is 'parallel'; in it
// the sequence with nodeType 'mainSeq' holds what clicks play, and others what clicks on certain shapes play. Times are
// seconds, and shares of something are fractions of 1.
export interface Timing {
  readonly root?: TimeNode;
  readonly builds?: readonly Build[];
  readonly extra?: string;
}

export interface TimeNode {
  readonly type: 'parallel' | 'sequence' | 'exclusive' | 'animate' | 'color' | 'effect' | 'motion' | 'rotate' | 'scale' | 'set' | 'command' | 'audio' | 'video';

  // When it plays
  readonly id?: string;                    // for conditions that refer to it
  readonly duration?: number | 'indefinite';
  readonly repeat?: number | 'indefinite'; // times
  readonly repeatDuration?: number | 'indefinite';
  readonly speed?: number;                 // 1 is normal; negative is backwards
  readonly accelerate?: number;            // over this share of the time
  readonly decelerate?: number;
  readonly autoReverse?: boolean;
  readonly bounce?: number;                // over this last share of the time it goes past its end and back, as on a spring: for animate, motion, rotate and scale
  readonly restart?: 'always' | 'whenNotActive' | 'never';
  readonly fill?: 'remove' | 'freeze' | 'hold' | 'transition'; // what remains when it is over: nothing, or its end
  readonly timeFilter?: string;            // bends its time: '0,0; .5,1; 1,0'
  readonly start?: readonly TimeCondition[];
  readonly end?: readonly TimeCondition[];
  readonly endSync?: TimeCondition;
  readonly next?: readonly TimeCondition[];     // sequences: what goes on to the next child
  readonly previous?: readonly TimeCondition[];
  readonly concurrent?: boolean;
  readonly iterate?: { readonly by: 'element' | 'word' | 'letter'; readonly backwards?: boolean; readonly delay: number | { readonly share: number } }; // text piece by piece
  readonly children?: readonly TimeNode[];
  readonly followers?: readonly TimeNode[];     // what happens because of it, such as sounds and dimming (subTnLst)
  readonly follows?: 'sameClick' | 'lastClick' | 'nextClick'; // followers: at once, or when the next click comes
  readonly afterEffect?: boolean;               // followers: what the shape is like when the effect is over

  // What it is to the person who made it
  readonly nodeType?: string;              // 'tmRoot', 'mainSeq', 'interactiveSeq', 'clickEffect', 'withEffect', 'afterEffect', 'clickPar'…
  readonly preset?: { readonly class: string; readonly id: number; readonly subtype?: number }; // class: 'entr', 'exit', 'emph', 'path', 'mediacall', 'verb'
  readonly group?: number;                 // the `Build` it belongs to, with the shape

  // What it does
  readonly target?: TimeTarget;
  readonly attribute?: readonly string[];  // 'style.visibility', 'ppt_x', 'r'…
  readonly additive?: string;
  readonly from?: TimeValue;
  readonly to?: TimeValue;
  readonly by?: TimeValue;
  readonly keyframes?: readonly { readonly at: number | 'indefinite'; readonly value?: TimeValue; readonly formula?: string }[];
  readonly steps?: 'discrete' | 'linear' | 'formula'; // how to get from one keyframe to the next
  readonly valueType?: 'string' | 'number' | 'color';
  readonly transition?: 'in' | 'out' | 'none';  // effect
  readonly effect?: string;                // 'fade', 'wipe(left)', 'barn(inVertical)'…; of several with a ; between, the first one known
  readonly settings?: string;              // effect: for 'image' its 'opacity: 0.5'
  readonly path?: string;                  // motion: 'M 0 0 L 0.25 0 E', in fractions of the slide
  readonly origin?: 'parent' | 'layout';
  readonly center?: { readonly x: number; readonly y: number };
  readonly colorSpace?: 'rgb' | 'hsl';
  readonly direction?: 'clockwise' | 'counterclockwise'; // of hues
  readonly command?: { readonly type: 'event' | 'call' | 'verb'; readonly text: string }; // 'playFrom(0.0)', 'togglePause'
  readonly media?: { readonly volume?: number; readonly muted?: boolean; readonly slides?: number; readonly showWhenStopped?: boolean; readonly fullScreen?: boolean; readonly narration?: boolean };
  readonly extra?: string;
}

export type TimeValue = string | number | boolean
  | { readonly color: Color }
  | { readonly x: number; readonly y: number }
  | { readonly channels: readonly [number, number, number] }; // added to red, green and blue, or hue (degrees), saturation and lightness

export interface TimeCondition {
  readonly event?: string;                 // 'onClick', 'onBegin', 'onEnd', 'onNext', 'onPrev', 'onStopAudio'…
  readonly delay?: number | 'indefinite';
  readonly target?: TimeTarget;
  readonly node?: string;                  // the id of a TimeNode
  readonly children?: 'first' | 'last' | 'all'; // of the node itself
}

export interface TimeTarget {
  readonly slide?: true;
  readonly shape?: string;
  readonly bookmark?: string;              // a place in the film or sound that the shape plays: what waits for it begins there
  readonly background?: true;              // the shape without its text
  readonly paragraphs?: readonly [first: number, last: number];
  readonly characters?: readonly [first: number, last: number];
  readonly part?: { readonly diagram: string; readonly step?: string }  // a shape in a diagram, by what its id has behind the diagram's: in files that of a box; or all of a point, by its id
    | { readonly series?: number; readonly category?: number; readonly step?: string } // a part of a chart
    | { readonly shape: string };
  readonly sound?: { readonly media?: string; readonly url?: string; readonly name?: string }; // in the file, or somewhere else
}

// How a shape's text, chart or diagram was taken apart to be animated: for the application that edits it.
export interface Build {
  readonly type: 'text' | 'diagram' | 'chart' | 'graphic';
  readonly shape: string;
  readonly group: number;
  readonly by?: string;                    // text: 'allAtOnce', 'p' (by paragraph), 'cust', 'whole'; diagrams: 'one', 'lvlOne'…; charts: 'series', 'category', 'seriesEl'…
  readonly level?: number;                 // text: down to which outline level paragraphs come one by one
  readonly background?: boolean;           // the shape itself is animated too
  readonly backwards?: boolean;
  readonly after?: number | 'indefinite';  // seconds, then the next by itself
  readonly expanded?: boolean;
  readonly extra?: string;
}

// ---- comments ----

// PowerPoint has two kinds. In the older one authors are numbered, comments are 'author.number' and plain text. An author
// whose id is a number writes that kind, any other ('{GUID}') the present one, with its threads and its state.
export interface CommentAuthor {
  readonly name: string;
  readonly initials?: string;
  readonly color?: number;
  readonly user?: string;                  // their account, and where it is
  readonly provider?: string;
}

export interface SlideComment {
  readonly id: string;
  readonly author: string;                 // id in `commentAuthors`
  readonly date?: string;
  readonly x?: number;
  readonly y?: number;
  readonly text: RichText;
  readonly parent?: string;                // what it replies to
  readonly resolved?: boolean;
  readonly shape?: string;                 // what it is about
  readonly characters?: readonly [start: number, end: number]; // of the shape's text
  readonly extra?: string;
}

export interface PrintSettings {
  readonly what?: 'slides' | 'notes' | 'handouts' | 'outline'; // default 'slides'
  readonly perPage?: 1 | 2 | 3 | 4 | 6 | 9; // handouts. Default 6. Three leave room to write beside each
  readonly colors?: 'color' | 'gray' | 'blackWhite';
  readonly hidden?: boolean;               // hidden slides too
  readonly framed?: boolean;               // a thin line around each slide
  readonly fitToPaper?: boolean;
  readonly extra?: string;
}

export interface ShowSettings {
  readonly type?: 'presenter' | 'window' | 'kiosk';
  readonly restartAfter?: number;          // kiosk: seconds without anyone there
  readonly scrollbar?: boolean;            // window
  readonly loop?: boolean;
  readonly narration?: boolean;            // default false
  readonly animation?: boolean;            // default true
  readonly useTimings?: boolean;           // default true
  readonly slides?: { readonly from: number; readonly to: number } | { readonly show: string }; // counted from 1, or a custom show
  readonly penColor?: Color;
  readonly extra?: string;
}
