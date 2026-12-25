// Moving the caret through a document in the order of its text, into tables and out of them again.
import { get, samePath, type Path, type TextPosition } from '../../core/document/op.ts';
import { isCaret, isMarker, move as moveInText, moveOffset, settle, stepFrom, textOf, type Direction, type TextSelection, type Unit } from '../../core/text/edit/index.ts';
import { embedAt, isParagraph, locate, textLength, type RichText } from '../../core/text/text.ts';
import { gridCells } from '../layout/grid.ts';
import type { Table, WordDocument } from '../model.ts';
import { cellsAround, contentPath, type CellPlace } from './cells.ts';

export function move(document: WordDocument, selection: TextSelection, unit: Unit, direction: Direction, extend = false): TextSelection {
  if (!extend && unit === 'letter' && !isCaret(selection)) return moveInText(document, selection, unit, direction);
  const there = moved(document, selection.focus, unit, direction);
  return { anchor: extend ? selection.anchor : there, focus: there };
}

function moved(document: WordDocument, position: TextPosition, unit: Unit, direction: Direction): TextPosition {
  const { path, offset } = position, text = textOf(document, path);
  if (unit === 'text') return { path, offset: moveOffset(text, offset, unit, direction) };
  const step = stepFrom(text, offset, unit, direction);
  if (!step) return leaveCell(document, path, direction) ?? position;
  // Back over a table goes into it, and so does going on past the end of the paragraph before one.
  const at = direction < 0 ? step.from : passMarkers(text, step.to);
  if (tableAt(text, at)) return enterTable(document, [...path, at], direction) ?? position;
  return { path, offset: moveOffset(text, offset, unit, direction) };
}

// Past the markers that stand between paragraphs.
function passMarkers(text: RichText, offset: number): number {
  for (;; offset++) {
    const { index, offset: into } = locate(text, offset), block = text.blocks[index];
    if (!block || into || isParagraph(block) || !isMarker(block)) return offset;
  }
}

const tableAt = (text: RichText, offset: number): Table | undefined => {
  const embed = offset < textLength(text) ? embedAt(text, offset) : undefined;
  return embed?.type === 'table' ? (embed as Table) : undefined;
};

// The start of the first cell, or the end of the last.
export function enterTable(document: WordDocument, path: Path, direction: Direction): TextPosition | undefined {
  const table = get(document, path) as Table, all = places(table, path);
  const cell = direction > 0 ? all[0] : all.at(-1);
  return cell && edge(document, contentPath(cell), direction);
}

// The first and the last place of the text that one at a path belongs to: of the body also from a cell in it, of a header or a
// shape its own.
export function endsOf(document: WordDocument, path: Path): readonly [first: TextPosition, last: TextPosition] {
  const cells = cellsAround(document, path), own = cells.length ? cells.at(-1)!.table.slice(0, -1) : path, text = textOf(document, own), length = textLength(text);
  const at = (offset: number, direction: Direction): TextPosition => (tableAt(text, offset) ? enterTable(document, [...own, offset], direction) : undefined) ?? { path: own, offset: settle(text, offset) ?? 0 };
  return [at(0, 1), at(tableAt(text, length - 1) ? length - 1 : length, -1)];
}

// The cells of a table that show, in reading order.
export const places = (table: Table, path: Path): CellPlace[] =>
  gridCells(table).flatMap((cells, row) => cells.flatMap(({ rows }, cell) => (rows ? [{ table: path, row, cell }] : [])));

export const edge = (document: WordDocument, path: Path, direction: Direction): TextPosition => {
  const text = textOf(document, path);
  return { path, offset: settle(text, direction > 0 ? 0 : textLength(text)) ?? 0 };
};

// From the end of a cell to the next one, and from the last out of the table.
function leaveCell(document: WordDocument, path: Path, direction: Direction): TextPosition | undefined {
  const here = cellsAround(document, path)[0];
  if (!here || !samePath(contentPath(here), path)) return undefined;
  const all = places(get(document, here.table) as Table, here.table);
  const next = all[all.findIndex(({ row, cell }) => row === here.row && cell === here.cell) + direction];
  if (next) return edge(document, contentPath(next), direction);
  const parent = here.table.slice(0, -1), at = here.table.at(-1) as number, text = textOf(document, parent);
  const offset = direction > 0 ? passMarkers(text, at + 1) : at - 1;
  if (offset < 0) return leaveCell(document, parent, direction);
  if (tableAt(text, offset)) return enterTable(document, [...parent, offset], direction);
  const settled = settle(text, offset);
  return settled === undefined || (direction < 0 ? settled > at : settled <= at) ? leaveCell(document, parent, direction) : { path: parent, offset: settled };
}
