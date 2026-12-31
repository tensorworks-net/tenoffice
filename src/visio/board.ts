// Boards: pages without edges, on which things are drawn as if by hand, as in Excalidraw. A board is a page like any other, but
// for its `board`, and that its styles say what new shapes look like there.
import { blankDrawing, cells, CONNECTOR_STYLE, newPage, NORMAL_STYLE, STYLES, TEXT_STYLE } from './blank.ts';
import { entryOf } from '../core/entries.ts';
import { fontId, lineOf } from './excalidraw/fonts.ts';
import { STEADY } from './layout/sketch.ts';
import type { Cell, Contents, Section, StyleSheet, VisioDocument, VisioPage } from './model.ts';

export const UNIT = 1 / 96;                // of an inch, which is one unit of Excalidraw
export const BOARD_HEIGHT = 11;            // inches: cells count from the bottom of a page, and this is where that is
export const WHITE = 'FFFFFF', INK = '#1e1e1e', HAND_FONT = 'Excalifont', TEXT_SIZE = 20, TEXT_ROOM = 5; // units: how large letters are, and how far they stay away from the edge

const rows = (values: Parameters<typeof cells>[0]): Section => ({ rows: { 0: { cells: cells(values) } } }), room: readonly [number, string] = [TEXT_ROOM * UNIT, 'PT'], none: readonly [number, string] = [0, 'PT'];

// What new shapes on a board look like. What is not said is as Excalidraw has it.
export interface BoardLook {
  readonly roughness?: number;             // how unsteady the hand is: 0 draws with a ruler, 1 is the usual, 2 a wild one
  readonly font?: string;
  readonly color?: string;                 // '#1e1e1e', of lines and letters
  readonly width?: number;                 // units: of lines
  readonly size?: number;                  // units: of letters
}
const USUAL: Required<BoardLook> = { roughness: 1, font: HAND_FONT, color: INK, width: 2, size: TEXT_SIZE };

type Change = { readonly cells: Parameters<typeof cells>[0]; readonly sections: StyleSheet['sections'] };
// The styles have the names that they have everywhere, for by these a shape that is pasted finds its own.
function boardStyles(look: BoardLook = {}): readonly StyleSheet[] {
  const { roughness, font, color, width, size } = { ...USUAL, ...look }, letters = rows({ Font: font, Size: [size * UNIT, 'PT'], Color: color, ColorTrans: 0 }), line = -lineOf(fontId(font));
  const changes: Readonly<Record<string, Change>> = {
    [NORMAL_STYLE]: {
      cells: { LineWeight: [width * UNIT, 'PT'], LineColor: color, FillPattern: 0, LeftMargin: room, RightMargin: room, TopMargin: room, BottomMargin: room, ...(roughness > 0 && { SketchEnabled: 1, SketchAmount: roughness * STEADY }) },
      sections: { Character: letters, Paragraph: rows({ HorzAlign: 1, SpLine: line }) },
    },
    [TEXT_STYLE]: { cells: { LeftMargin: none, RightMargin: none, TopMargin: none, BottomMargin: none }, sections: { Paragraph: rows({ HorzAlign: 0, SpLine: line }) } },
    [CONNECTOR_STYLE]: { cells: { TextBkgnd: 0 }, sections: { Character: letters } },
  };
  return STYLES.map((style) => {
    const change = entryOf(changes, style.id);
    return change ? { ...style, cells: { ...style.cells, ...cells(change.cells) }, sections: { ...style.sections, ...change.sections } } : style;
  });
}
const BOARD_STYLES = boardStyles();

// What the styles of a board say, where that is not the usual.
export function boardLook({ styles }: VisioDocument): BoardLook {
  const style = styles.find(({ id }) => id === NORMAL_STYLE), letters = style?.sections['Character']?.rows['0']?.cells;
  const font = letters?.['Font']?.value, ink = style?.cells['LineColor']?.value;
  const amount = Number(style?.cells['SketchAmount']?.value ?? STEADY), roughness = Number(style?.cells['SketchEnabled']?.value ?? 0) ? amount / STEADY : 0;
  const width = Number(style?.cells['LineWeight']?.value) / UNIT, size = Number(letters?.['Size']?.value) / UNIT;
  const color = typeof ink === 'string' && /^#[a-f\d]{6}$/i.test(ink) ? ink.toLowerCase() : undefined;
  return {
    ...(roughness !== USUAL.roughness && { roughness }), ...(typeof font === 'string' && font !== USUAL.font && { font }),
    ...(color && color !== USUAL.color && { color }), ...(width >= 0.1 && width <= 100 && width !== USUAL.width && { width }),
    ...(size >= 1 && size <= 1000 && size !== USUAL.size && { size }),
  };
}

// A diamond rounds a quarter of a sloping edge. For an adaptive corner the
// board renderer limits the requested radius to a quarter of each side.
export const BOARD_CORNER = 32;
export function boardRounding(kind: 'diamond' | 'proportional' | 'adaptive', width: number, height: number, radius = BOARD_CORNER): Cell {
  const inches = kind === 'diamond' ? Math.hypot(width, height) / 8 : kind === 'proportional' ? Math.min(width, height) / 4 : radius * UNIT;
  const formula = kind === 'diamond' ? 'SQRT(Width^2+Height^2)*0.125' : kind === 'proportional' ? 'MIN(Width,Height)*0.25' : undefined;
  return { value: Math.round(inches * 1e10) / 1e10, unit: 'PT', ...(formula && { formula }) };
}

type Defaults = Omit<NonNullable<VisioPage['board']>, 'color'>;
export const boardRoute = (type: Defaults['arrowType']): 'corners' | 'curved' | 'straight' | undefined =>
  type === 'elbow' ? 'corners' : type === 'round' ? 'curved' : type === 'sharp' ? 'straight' : undefined;
export const newBoard = (id: string, name: string, color = WHITE, defaults: Defaults = {}): VisioPage => ({ ...newPage(id, name, 612, BOARD_HEIGHT * 72), board: { color, ...defaults } });

// `color` is that of the board itself, 'RRGGBB', and `ink` that of what is drawn on it.
export interface NewBoard extends Omit<BoardLook, 'color'>, Defaults { readonly color?: string; readonly ink?: string }
export const blankBoard = ({ color, ink, roundness, arrowType, ...look }: NewBoard = {}): VisioDocument => ({
  ...blankDrawing(), pages: [newBoard('0', 'Board', color, { ...(roundness && { roundness }), ...(arrowType && { arrowType }) })],
  styles: boardStyles({ ...look, ...(ink !== undefined && { color: ink }) }),
});

export const isBoard = (page: Contents | undefined): page is VisioPage & { readonly board: NonNullable<VisioPage['board']> } => page !== undefined && 'board' in page && page.board !== undefined;

// A page of a drawing as a board. Its shapes stay where they are and look as they do.
export const toBoard = (drawing: VisioDocument, page = 0, color = WHITE): VisioDocument => ({ ...drawing, pages: drawing.pages.map((one, i) => (i === page ? { ...one, board: { color } } : one)) });
