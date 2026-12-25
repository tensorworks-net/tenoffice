// What the readers and writers of drawings, tables and charts need of the document around them.
import type { ShapeText } from '../drawing/ooxml/text.ts';
import type { DiagramFrame, Drawing, DrawingTableStyle, Shape, TableFrame, TextLevel } from '../drawing/model.ts';
import type { Theme } from '../drawing/theme.ts';
import type { DataValue } from '../chart/model.ts';
import type { ReadOptions } from '../document/document.ts';
import type { CharacterProps } from '../text/properties.ts';
import type { RichText } from '../text/text.ts';
import type { XmlElement } from '../package/xml.ts';
import type { OdfMediaReader } from './media.ts';
import type { OdfOutput, StyleBook } from './output.ts';
import type { OdfFile } from './package.ts';
import type { OdfStyle, OdfStyles } from './styles.ts';

export type { ShapeText };

export interface OdfInput {
  readonly file: OdfFile;
  readonly styles: OdfStyles;              // as this part of the file sees them
  readonly media: OdfMediaReader;
  readonly warn: NonNullable<ReadOptions['onWarning']>;
  readonly id: (element?: XmlElement) => string; // a new id for a drawing
  readonly text: (element: XmlElement, style: OdfStyle | undefined, input: OdfInput, lines?: OdfStyle) => ShapeText; // the paragraphs in a shape or cell; `lines`: a style for all of them (draw:text-style-name)
  readonly cells?: (formula: string) => readonly DataValue[] | undefined; // what cells of the workbook hold, for charts
  readonly usualStyle?: OdfStyle | undefined; // of drawings that name none
  readonly repeatsRoom?: boolean;            // paragraphs may say again the room that their list has for bullets
  readonly anchor?: (name: string) => string; // what a link to a name in the document leads to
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
  readonly idOf: (id: string) => string | undefined; // the xml:id by which other elements refer to a drawing, if any do
  readonly drawing?: (id: string) => Drawing | undefined; // one that a connector is joined to
  readonly diagram?: ((diagram: DiagramFrame) => { readonly shapes: readonly Drawing[] } | undefined) | undefined; // one that was edited, as it is now
  readonly anchorOf?: (anchor: string) => string; // what a link to a place in the document says: slides go by their names
  readonly textStyle?: (shape: Shape) => TextLevel | undefined; // what the style of a shape says of its text; else the base of its list style
  readonly inSheets?: boolean;             // charts find their data in the cells of the workbook
  readonly inText?: boolean;               // shapes stand in a text document
}

// Such a function for the drawings of a document: only those that a connector is joined to need an id.
export function joinedIds(drawings: Iterable<Drawing>): OdfTarget['idOf'] {
  const joined = new Set<string>();
  const visit = (drawing: Drawing): void => {
    if (drawing.type === 'group') drawing.children.forEach(visit);
    else if (drawing.type === 'shape') for (const end of [drawing.connector?.start, drawing.connector?.end]) if (end) joined.add(end.shape);
  };
  for (const drawing of drawings) visit(drawing);
  return (id) => (joined.has(id) ? `drawing${id.replace(/[^\w.-]/g, '_')}` : undefined);
}
