// What the readers and writers of drawings, tables and charts need of the document around them.
import type { ShapeText } from '../drawing/ooxml/text.ts';
import type { DiagramFrame, Drawing, DrawingTable, DrawingTableStyle, Shape, TableFrame, TextField } from '../drawing/model.ts';
import type { Theme } from '../drawing/theme.ts';
import type { DataValue } from '../chart/model.ts';
import type { Controls } from './controls.ts';
import type { ReadOptions } from '../document/document.ts';
import type { CharacterProps, ParagraphProps } from '../text/properties.ts';
import type { RichText } from '../text/text.ts';
import type { XmlElement } from '../package/xml.ts';
import type { OdfMediaReader } from './media.ts';
import type { OdfOutput, StyleBook } from './output.ts';
import type { OdfFile } from './package.ts';
import type { OdfStyle, OdfStyles } from './styles.ts';
import { isName } from './values.ts';

export type { ShapeText };

export interface OdfInput {
  readonly file: OdfFile;
  readonly styles: OdfStyles;              // as this part of the file sees them
  readonly media: OdfMediaReader;
  readonly warn: NonNullable<ReadOptions['onWarning']>;
  readonly id: (element?: XmlElement) => string; // a new id for a drawing
  readonly text: (element: XmlElement, style: OdfStyle | undefined, input: OdfInput, width?: number) => ShapeText; // the paragraphs in a shape or cell. The shape's width, for tables in it
  readonly cells?: (formula: string) => readonly DataValue[] | undefined; // what cells of the workbook hold, for charts
  readonly usualStyle?: (placeholder: string | undefined) => OdfStyle | undefined; // what drawings are based on that name no common style
  readonly controls?: Controls;            // what the form controls among the drawings are
  readonly hiddenLayers?: ReadonlySet<string>; // of drawings
  readonly depth?: number;                 // of groups in groups around what is read
  readonly plays?: (drawing: string, how: PlayedAs) => void; // told how a film or sound is played. Slides have that in their animations
  readonly bareShapes?: boolean;           // those that name no common style have no room around their text, as in sheets
  readonly framesText?: boolean;           // frames are those of a text document: they have borders, not strokes, and nothing from the default style of drawings
  readonly frameFlows?: ReadonlyMap<XmlElement, NonNullable<Shape['textFlow']>>; // linked text frames, including those in groups
  readonly asksForNumbers?: boolean;       // OpenOffice 2: paragraphs in lists only have bullets and numbers if text:enable-numbering is true
  readonly anchor?: (name: string) => string; // what a link to a name in the document leads to
}

// What the frame of a film or sound says about playing it.
export interface PlayedAs {
  readonly loop?: boolean;
  readonly muted?: boolean;
  readonly volume?: number;                // 0 to 1. Absent: 1
}

// Whose text it is, and what it takes from the style of the shape: its font and color.
export interface TextOwner {
  readonly drawing: Shape | TableFrame;
  readonly cell?: { readonly row: number; readonly column: number };
  readonly defaults: CharacterProps;
  readonly inFrame?: boolean;              // of a text document, where its styles hold, unlike in shapes
}

export interface OdfTarget {
  readonly out: OdfOutput;
  readonly book: StyleBook;                // where automatic styles go
  readonly text: (text: RichText, target: OdfTarget, owner: TextOwner) => readonly XmlElement[]; // the paragraphs of a shape or cell
  readonly theme?: Theme;                  // for looks that styles of shapes take from it; the colors are in `out`
  readonly tableStyle?: (id: string) => DrawingTableStyle | undefined;
  readonly templateOf?: (table: DrawingTable) => string | undefined; // what the style of a table is called where it is written; else as `templateName` says
  readonly idOf: (id: string) => string | undefined; // the xml:id by which other elements refer to a drawing, if any do
  readonly playedAs?: (drawing: string) => PlayedAs | undefined;
  readonly drawing?: (id: string) => Drawing | undefined; // one that a connector is joined to
  readonly diagram?: ((diagram: DiagramFrame) => { readonly shapes: readonly Drawing[] } | undefined) | undefined; // one that was edited, as it is now
  readonly anchorOf?: (anchor: string) => string; // what a link to a place in the document says: slides go by their names
  readonly field?: (field: TextField) => XmlElement | undefined; // a field known to the application
  readonly textSize?: (shape: Shape) => number | undefined; // of letters in it that do not say theirs, nor its list style
  readonly lineHeight?: (drawing: TextOwner['drawing'], cell?: TextOwner['cell']) => ParagraphProps['lineHeight']; // of its text, if its style has to say it; else what its list style says
  readonly inSheets?: boolean;             // charts find their data in the cells of the workbook
  readonly inText?: boolean;               // shapes stand in a text document
  readonly boxesAreShapes?: boolean;       // there: text boxes are shapes too, whose borders are around them, and not frames with it inside
  readonly frameNames?: ReadonlyMap<NonNullable<Shape['textFlow']>, { readonly name: string; readonly next?: string }>;
  readonly holdsText?: (shape: Shape) => boolean; // there: its text is a text frame's, as Word's are, with styles, tables and pictures
}

// Such a function for the drawings of a document: only those that a connector is joined to need an id.
export function joinedIds(drawings: Iterable<Drawing>): OdfTarget['idOf'] {
  const joined = new Set<string>();
  const visit = (drawing: Drawing): void => {
    if (drawing.type === 'group') drawing.children.forEach(visit);
    else if (drawing.type === 'shape') for (const end of [drawing.connector?.start, drawing.connector?.end]) if (end) joined.add(end.shape);
  };
  for (const drawing of drawings) visit(drawing);
  const names = new Map<string, string>(), used = new Set([...joined].filter(isName));
  for (const id of joined) {
    let name = isName(id) ? id : `drawing${id.replace(/[^\w.-]/g, '_')}`;
    while (!isName(id) && used.has(name)) name += '_';
    used.add(name);
    names.set(id, name);
  }
  return (id) => names.get(id);
}

// The ids of drawings that are read: those of the file, by which connectors name what they are joined to, and numbers for the others.
export function drawingIds(): OdfInput['id'] {
  const used = new Set<string>();
  let next = 0;
  return (element) => {
    const own = element?.attributes['xml:id'] ?? element?.attributes['draw:id'];
    if (!own || !isName(own) || used.has(own)) return String(++next);
    used.add(own);
    return own;
  };
}
