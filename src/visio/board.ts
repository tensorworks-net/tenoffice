// Boards: pages without edges, on which things are drawn as if by hand, as in Excalidraw. A board is a page like any other, but
// for its `board`, and that its styles say what new shapes look like there.
import { blankDrawing, cells, CONNECTOR_STYLE, newPage, NORMAL_STYLE, STYLES, TEXT_STYLE } from './blank.ts';
import { entryOf } from '../core/entries.ts';
import { fontId, lineOf } from './excalidraw/fonts.ts';
import { STEADY } from './layout/sketch.ts';
import type { Contents, Section, StyleSheet, VisioDocument, VisioPage } from './model.ts';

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
export function boardLook({ styles }: VisioDocument): Pick<BoardLook, 'roughness' | 'font'> {
  const style = styles.find(({ id }) => id === NORMAL_STYLE), font = style?.sections['Character']?.rows['0']?.cells['Font']?.value, amount = Number(style?.cells['SketchAmount']?.value ?? STEADY), roughness = Number(style?.cells['SketchEnabled']?.value ?? 0) ? amount / STEADY : 0;
  return { ...(roughness !== USUAL.roughness && { roughness }), ...(typeof font === 'string' && font !== USUAL.font && { font }) };
}

export const newBoard = (id: string, name: string, color = WHITE): VisioPage => ({ ...newPage(id, name, 612, BOARD_HEIGHT * 72), board: { color } });

// `color` is that of the board itself, 'RRGGBB', and `ink` that of what is drawn on it.
export interface NewBoard extends Omit<BoardLook, 'color'> { readonly color?: string; readonly ink?: string }
export const blankBoard = ({ color, ink, ...look }: NewBoard = {}): VisioDocument => ({ ...blankDrawing(), pages: [newBoard('0', 'Board', color)], styles: boardStyles({ ...look, ...(ink !== undefined && { color: ink }) }) });

export const isBoard = (page: Contents | undefined): page is VisioPage & { readonly board: NonNullable<VisioPage['board']> } => page !== undefined && 'board' in page && page.board !== undefined;

// A page of a drawing as a board. Its shapes stay where they are and look as they do.
export const toBoard = (drawing: VisioDocument, page = 0, color = WHITE): VisioDocument => ({ ...drawing, pages: drawing.pages.map((one, i) => (i === page ? { ...one, board: { color } } : one)) });
