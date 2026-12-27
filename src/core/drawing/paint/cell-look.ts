// Which style applies where in a table, and what it makes of a cell. Nothing is laid out here, so that who only wants to know
// what a cell's text looks like does not load what sets it.
import type { CellBorders, DrawingTable, DrawingTableStyle, Fill, Line, TablePart } from '../model.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { DrawingEnvironment, PaintEnvironment } from './environment.ts';
import { fontOf, forReference, themeFill, type Styled } from './look.ts';
import { builtInTableStyle } from './table-styles.ts';

const NO_STYLE: DrawingTableStyle = { name: '', parts: {} };
const GRID = '{5940675A-B579-460E-94D1-54222C63F5DA}'; // what PowerPoint takes for a style that it does not find

export const styleOf = ({ style, ownStyle }: DrawingTable, { tableStyle }: Pick<DrawingEnvironment, 'tableStyle'>): DrawingTableStyle =>
  (style === undefined ? ownStyle : tableStyle?.(style) ?? builtInTableStyle(style) ?? builtInTableStyle(GRID)) ?? NO_STYLE;

type Side = keyof CellBorders;
type StyleEnvironment = PaintEnvironment & Pick<DrawingEnvironment, 'theme' | 'tableStyle'>;
export interface CellLook {
  readonly fill?: Styled<Fill, PaintEnvironment>;
  readonly borders: Partial<Record<Side, Border>>;
}
export interface Border extends Styled<Line, PaintEnvironment> {
  readonly rank: number;                   // where two cells meet, the border of the higher one shows
  readonly inherited?: Border;             // the style when a cell's own line ends partway along a merged edge
}

interface PartOfTable {
  readonly part: TablePart;
  readonly rows: readonly [first: number, last: number];
  readonly columns: readonly [first: number, last: number];
}

// The parts of a style that a cell belongs to, the weakest first, each with the block of cells it is about.
function partsAt({ parts = {}, rows, columns }: DrawingTable, row: number, column: number): PartOfTable[] {
  const lastRow = rows.length - 1, lastColumn = columns.length - 1;
  const top = parts.firstRow === true && row === 0, bottom = parts.lastRow === true && row === lastRow && !top;
  const left = parts.firstColumn === true && column === 0, right = parts.lastColumn === true && column === lastColumn && !left;
  const all = { rows: [0, lastRow], columns: [0, lastColumn] } as const, only = { rows: [row, row], columns: [column, column] } as const;
  const inRow = { ...all, rows: only.rows }, inColumn = { ...all, columns: only.columns };
  const bandRow = row - (parts.firstRow ? 1 : 0), bandColumn = column - (parts.firstColumn ? 1 : 0);
  return [
    { part: 'whole', ...all },
    ...(parts.bandedColumns && !left && !right ? [{ part: bandColumn % 2 ? 'band2Vertical' : 'band1Vertical', ...inColumn } as const] : []),
    ...(parts.bandedRows && !top && !bottom ? [{ part: bandRow % 2 ? 'band2Horizontal' : 'band1Horizontal', ...inRow } as const] : []),
    ...(right ? [{ part: 'lastColumn', ...inColumn } as const] : []),
    ...(left ? [{ part: 'firstColumn', ...inColumn } as const] : []),
    ...(bottom ? [{ part: 'lastRow', ...inRow } as const] : []),
    ...(top ? [{ part: 'firstRow', ...inRow } as const] : []),
    ...((top || bottom) && (left || right) ? [{ part: top ? (left ? 'northWest' : 'northEast') : left ? 'southWest' : 'southEast', ...only } as const] : []),
  ];
}

const OWN = 100;                           // a cell's own borders win over those of any part

export function continues(table: DrawingTable, row: number, column: number, direction: 'across' | 'down'): boolean {
  const merged = table.rows[row]?.cells[column]?.merged;
  return merged === direction || merged === 'both';
}

export function fromStyle(border: Border | undefined): Border | undefined {
  return border?.rank === OWN ? border.inherited : border;
}

// The fill and the borders of a cell that is not covered by another, after the table's style and its own formatting.
export function cellLook(table: DrawingTable, row: number, column: number, environment: StyleEnvironment, style = styleOf(table, environment)): CellLook {
  const { rowSpan = 1, columnSpan = 1, borders: own = {}, fill: ownFill } = table.rows[row]!.cells[column]!;
  const bottom = row + Math.max(1, rowSpan) - 1, right = column + Math.max(1, columnSpan) - 1;
  let fill: CellLook['fill'];
  const borders: CellLook['borders'] = {};
  for (const [rank, { part, rows, columns }] of partsAt(table, row, column).entries()) {
    const look = style.parts[part];
    if (!look) continue;
    if (look.fill) fill = { value: look.fill, environment };
    else if (look.fillStyle) {
      const value = themeFill(look.fillStyle, environment);
      if (value) fill = { value, environment: forReference(look.fillStyle, environment) };
    }
    const take = (side: Side, from: Side): void => {
      const line = look.borders?.[from], reference = look.borderStyles?.[from], themed = reference && environment.theme?.lines[reference.index - 1];
      if (line) borders[side] = { value: line, environment, rank };
      else if (themed) borders[side] = { value: themed, environment: forReference(reference, environment), rank };
      else if (reference) delete borders[side];
    };
    take('top', row === rows[0] ? 'top' : 'insideHorizontal');
    take('bottom', bottom === rows[1] ? 'bottom' : 'insideHorizontal');
    take('left', column === columns[0] ? 'left' : 'insideVertical');
    take('right', right === columns[1] ? 'right' : 'insideVertical');
  }
  // PowerPoint uses the left or upper cell's line unless the other cell begins partway along a merged edge.
  for (const side of ['top', 'bottom', 'left', 'right', 'diagonalDown', 'diagonalUp'] as const) {
    if (!own[side]) continue;
    if (side === 'top' && row && !continues(table, row - 1, column, 'across')) continue;
    if (side === 'left' && column && !continues(table, row, column - 1, 'down')) continue;
    const inherited = borders[side];
    borders[side] = { value: own[side], environment, rank: OWN, ...(inherited && { inherited }) };
  }
  if (ownFill) fill = { value: ownFill, environment };
  return { ...(fill && { fill }), borders };
}

// What the table's style says about the text of a cell: the weakest of what formats it.
export function cellText(table: DrawingTable, row: number, column: number, environment: Pick<DrawingEnvironment, 'tableStyle'>): CharacterProps {
  const { parts } = styleOf(table, environment), here = partsAt(table, row, column), key = here.map(({ part }) => part).join(' '), known = said.get(parts) ?? new Map<string, CharacterProps>();
  const text = known.get(key) ?? here.reduce<CharacterProps>((text, { part }) => ({ ...text, ...fontOf(parts[part]?.fontRole), ...parts[part]?.text }), {});
  said.set(parts, known.set(key, text));
  return text;
}
const said = new WeakMap<DrawingTableStyle['parts'], Map<string, CharacterProps>>();
