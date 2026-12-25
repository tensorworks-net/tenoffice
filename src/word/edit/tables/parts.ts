// What the commands on tables share: making cells and rows like others, and where columns are.
import type { Op, Path } from '../../../core/document/op.ts';
import { setProps } from '../../../core/document/patch.ts';
import type { Patch } from '../../../core/text/delta.ts';
import { caret, mapSelection, newParagraph, newText, omit, type TextEdit, type TextSelection } from '../../../core/text/edit/index.ts';
import { isParagraph, paragraph, richText, type RichText } from '../../../core/text/text.ts';
import type { CellProps, RowProps, Table, TableCell, WordDocument } from '../../model.ts';
import { cellPath, contentPath, selectedCells, type SelectedCells } from '../cells.ts';
import { whole } from '../whole.ts';

// ---- like others ----

// An empty paragraph that looks like the first one of a text.
export function emptyLike({ blocks }: RichText): RichText {
  const first = blocks.find(isParagraph);
  if (!first) return richText();
  const { mark = {}, content, props } = first, look = content.find(({ text }) => text !== undefined)?.props ?? mark;
  return { blocks: [paragraph('', omit(newParagraph(props), 'pageBreakBefore'), omit(newText(look), 'link'))] };
}

const cellLook = (props: CellProps): CellProps => omit(props, 'merge', 'inserted', 'deleted', 'formatChange', 'controls');
export const cellLike = ({ props, content }: TableCell, change: Partial<CellProps> = {}): TableCell =>
  ({ props: { ...cellLook(props), ...change }, content: emptyLike(content) });
export const rowLook = (props: RowProps): RowProps => omit(props, 'inserted', 'deleted', 'formatChange', 'controls');

export const withSpan = (props: CellProps, span: number, columns?: number): CellProps =>
  ({ ...omit(props, 'span', ...(columns === undefined ? [] : ['width'])), ...(span > 1 && { span }), ...(columns !== undefined && { width: columns }) });
export const spanPatch = (span: number): Patch<CellProps> => ({ span: span > 1 ? span : null });

// ---- columns ----

export const widthBetween = ({ columns }: Table, from: number, to: number): number => columns.slice(from, to).reduce((sum, width) => sum + width, 0);

// A cell's width as it is written, for one that spans these columns.
export const widthPatch = (table: Table, { width }: CellProps, from: number, to: number): Patch<CellProps> =>
  (typeof width === 'number' ? { width: widthBetween(table, from, to) } : {});

// ---- commands ----

export const setCell = (document: WordDocument, table: Path, row: number, cell: number, change: Patch<CellProps>): Op[] =>
  setProps<CellProps>(document, [...cellPath({ table, row, cell }), 'props'], change);
export const setRow = (document: WordDocument, table: Path, row: number, change: Patch<RowProps>): Op[] =>
  setProps<RowProps>(document, [...table, 'rows', row, 'props'], change);

export const inCell = (table: Path, row: number, cell: number): TextSelection => caret(contentPath({ table, row, cell }), 0);

// Does something to the cells that are selected, if any are.
export function withCells(document: WordDocument, selection: TextSelection, command: (cells: SelectedCells) => TextEdit | readonly Op[]): TextEdit {
  const cells = selectedCells(document, selection), result = cells ? command(cells) : [];
  return whole(document, 'ops' in result ? result : { ops: result, selection: mapSelection(selection, result) });
}
