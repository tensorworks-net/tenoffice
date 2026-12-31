// Drawings in a table's cells whose place is not known yet when the text of the cell is laid out: those at the bottom of the
// cell, for which its row has to be complete, and those that are placed on the page, for which the table has to have its place.
import type { Anchor, AnchorPosition } from '../model.ts';
import { anchoredSize, placeAnchored, type Surroundings } from './anchors.ts';
import type { FloatFragment, RowFragment, StoryFragment } from './types.ts';

// ---- by the height of the cell ----

// The text of a cell, and where the room for it begins and how high it is, in the coordinates of the text.
export function withCellHeight(text: StoryFragment, top: number, height: number): StoryFragment {
  if (text.columns) {
    const columns = changed(text.columns, (column) => withCellHeight(column, top, height));
    return columns === text.columns ? text : { ...text, columns };
  }
  const cell = { x: 0, y: top, width: text.width, height };
  const at: Surroundings = { page: cell, margin: cell, column: cell, paragraph: cell };
  const floats = changed(text.floats, (float) => {
    const anchor = float.drawing?.anchor;
    if (!anchor || float.turn || !needsHeight(anchor)) return float;
    const size = anchoredSize(anchor, float, at), { y } = placeAnchored(anchor, size, at);
    return { ...float, height: size.height, ...(!goesWithText(anchor.y) && { y }) };
  });
  return floats === text.floats ? text : { ...text, floats };
}

const needsHeight = ({ y, height }: Anchor): boolean => height?.percent !== undefined || (!goesWithText(y)
  && (y.percent !== undefined || y.relativeTo === 'bottomMargin' || !AT_THE_TOP.has(y.align)));
const AT_THE_TOP: ReadonlySet<AnchorPosition['align']> = new Set([undefined, 'top', 'inside']);

// ---- by the page ----

// In documents of before Word 2013 a drawing in a cell can be placed on the page all the same. Gives the rows of a table whose
// corner is at `x`, `y` with those drawings where they belong. Those that text goes around stay in the cell: its lines are
// there already.
export function withDrawingsOnPage(rows: readonly RowFragment[], x: number, y: number, page: Surroundings): readonly RowFragment[] {
  return changed(rows, (row) => {
    const cells = changed(row.cells, (cell) => {
      const content = cell.turn ? cell.content : inText(cell.content, x + cell.x, y + cell.y, page);
      return content === cell.content ? cell : { ...cell, content };
    });
    return cells === row.cells ? row : { ...row, cells };
  });
}

function inText(text: StoryFragment, x: number, y: number, page: Surroundings): StoryFragment {
  const left = x + text.x, top = y + text.y;
  if (text.columns) {
    const columns = changed(text.columns, (column) => inText(column, left, top, page));
    return columns === text.columns ? text : { ...text, columns };
  }
  const floats = changed(text.floats, (float) => (float.content && float.turn ? float : float.content ? within(float, left, top, page) : placed(float, left, top, page)));
  const blocks = changed(text.blocks, (block) => {
    if (block.type !== 'table') return block;
    const rows = withDrawingsOnPage(block.rows, left + block.x, top + block.y, page);
    return rows === block.rows ? block : { ...block, rows };
  });
  return floats === text.floats && blocks === text.blocks ? text : { ...text, floats, blocks };
}

function within(float: FloatFragment, left: number, top: number, page: Surroundings): FloatFragment {
  const content = inText(float.content!, left + float.x, top + float.y, page);
  return content === float.content ? float : { ...float, content };
}

function placed(float: FloatFragment, left: number, top: number, page: Surroundings): FloatFragment {
  const anchor = float.drawing?.anchor;
  if (anchor?.inCell !== false || anchor.wrap !== 'none') return float;
  const { x, y, width, height } = placeAnchored(anchor, anchoredSize(anchor, float, page), page);
  return { ...float, x: goesWithText(anchor.x) ? float.x : x - left, y: goesWithText(anchor.y) ? float.y : y - top, width, height };
}

const goesWithText = ({ relativeTo }: AnchorPosition): boolean => relativeTo === 'column' || relativeTo === 'paragraph'
  || relativeTo === 'line' || relativeTo === 'character';

// The same list if nothing in it changes.
function changed<T>(items: readonly T[], change: (item: T) => T): readonly T[] {
  const now = items.map(change);
  return now.some((item, i) => item !== items[i]) ? now : items;
}
