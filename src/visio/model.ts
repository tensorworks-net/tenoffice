// Visio's drawings: pages of shapes, the masters that shapes are copies of, and the styles that both take their looks from.
// A shape here is what it is in Visio, a sheet of cells. Each cell has a value and mostly a formula that gave it
// (`Width*0.5`, `Sheet.5!Height`), and what a shape does not say comes from its master, that from its styles, and those
// from the theme. All of that stays as it is, for it is what makes a connector follow its shapes and a door know its width.
//
// So cells are as Visio has them, and not in the units of the rest of this library: lengths are inches, angles radians
// counterclockwise, and y goes up from the bottom of the page or of the shape. Formulas have such numbers in them, and
// could not be told from the cells otherwise. Whoever asks for what a cell comes to asks `resolve`, and whoever wants to
// see it `layout`: that answers in points from the top left, as all of this library does.
import type { OfficeDocument } from '../core/document/document.ts';
import type { TextField } from '../core/drawing/model.ts';
import type { RichText } from '../core/text/text.ts';

export interface VisioDocument extends OfficeDocument {
  readonly kind: 'visio';
  readonly pages: readonly VisioPage[];    // in their order, with those that are only there to lie behind others
  readonly masters: readonly Master[];
  readonly styles: readonly StyleSheet[];
  readonly sheet?: Sheet;                  // the document's own
  readonly themeParts?: readonly ThemePart[];
  readonly colors?: Readonly<Record<string, string>>; // 'RRGGBB' by number, beside the 24 that every drawing has
  readonly settings?: DrawingSettings;
  readonly comments?: readonly DrawingComment[]; // in the order in which they were made
  readonly extra?: string;                 // XML: what document.xml says beyond these
  readonly own?: string;                   // JSON: what a format that is not Visio's says beyond all of this (Excalidraw), for that format alone
}

// What somebody has said about a page, or about a shape on it.
export interface DrawingComment {
  readonly id: string;
  readonly page: string;                   // id
  readonly shape?: string;                 // id on that page. Absent: it is about the page
  readonly author: string;
  readonly initials?: string;
  readonly date?: string;                  // ISO 8601
  readonly edited?: string;                // when it was changed last
  readonly text: string;
  readonly parent?: string;                // id of the comment that this one answers
  readonly done?: true;
  readonly extra?: string;                 // XML
}

// ---- sheets ----

// A value and where it comes from. A cell with neither is there to say that nothing is inherited.
export interface Cell {
  readonly value?: number | string;        // what the formula last came to. 'Themed': what the theme says
  readonly unit?: string;                  // what it is shown in, by the file's names: 'MM', 'PT', 'DEG', 'STR', 'BOOL'…
  readonly formula?: string;               // INHERITED: that of the master or the style, but its value is this shape's own
  readonly error?: string;                 // '#REF!': what the formula came to instead. The value is the last good one
  readonly refBy?: readonly string[];      // opaque saved page IDs, not inputs to calculation (MS-VSDX 2.3.4.2.5)
}
export const INHERITED = 'Inh', NO_FORMULA = 'No Formula', THEMED = 'Themed';

export type Cells = Readonly<Record<string, Cell>>;

export interface Row {
  readonly cells: Cells;
  readonly name?: string;                  // of a row that has a number as well, as connection points may
  readonly localName?: string;             // of a named row, in the language of whoever made it
  readonly type?: string;                  // of a row of geometry: 'LineTo', 'EllipticalArcTo'…
  readonly deleted?: true;                 // the master has it, and this shape does not
}

export interface Section {
  readonly rows: Readonly<Record<string, Row>>; // by the file's number or by name: 'User', 'Property', 'Actions' and 'Control' have names
  readonly cells?: Cells;                  // of the section as a whole: whether a geometry is filled
  readonly deleted?: true;
}

export interface Sheet {
  readonly cells: Cells;
  // By name. Of geometries there may be any number, and here they are called as formulas call them: 'Geometry1', 'Geometry2'…
  readonly sections: Readonly<Record<string, Section>>;
  readonly lineStyle?: string;             // ids of style sheets. Absent: the master's
  readonly fillStyle?: string;
  readonly textStyle?: string;
  readonly attributes?: Readonly<Record<string, string>>; // that nothing here is made of: whether somebody chose its name
  readonly extra?: string;                 // XML
}

// ---- shapes ----

export interface VisioShape extends Sheet {
  readonly id: string;                     // a number, unique on its page: formulas call the shape 'Sheet.5'
  readonly type: 'shape' | 'group' | 'picture' | 'guide';
  readonly name?: string;
  readonly universalName?: string;         // the one that formulas go by, where the other has been translated
  readonly uniqueId?: string;
  readonly master?: string;                // id of the master that this is a copy of,
  readonly masterShape?: string;           // or, inside of such a copy, of the shape in that master
  readonly deleted?: true;                 // the master has it, and this copy does not
  // Its own text; else it shows its master's. How letters and paragraphs look is in the rows of the sections 'Character',
  // 'Paragraph' and 'Tabs', where formulas find it: the `style` of a run or a paragraph is the number of its row, '0' if it
  // says none. What else its properties say counts above that, and gets a row of its own when the drawing is written.
  readonly text?: RichText;
  readonly image?: ShapeImage;
  readonly shapes?: readonly VisioShape[]; // of a group, from the back to the front
  readonly own?: string;                   // JSON: what a format that is not Visio's says of it beyond all of this, as for the document
}

export interface ShapeImage {
  readonly media?: string;                 // id in the document's media
  readonly object?: string;                // id of the embedded file that the picture stands for
  readonly attributes?: Readonly<Record<string, string>>; // as the file has them: what kind it is, how it was compressed
}

// What stands in a text for a value. `field` is the number of its row in the section 'Field', which has the formula and how
// it is shown, and `text` what it last showed.
export type VisioField = TextField;

// How the end of a line, or a control, is fastened to another shape. It says the same as the formulas of these cells do,
// for programs that do not read them; `holdOf` of edit/ goes by either.
export interface Connect {
  readonly from: string;                   // id of the line
  readonly fromCell?: string;              // 'BeginX', 'EndX'
  readonly fromPart?: number;
  readonly to: string;
  readonly toCell?: string;                // 'Connections.X1': to that point of it, 'PinX': to the shape as a whole
  readonly toPart?: number;
}

// ---- pages, masters, styles ----

export interface Contents {
  readonly id: string;                     // a number
  readonly name: string;
  readonly universalName?: string;
  readonly sheet: Sheet;                   // size, scale, layers, how connectors run
  readonly shapes: readonly VisioShape[];  // from the back to the front
  readonly connects?: readonly Connect[];
  readonly attributes?: Readonly<Record<string, string>>; // of the page or the master, that nothing here is made of
  readonly extra?: string;                 // XML of its entry in the list, such as the icon of a master
  readonly contentExtra?: string;          // XML that stood beside the shapes
}

export interface VisioPage extends Contents {
  readonly background?: true;              // it is only there to lie behind others
  readonly behind?: string;                // id of the page that lies behind this one
  // It has no edges, as the boards of Excalidraw have none: shapes stand anywhere, also left of nothing and above it, and what is
  // printed is as large as they are. Its size in the sheet only says where the inches of the cells are counted from.
  readonly board?: {
    readonly color: string;                // 'RRGGBB', of all that is behind the shapes
    readonly roundness?: 'sharp' | 'round'; // of new shapes and lines
    readonly arrowType?: 'sharp' | 'round' | 'elbow';
  };
}

export interface Master extends Contents {
  readonly uniqueId?: string;
  readonly baseId?: string;                // the same in every file that has this master
}

export interface StyleSheet extends Sheet {
  readonly id: string;                     // '0' is the one that all others come from
  readonly name: string;
  readonly universalName?: string;
}

// The theme as the file has it, for Visio puts more into it than DrawingML has: `themeOf` of resolve/ reads it.
export interface ThemePart {
  readonly id: string;                     // 'theme1'
  readonly xml: string;
}

export interface DrawingSettings {
  readonly lineStyle?: string;             // of new shapes
  readonly fillStyle?: string;
  readonly textStyle?: string;
  readonly guideStyle?: string;
  readonly topPage?: string;               // id of the page that was last looked at
  readonly extra?: string;                 // XML: what snaps to what, and what is protected
}
