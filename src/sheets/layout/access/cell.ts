// What a cell of a sheet says: what it shows, and what is fastened to it. The rest a screen reader finds by itself: its row and its
// column, and what they are called.
import type { AccessNode } from '../../../core/access/tree.ts';
import type { AccessWords } from '../../../core/access/words.ts';
import type { Rect } from '../../../core/paint/scene.ts';
import type { CellRange } from '../../grid.ts';
import type { CellComment, Sheet } from '../../model.ts';
import { buttonAt, commentAt, hasList, linksIn, validationAt } from '../extras.ts';
import { readsRightToLeft } from '../line.ts';
import { checkboxRect } from '../marks.ts';
import type { Mistake } from '../mistakes.ts';
import { mistakeAt } from '../mistakes.ts';
import { placeText } from '../place.ts';
import { sparklineAt } from '../sparklines.ts';
import type { AreaView, CellView } from '../view.ts';
import type { Heads } from './heads.ts';
import { writtenNodes } from './written.ts';

export interface CellReader {
  readonly sheet: Sheet;
  readonly words: AccessWords;
  readonly mistakes: Readonly<Record<Mistake, string>>;
  readonly heads: Heads;
  readonly rtl: boolean;                   // the sheet
}

export interface CellPlace {
  readonly box: Rect;                      // what can be seen of it, from its row
  readonly whole: Rect;                    // where all of it is
  readonly merge?: CellRange;
  readonly selected?: boolean;
}

export const commentId = ({ id }: CellComment): string => `comment-${id}`;

export function cellNode(reader: CellReader, view: AreaView, cell: CellView, { box, whole, merge, selected }: CellPlace): AccessNode {
  const { sheet, heads, rtl } = reader, { row, column, look, value } = cell, comment = commentAt(sheet, row, column), about = aboutCell(reader, cell);
  const inside: Rect = { x: whole.x - box.x, y: whole.y - box.y, width: whole.width, height: whole.height }, children = insideOf(reader, view, cell, inside);
  const leftward = look.rtl ?? (typeof value === 'string' ? readsRightToLeft(value) : false), locked = sheet.protection !== undefined && look.format.locked !== false;
  return {
    role: children.length ? heads.roleAt(row, column) : 'cell', row, column, path: [row, column], box, children,
    ...(merge && merge.bottom > merge.top && { rows: merge.bottom - merge.top + 1 }), ...(merge && merge.right > merge.left && { columns: merge.right - merge.left + 1 }),
    ...((rtl || leftward) && { rtl: leftward }), ...(about && { description: about }), ...(comment && { refers: commentId(comment) }), ...(locked && { locked }), ...(selected && { selected }),
  };
}

const NONE: readonly AccessNode[] = [];

// `whole` is the cell seen from itself.
function insideOf({ sheet, words }: CellReader, { looks, options }: AreaView, cell: CellView, whole: Rect): readonly AccessNode[] {
  const { row, column, value, picture, look } = cell;
  if (picture) return [{ role: 'picture', name: picture.text || words.things.picture, box: whole }];
  if (value === undefined || value === '') return NONE;
  if (look.format.checkbox && typeof value === 'boolean') return [{ role: 'checkbox', name: words.checkbox, checked: value, box: checkboxRect(whole, look) }];
  // Where only a bar or an icon is shown, it is for the value that it stands.
  const placed = placeText(cell, whole, looks, options), written = placed ? writtenNodes(cell, placed, looks, options) : NONE;
  const link = written.length ? linksIn(sheet).at(row, column)[0]?.value.link : undefined;
  return link ? [{ role: 'link', ...(link.url && { url: link.url }), ...(link.anchor && { anchor: link.anchor }), ...(link.tooltip && { description: link.tooltip }), children: written }] : written;
}

// All there is to know that is not shown, or only by a sign.
function aboutCell({ sheet, words: { grid }, mistakes }: CellReader, { row, column, value, look, conditions }: CellView): string {
  const { format } = look, formula = sheet.grid.cell(row, column)?.formula, isSecret = sheet.protection !== undefined && format.formulaHidden === true;
  const button = buttonAt(sheet, row, column, format.pivotButton), validation = validationAt(sheet, row, column), prompt = validation?.prompt?.show ? validation.prompt : undefined;
  const mistake = mistakeAt(sheet, row, column, value), sparkline = sparklineAt(sheet.sparklines, row, column);
  const parts = [
    conditions?.icon && grid.icon(conditions.icon.set, conditions.icon.icon),
    formula !== undefined && !isSecret && !sheet.view?.formulas && grid.formula(`=${formula}`), sparkline && grid.sparkline(sparkline.source), mistake && mistakes[mistake],
    commentAt(sheet, row, column) && grid.commented, hasList(validation) && grid.choice, prompt?.title, prompt?.message,
    button && (button.filtered ? grid.filtered : grid.filter), button?.sorted && grid[button.sorted],
  ].filter((part) => typeof part === 'string' && part !== '') as string[];
  return parts.map((part) => part.replace(/\.$/, '')).join('. ');
}
