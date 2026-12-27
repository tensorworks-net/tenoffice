// An equation as data: a row of text and of structures (fractions, roots, sums…), whose parts are rows again. It says what
// OMML says (ECMA-376 part 1, 22.1), and omml.ts reads and writes it without loss: what a file does not state is absent,
// and what is not understood is kept.
//
// A place in an equation is a row and an offset into it. Offsets count as those of rich text do: a character of text as
// JavaScript counts them, a structure as 1, and what takes up no room, such as a bookmark, as 0.
import type { XmlElement } from '../package/xml.ts';

export interface Equation {
  readonly lines: readonly Row[];          // one, or several that stand under each other as a paragraph of equations
  readonly paragraph?: MathParagraph;      // it is such a paragraph
}
export interface MathParagraph {
  readonly justify?: Justify;
  readonly kept?: readonly XmlElement[];
}
export type Justify = 'left' | 'right' | 'center' | 'centerGroup'; // the last: the lines begin alike, and all of them are centered

export type Row = readonly MathNode[];
export type MathNode = MathRun | Kept | Structure;

interface Node {
  // The elements of the document around it, outermost first and each without its content: tracked changes, links, controls.
  readonly within?: readonly XmlElement[];
  // Tracked changes that stand inside of an m:r, around its content: that is how Word writes those in equations.
  readonly inside?: readonly XmlElement[];
}

export type LetterStyle = 'plain' | 'bold' | 'italic' | 'boldItalic';
export type LetterScript = 'roman' | 'script' | 'fraktur' | 'doubleStruck' | 'sansSerif' | 'monospace';

export interface MathRun extends Node {
  readonly type: 'run';
  readonly text: string;                   // \v is a line break
  readonly style?: LetterStyle;            // of letters; absent: italic
  readonly script?: LetterScript;
  readonly normal?: boolean;               // words among the mathematics, in letters and with spaces of their own
  readonly literal?: boolean;              // operators without a meaning: they get no room, and are not built up
  readonly align?: boolean;                // the operator it begins with stands under those of the other lines
  readonly break?: number;                 // a new line begins with it, under the operator of the first line with this number; 0: indented
  readonly look?: XmlElement;              // color, size… as the document has them: w:rPr or a:rPr (look.ts)
  readonly kept?: readonly XmlElement[];
}

// What an equation holds but does not show, a bookmark perhaps, or what is not known here.
export interface Kept extends Node {
  readonly type: 'kept';
  readonly xml: XmlElement;
}

interface Built extends Node {
  readonly control?: XmlElement;           // m:ctrlPr: the look of what is in none of its parts, such as the bar of a fraction
  readonly kept?: readonly XmlElement[];   // of its properties
}

export interface Fraction extends Built {
  readonly type: 'fraction';
  readonly kind?: 'bar' | 'noBar' | 'skewed' | 'linear';
  readonly numerator: Row;
  readonly denominator: Row;
}
export interface Radical extends Built {
  readonly type: 'radical';
  readonly hideDegree?: boolean;
  readonly degree: Row;
  readonly base: Row;
}
// A sum, a product, an integral…
export interface Nary extends Built {
  readonly type: 'nary';
  readonly operator?: string;              // absent: ∫
  readonly limits?: 'beside' | 'stacked';
  readonly grow?: boolean;                 // as high as what it is about
  readonly hideSub?: boolean;
  readonly hideSup?: boolean;
  readonly sub: Row;
  readonly sup: Row;
  readonly base: Row;
}
export interface Script extends Built {
  readonly type: 'script';
  readonly alignScripts?: boolean;         // one above the other, whatever the slant of the base
  readonly base: Row;
  readonly sub?: Row;                      // at least one of the two is there
  readonly sup?: Row;
}
export interface PreScript extends Built {
  readonly type: 'preScript';
  readonly sub: Row;
  readonly sup: Row;
  readonly base: Row;
}
export interface Delimiter extends Built {
  readonly type: 'delimiter';
  readonly open?: string;                  // absent: (, empty: none
  readonly separator?: string;             // absent: |
  readonly close?: string;                 // absent: )
  readonly grow?: boolean;                 // absent: it does
  readonly shape?: 'centered' | 'match';   // about the axis, or just as high and low as what is inside
  readonly parts: readonly Row[];
}
export interface Matrix extends Built {
  readonly type: 'matrix';
  readonly align?: VerticalPlace;
  readonly hidePlaceholders?: boolean;
  readonly rowRule?: number;               // 0 single, 1 one and a half, 2 double, 3 exactly rowSpacing, 4 so many half lines
  readonly rowSpacing?: number;
  readonly columnRule?: number;            // the same in ems, 4: half ems
  readonly columnSpacing?: number;
  readonly columnWidth?: number;           // at least; twips, as an exact spacing is
  readonly columns?: readonly MatrixColumns[];
  readonly rows: readonly (readonly Row[])[];
}
export interface MatrixColumns {
  readonly count?: number;                 // so many next to each other are alike
  readonly align?: 'left' | 'center' | 'right';
}
// Equations under each other. `&` in them are alternately where they line up and where there may be room.
export interface EquationArray extends Built {
  readonly type: 'array';
  readonly align?: VerticalPlace;
  readonly fillLine?: boolean;             // as wide as the column
  readonly spread?: boolean;               // the room goes between what is in it
  readonly rowRule?: number;
  readonly rowSpacing?: number;
  readonly rows: readonly Row[];
}
export type VerticalPlace = 'top' | 'center' | 'bottom'; // which row is on the line of what is around

export interface Accent extends Built {
  readonly type: 'accent';
  readonly mark?: string;                  // a combining character; absent: ◌̂
  readonly base: Row;
}
export interface Bar extends Built {
  readonly type: 'bar';
  readonly position?: 'top' | 'bottom';    // absent: bottom, whatever the standard says (MS-OI29500 2.1.1646)
  readonly base: Row;
}
export interface Box extends Built {
  readonly type: 'box';
  readonly operator?: boolean;             // it counts as one
  readonly noBreak?: boolean;
  readonly differential?: boolean;
  readonly break?: number;                 // as those of a run
  readonly align?: boolean;
  readonly base: Row;
}
export interface BorderBox extends Built {
  readonly type: 'borderBox';
  readonly hideTop?: boolean;
  readonly hideBottom?: boolean;
  readonly hideLeft?: boolean;
  readonly hideRight?: boolean;
  readonly strikeHorizontal?: boolean;
  readonly strikeVertical?: boolean;
  readonly strikeUp?: boolean;             // from the bottom left to the top right
  readonly strikeDown?: boolean;
  readonly base: Row;
}
export interface MathFunction extends Built {
  readonly type: 'function';
  readonly name: Row;
  readonly base: Row;
}
export interface Limit extends Built {
  readonly type: 'limit';
  readonly position: 'below' | 'above';
  readonly base: Row;
  readonly limit: Row;
}
// A brace or an arrow over or under something.
export interface GroupCharacter extends Built {
  readonly type: 'group';
  readonly mark?: string;                  // absent: ⏟
  readonly position?: 'top' | 'bottom';    // absent: bottom
  readonly align?: 'top' | 'bottom';       // what is on the line of what is around: the upper one of the two, or the lower
  readonly base: Row;
}
export interface Phantom extends Built {
  readonly type: 'phantom';
  readonly show?: boolean;                 // absent: it is shown
  readonly zeroWidth?: boolean;
  readonly zeroAscent?: boolean;
  readonly zeroDescent?: boolean;
  readonly transparent?: boolean;          // operators in it get the room they would have without it
  readonly base: Row;
}

export type Structure = Fraction | Radical | Nary | Script | PreScript | Delimiter | Matrix | EquationArray | Accent | Bar | Box | BorderBox
  | MathFunction | Limit | GroupCharacter | Phantom;

// ---- the parts of structures ----

export const isStructure = (node: MathNode | undefined): node is Structure => node !== undefined && node.type !== 'run' && node.type !== 'kept';

type PartName = 'numerator' | 'denominator' | 'degree' | 'base' | 'sub' | 'sup' | 'name' | 'limit';

// In the order one reads them, and files have them. Those of delimiters and arrays are a list, those of a matrix a list of lists.
export const PARTS: Readonly<Record<Exclude<Structure['type'], 'delimiter' | 'matrix' | 'array'>, readonly PartName[]>> = {
  fraction: ['numerator', 'denominator'], radical: ['degree', 'base'], nary: ['sub', 'sup', 'base'], script: ['base', 'sub', 'sup'],
  preScript: ['sub', 'sup', 'base'], accent: ['base'], bar: ['base'], box: ['base'], borderBox: ['base'], function: ['name', 'base'],
  limit: ['base', 'limit'], group: ['base'], phantom: ['base'],
};

type Parts = Partial<Readonly<Record<PartName, Row>>>;

export function partsOf(structure: Structure): readonly Row[] {
  switch (structure.type) {
    case 'delimiter': return structure.parts;
    case 'array': return structure.rows;
    case 'matrix': return structure.rows.flat();
    default: return namesOfParts(structure).map((name) => (structure as Parts)[name]!);
  }
}
const namesOfParts = (structure: Exclude<Structure, Delimiter | EquationArray | Matrix>): PartName[] =>
  PARTS[structure.type].filter((name) => (structure as Parts)[name] !== undefined);

export function withPart<S extends Structure>(structure: S, index: number, part: Row): S;
export function withPart(structure: Structure, index: number, part: Row): Structure {
  switch (structure.type) {
    case 'delimiter': return { ...structure, parts: structure.parts.with(index, part) };
    case 'array': return { ...structure, rows: structure.rows.with(index, part) };
    case 'matrix': {
      let row = 0;
      while (index >= structure.rows[row]!.length) index -= structure.rows[row++]!.length;
      return { ...structure, rows: structure.rows.with(row, structure.rows[row]!.with(index, part)) };
    }
    default: return { ...structure, [namesOfParts(structure)[index]!]: part };
  }
}

// Whether a part is in the file and not to be seen: the degree of a square root, the limits a sum does not have.
export function isHiddenPart(structure: Structure, index: number): boolean {
  if (structure.type === 'radical') return index === 0 && structure.hideDegree === true;
  if (structure.type === 'nary') return (index === 0 && structure.hideSub === true) || (index === 1 && structure.hideSup === true);
  return false;
}

// ---- places ----

// Where a row is: the number of its line, then for each structure on the way to it the offset of that and the number of
// the part.
export type RowPath = readonly number[];
export interface MathPlace {
  readonly row: RowPath;
  readonly offset: number;
}

export const nodeLength = (node: MathNode): number => (node.type === 'run' ? node.text.length : node.type === 'kept' ? 0 : 1);
export const rowLength = (row: Row): number => row.reduce((length, node) => length + nodeLength(node), 0);

// The structure that stands at an offset.
export function structureAt(row: Row, offset: number): Structure | undefined {
  let start = 0;
  for (const node of row) {
    if (start === offset && isStructure(node)) return node;
    start += nodeLength(node);
    if (start > offset) return undefined;
  }
  return undefined;
}

export function rowAt({ lines }: Equation, path: RowPath): Row | undefined {
  let row: Row | undefined = lines[path[0] ?? 0];
  for (let i = 1; row && i + 1 < path.length; i += 2) {
    const structure = structureAt(row, path[i]!);
    row = structure && partsOf(structure)[path[i + 1]!];
  }
  return row;
}

export function withRow(equation: Equation, path: RowPath, row: Row): Equation {
  const change = (at: Row, depth: number): Row => {
    if (depth >= path.length) return row;
    let start = 0;
    return at.map((node) => {
      const here = start === path[depth] && isStructure(node);
      start += nodeLength(node);
      return here ? withPart(node, path[depth + 1]!, change(partsOf(node)[path[depth + 1]!]!, depth + 2)) : node;
    });
  };
  const line = path[0] ?? 0;
  return { ...equation, lines: equation.lines.with(line, change(equation.lines[line]!, 1)) };
}

// ---- making them ----

export const mathRun = (text: string, props: Omit<MathRun, 'type' | 'text'> = {}): MathRun => ({ type: 'run', text, ...props });
export const equationOf = (...content: readonly (MathNode | string)[]): Equation =>
  ({ lines: [content.map((node) => (typeof node === 'string' ? mathRun(node) : node))] });

// Every structure and run in a row and in what is in it.
export function* nodesIn(row: Row): Generator<MathNode> {
  for (const node of row) {
    yield node;
    if (isStructure(node)) for (const part of partsOf(node)) yield* nodesIn(part);
  }
}
