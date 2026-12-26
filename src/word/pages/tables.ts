// Tables in the text of Pages. They have what tables of Numbers have; here only what is seen counts.
import { lineOf, fillOf, paddingOf, ANCHORS } from '../../core/iwa/style.ts';
import { CELL } from '../../core/iwa/table-look.ts';
import { shownTable, type ShownCell } from '../../core/iwa/table-drawing.ts';
import type { Message } from '../../core/iwa/message.ts';
import type { BorderLine } from '../../core/text/properties.ts';
import { paragraph, run, type Block } from '../../core/text/text.ts';
import type { CellProps, Table, TableBorders, TableCell } from '../model.ts';
import type { PagesText } from './body.ts';

const SIDES = { top: 'top', bottom: 'bottom', left: 'start', right: 'end' } as const;

export function tableOf(text: PagesText, info: Message): Block[] | undefined {
  const { reading } = text, shown = shownTable(reading, info, (_, storage, style) => text.text(storage, style));
  if (!shown?.widths.length || !shown.cells.length) return undefined;
  const { table: { headerRows, model, name }, widths, heights, cells } = shown;
  const rows = cells.map((row, i) => ({
    props: { height: { points: heights[i]!, rule: 'atLeast' as const }, ...(i < headerRows && { header: true }) },
    cells: row.flatMap((cell): TableCell[] => (cell.isCovered === 'across' || cell.isCovered === 'both' ? [] : [cellOf(text, cell, cells, widths)])),
  }));
  const table: Table = { type: 'table', block: true, props: { layout: 'fixed', width: widths.reduce((sum, width) => sum + width, 0) }, columns: widths, rows };
  if (!model.flag(22) || !name) return [table];
  const { paragraph: props, character } = text.styles.of(model.reference(30) ?? model.reference(29));
  return [paragraph([run(name, character)], { ...props, keepWithNext: true }, character), table];
}

function cellOf({ reading }: PagesText, cell: ShownCell, cells: readonly (readonly ShownCell[])[], widths: readonly number[]): TableCell {
  // Of cells that are one, those below the first are as wide, and have its look.
  const first = cell.isCovered === 'down' ? above(cell, cells) : cell, fill = fillOf(first.fill, reading.pictureOf), { insetLeft, insetTop, insetRight, insetBottom } = paddingOf(first.look.message(CELL.padding));
  const color = fill?.type === 'solid' ? fill.color : fill?.type === 'gradient' ? fill.stops[0]?.color : undefined, anchor = ANCHORS[first.look.number(CELL.anchor) ?? 0] ?? 'top';
  const borders: TableBorders = Object.fromEntries((Object.entries(SIDES) as [keyof typeof SIDES, string][]).flatMap(([side, name]) => { const line = borderOf(first.edges[side]); return line ? [[name, line]] : []; }));
  const props: CellProps = {
    width: widths.slice(cell.column, cell.column + first.columns).reduce((sum, width) => sum + width, 0), ...(first.columns > 1 && { span: first.columns }), ...(first.rows > 1 && { merge: cell === first ? 'start' : 'continue' }),
    borders, ...(color && { shading: { fill: color } }), margins: { top: insetTop, bottom: insetBottom, start: insetLeft, end: insetRight }, ...(anchor !== 'top' && { verticalAlign: anchor }),
  };
  return { props, content: cell === first ? cell.text : { blocks: [paragraph()] } };
}
function above({ row, column }: ShownCell, cells: readonly (readonly ShownCell[])[]): ShownCell {
  let at = row;
  while (at > 0 && cells[at]![column]!.isCovered === 'down') at--;
  return cells[at]![column]!;
}

function borderOf(stroke: Message | undefined): BorderLine | undefined {
  const line = lineOf(stroke), color = line?.fill?.type === 'solid' ? line.fill.color : undefined;
  return color ? { style: Array.isArray(line!.dash) ? 'dashed' : 'single', width: Math.max(0.25, line!.width ?? 1), color } : undefined;
}
