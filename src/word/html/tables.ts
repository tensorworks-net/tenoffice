// Tables. Which columns and rows a cell covers follows the standard's way of placing them; Word wants the cells that go
// down to be there again in every row, going on from the one above.
import { entryOf } from '../../core/entries.ts';
import type { Style, Styled, Styles } from '../../core/html/style.ts';
import { equal } from '../../core/equal.ts';
import { cssLength, cssPercent } from '../../core/html/values.ts';
import { maxOf } from '../../core/lists.ts';
import { elements, type XmlElement } from '../../core/package/xml.ts';
import type { BorderLine } from '../../core/text/properties.ts';
import type { RichText } from '../../core/text/text.ts';
import type { CellMargins, CellProps, RowProps, Table, TableBorders, TableCell, TableProps, TableWidth } from '../model.ts';
import { groundOf, lineOf, paragraphOf, sidesOf, type CssSide, type Mutable } from './look.ts';

const MOST_COLUMNS = 63, NARROWEST = 6, CELL_PADDING = 0.75;

interface Cell {
  readonly styled: Styled;
  readonly from: number;
  readonly span: number;
  readonly rows: number;
}
interface Row {
  readonly styled: Styled;
  readonly isHeader: boolean;
  readonly cells: Cell[];
}

export interface TableContext {
  readonly styles: Styles;
  readonly width: number;                  // that there is
  readonly isWords: boolean;               // widths of cells are from border to border, as Word has them
  readonly isRtl: boolean;
  content(cell: Styled, width: number, row: Styled): RichText;
  styleOf(table: Styled): string | undefined;
}

export function readTable(table: Styled, { styles, width: room, isWords, isRtl, content, styleOf }: TableContext): Table | undefined {
  const rows: Row[] = [], columns: (number | { readonly percent: number } | undefined)[] = [], taken: number[] = []; // for how many rows more each column is covered
  const collectColumns = (parent: Styled): void => {
    for (const element of elements(parent.element)) {
      if (element.name !== 'col' && element.name !== 'colgroup') continue;
      const styled = styles.of(element, parent), inner = [...elements(element, 'col')];
      if (inner.length) collectColumns(styled);
      else for (let i = Math.min(MOST_COLUMNS, count(element, 'span')); i > 0 && columns.length < MOST_COLUMNS; i--) columns.push(widthOf(styled.own));
    }
  };
  const collectRows = (parent: Styled, isHeader: boolean): void => {
    taken.length = 0; // cells end with their part of the table
    for (const element of elements(parent.element)) {
      const styled = styles.of(element, parent);
      if (styled.own.display === 'none') continue;
      if (/^(?:thead|tbody|tfoot)$/.test(element.name)) collectRows(styled, element.name === 'thead');
      else if (element.name === 'tr') rows.push(rowOf(styled, isHeader));
    }
  };
  const rowOf = (row: Styled, isHeader: boolean): Row => {
    const cells: Cell[] = [];
    let at = 0;
    for (const element of elements(row.element)) {
      if (element.name !== 'td' && element.name !== 'th') continue;
      const styled = styles.of(element, row);
      if (styled.own.display === 'none') continue;
      while (taken[at]) at++;
      if (at >= MOST_COLUMNS) break;
      let span = 1;
      for (const most = Math.min(count(element, 'colspan'), MOST_COLUMNS - at); span < most && !taken[at + span]; span++);
      cells.push({ styled, from: at, span, rows: Math.min(1000, count(element, 'rowspan') || 1000) }); // 0: all that follow
      at += span;
    }
    for (let i = 0; i < taken.length; i++) if (taken[i]) taken[i]!--;
    for (const { from, span, rows: down } of cells) for (let i = from; i < from + span; i++) taken[i] = down - 1;
    return { styled: row, isHeader, cells };
  };
  collectColumns(table);
  collectRows(table, false);
  if (!rows.some(({ cells }) => cells.length)) return undefined;

  const total = maxOf(rows.flatMap(({ cells }) => cells.map(({ from, span }) => from + span)), 1);
  const { own, element } = table, wanted = widthOf(own), points = typeof wanted === 'number' ? Math.min(wanted, room * 3) : wanted && typeof wanted === 'object' ? wanted.percent * room : undefined;
  const { widths, isSaid } = widthsOf(rows, columns, total, points, room, isWords);

  // Cells that go down, by the column they begin in.
  const going = new Map<number, { readonly cell: Cell; left: number }>(), padding = count(element, 'cellpadding', -1), ownLines = tableLines(table);
  const made = rows.map((row, r): Table['rows'][number] => {
    const cells: { readonly from: number; readonly span: number; readonly cell: TableCell }[] = [], isLast = r === rows.length - 1;
    for (const cell of row.cells) {
      const { from, span } = cell, wide = widths.slice(from, from + span).reduce((sum, each) => sum + each, 0), props = cellProps(cell.styled, row.styled, wide, isSaid);
      const goesDown = cell.rows > 1 && !isLast;
      if (goesDown) going.set(from, { cell, left: cell.rows });
      cells.push({ from, span, cell: { props: { ...props, ...(span > 1 && { span }), ...(goesDown && { merge: 'start' }) }, content: content(cell.styled, Math.max(NARROWEST, wide - 2 * CELL_PADDING), row.styled) } });
    }
    for (const [from, state] of going) {
      if (state.left < state.cell.rows) {
        const { span, styled } = state.cell, wide = widths.slice(from, from + span).reduce((sum, each) => sum + each, 0);
        cells.push({ from, span, cell: { props: { ...cellProps(styled, row.styled, wide, isSaid), ...(span > 1 && { span }), merge: 'continue' }, content: EMPTY } });
      }
      if (--state.left <= 0) going.delete(from);
    }
    cells.sort((a, b) => a.from - b.from);
    return { props: rowProps(row, cells.at(-1), cells[0]?.from ?? 0, total), cells: filled(cells) };
  });

  const all = made.flatMap(({ cells }) => cells), common = <K extends 'margins' | 'borders'>(key: K): CellProps[K] => {
    const first = all[0]?.props[key];
    return first && all.every(({ props }) => equal(props[key], first)) ? first : undefined;
  };
  const { rtl = isRtl } = paragraphOf(own), style = styleOf(table), align = alignOf(table, rtl), indent = align ? undefined : cssLength(own[rtl ? 'margin-right' : 'margin-left']);
  const inner = common('margins'), around = padding >= 0 ? { top: padding * 0.75, bottom: padding * 0.75, start: padding * 0.75, end: padding * 0.75 } : wordMargins(own['mso-padding-alt']);
  const gap = own['border-collapse'] === 'collapse' ? 0 : cssLength(element.attributes.cellspacing ?? own['border-spacing']) ?? (ownLines ? 1.5 : 0), shading = groundOf(own);
  const margins = { ...(around ?? { top: CELL_PADDING, bottom: CELL_PADDING, start: CELL_PADDING, end: CELL_PADDING }), ...inner };
  // Cells that all have the same line on every side are what a table's own lines are for.
  const box = gap > 0 ? undefined : common('borders'), line = box?.top, isGrid = line && line.style !== 'none' && [box.bottom, box.start, box.end].every((each) => equal(each, line));
  const lines = isGrid ? { top: line, bottom: line, start: line, end: line, insideHorizontal: line, insideVertical: line } : ownLines;
  const props: TableProps = {
    ...(style !== undefined && { style }),
    ...(wanted !== undefined && { width: wanted }), ...(align && { align }), ...(indent && { indent: Math.round(indent * 20) / 20 }), ...(own['table-layout'] === 'fixed' && { layout: 'fixed' }),
    ...(lines && { borders: lines }), ...(shading && { shading }), ...(gap > 0 && { cellSpacing: gap / 2 }), cellMargins: margins, ...(rtl && { rtl }),
    ...(element.attributes.summary && { description: element.attributes.summary }), ...(element.attributes['aria-label'] && { title: element.attributes['aria-label'] }),
  };
  // What the table says, its cells need not; and that there is no line only counts where there would be one.
  const settled = made.map((row) => ({ ...row, cells: row.cells.map((cell) => {
    const { margins, borders, ...rest } = cell.props, kept = isGrid || !borders ? undefined : lines || style !== undefined ? borders : withoutNone(borders);
    return { ...cell, props: { ...rest, ...(margins && !inner && { margins }), ...(kept && { borders: kept }) } };
  }) }));
  return { type: 'table', block: true, props, columns: widths, rows: settled };
}
function withoutNone(borders: TableBorders): TableBorders | undefined {
  const lines = Object.entries(borders).filter(([, line]) => line.style !== 'none');
  return lines.length ? Object.fromEntries(lines) : undefined;
}
const EMPTY: RichText = { blocks: [{ type: 'paragraph', props: {}, content: [] }] };

// Word knows no gaps in a row but at its ends, so there an empty cell goes in.
function filled(cells: readonly { readonly from: number; readonly span: number; readonly cell: TableCell }[]): TableCell[] {
  const result: TableCell[] = [];
  let at = cells[0]?.from ?? 0;
  for (const { from, span, cell } of cells) {
    if (from > at) result.push({ props: from - at > 1 ? { span: from - at } : {}, content: EMPTY });
    result.push(cell);
    at = from + span;
  }
  return result.length ? result : [{ props: {}, content: EMPTY }];
}

const count = ({ attributes }: XmlElement, name: string, otherwise = 1): number => { const value = Number.parseInt(entryOf(attributes, name) ?? '', 10); return Number.isNaN(value) || value < 0 ? otherwise : value; };
const widthOf = (own: Style): Exclude<TableWidth, 'auto'> | undefined => {
  const percent = cssPercent(own.width), points = cssLength(own.width);
  return percent ? { percent } : points ? Math.round(points * 20) / 20 : undefined;
};

// ---- how wide the columns are ----

// What the columns and the cells say, narrow cells first; what nobody says is shared out by how much text there is.
function widthsOf(rows: readonly Row[], said: readonly (number | { readonly percent: number } | undefined)[], total: number, wanted: number | undefined, room: number, isWords: boolean): { readonly widths: number[]; readonly isSaid: boolean } {
  const whole = wanted ?? room, widths: (number | undefined)[] = Array.from({ length: total }, (_, i) => { const own = said[i]; return own === undefined ? undefined : typeof own === 'number' ? own : own.percent * whole; });
  const cells = rows.flatMap((row) => row.cells).sort((a, b) => a.span - b.span);
  for (const { styled, from, span } of cells) {
    const own = widthOf(styled.own), points = own === undefined ? undefined : typeof own === 'number' ? own + (isWords || styled.own['box-sizing'] === 'border-box' ? 0 : inside(styled.own)) : own.percent * whole;
    if (points === undefined) continue;
    const open = Array.from({ length: span }, (_, i) => from + i).filter((i) => widths[i] === undefined), known = widths.slice(from, from + span).reduce<number>((sum, each) => sum + (each ?? 0), 0);
    for (const i of open) widths[i] = Math.max(NARROWEST, (points - known) / open.length);
    if (span === 1 && !open.length && !said[from]) widths[from] = Math.max(widths[from]!, points);
  }
  const isSaid = widths.some((width) => width !== undefined), open = widths.flatMap((width, i) => (width === undefined ? [i] : []));
  if (open.length) {
    const needs = open.map((i) => maxOf(rows.map(({ cells }) => { const cell = cells.find(({ from, span }) => span === 1 && from === i); return cell ? Math.min(60, letters(cell.styled.element)) : 0; }), 4));
    const known = widths.reduce<number>((sum, each) => sum + (each ?? 0), 0), sum = needs.reduce((all, each) => all + each, 0), left = Math.max(open.length * 24, Math.min(whole - known, wanted === undefined ? sum * 8 + open.length * 12 : Infinity));
    open.forEach((column, i) => { widths[column] = (left * needs[i]!) / sum; });
  }
  const sum = widths.reduce<number>((all, each) => all + each!, 0), scale = wanted !== undefined && sum > 0 ? wanted / sum : sum > room * 3 ? (room * 3) / sum : 1;
  return { widths: widths.map((width) => Math.max(1, Math.round(width! * scale * 20) / 20)), isSaid };
}
const inside = (own: Style): number => (cssLength(own['padding-left']) ?? 0) + (cssLength(own['padding-right']) ?? 0);
// Counted once: a table in a hundred others is asked for by each of them.
const lettersIn = new WeakMap<XmlElement, number>();
const letters = (element: XmlElement): number => {
  let sum = lettersIn.get(element);
  if (sum !== undefined) return sum;
  sum = 0;
  for (const node of element.children) sum += typeof node === 'string' ? node.replace(/\s+/g, ' ').trim().length : 'name' in node ? letters(node) : 0;
  lettersIn.set(element, sum);
  return sum;
};

// ---- what cells and rows look like ----

const SIDES = [['top', 'top'], ['bottom', 'bottom'], ['left', 'start'], ['right', 'end']] as const satisfies readonly (readonly [CssSide, keyof CellMargins])[];
const VERTICAL: Readonly<Record<string, CellProps['verticalAlign']>> = { top: 'top', middle: 'center', bottom: 'bottom', baseline: 'top' };
const DIRECTIONS: Readonly<Record<string, CellProps['direction']>> = { 'vertical-rl': 'down', 'tb-rl': 'down', 'vertical-lr': 'down', 'sideways-lr': 'up' };

function cellProps({ own, size }: Styled, row: Styled, width: number, isSaid: boolean): CellProps {
  const props: Mutable<CellProps> = {}, borders: Mutable<TableBorders> = {}, margins: Mutable<CellMargins> = {}, shading = groundOf(own, row.own, row.parent?.own ?? {});
  for (const [side, key] of SIDES) {
    const line = lineOf(own, side), space = cssLength(own[`padding-${side}`], { em: size });
    if (line) borders[key] = plainLine(line);
    if (space !== undefined) margins[key] = Math.round(space * 20) / 20;
  }
  const vertical = entryOf(VERTICAL, own['vertical-align'] ?? row.own['vertical-align'] ?? row.parent?.own['vertical-align'] ?? 'middle'), direction = own['mso-rotate'] === '90' ? 'up' : entryOf(DIRECTIONS, own['writing-mode'] ?? own['layout-flow'] ?? '');
  if (isSaid) props.width = Math.round(width * 20) / 20;
  if (Object.keys(borders).length) props.borders = borders;
  if (shading) props.shading = shading;
  if (Object.keys(margins).length) props.margins = margins;
  if (vertical && vertical !== 'top') props.verticalAlign = vertical;
  if (direction) props.direction = direction;
  if (own['white-space'] === 'nowrap') props.noWrap = true;
  return props;
}
const plainLine = ({ space: _, ...line }: BorderLine): BorderLine => line;

function rowProps({ styled: { own }, isHeader }: Row, last: { readonly from: number; readonly span: number } | undefined, before: number, total: number): RowProps {
  const height = cssLength(own.height), after = total - (last ? last.from + last.span : 1);
  return {
    ...(height && { height: { points: Math.round(height * 20) / 20, rule: own['mso-height-rule'] === 'exactly' ? 'exactly' : 'atLeast' } }), ...((isHeader || own['mso-yfti-firstrow'] === 'header') && { header: true }),
    ...(/^avoid/.test(own['page-break-inside'] ?? own['break-inside'] ?? '') && { cantSplit: true }), ...(before > 0 && last && { columnsBefore: before }), ...(after > 0 && { columnsAfter: after }),
  };
}

// The table's own lines, and with a `border` attribute those around every cell.
function tableLines({ element: { attributes }, own }: Styled): TableBorders | undefined {
  const borders: Mutable<TableBorders> = {}, width = attributes.border === undefined ? 0 : Number.parseInt(attributes.border, 10) || (attributes.border === '0' ? 0 : 1);
  for (const [side, key] of SIDES) { const line = lineOf(own, side); if (line) borders[key] = plainLine(line); }
  const [horizontal, vertical] = [own['mso-border-insideh'], own['mso-border-insidev']].map((text) => (text === undefined ? undefined : lineOf({ 'mso-border-alt': text }, 'top')));
  if (horizontal) borders.insideHorizontal = horizontal;
  if (vertical) borders.insideVertical = vertical;
  // Word has a `border` for browsers, and says its own.
  if (width > 0 && own['mso-border-alt'] === undefined && !horizontal) {
    const line: BorderLine = { style: 'single', width: width * 0.75, ...(borders.top?.color && { color: borders.top.color }) }, cell: BorderLine = { ...line, width: 0.75 };
    // Where lines meet, that of a cell is seen rather than none of the table's.
    for (const [, key] of SIDES) borders[key] = own['border-collapse'] === 'collapse' && borders[key]?.style === 'none' ? cell : borders[key] ?? line;
    borders.insideHorizontal ??= cell;
    borders.insideVertical ??= cell;
  }
  return Object.keys(borders).length ? borders : undefined;
}

const wordMargins = (text: string | undefined): CellMargins | undefined => { const sides = sidesOf(text); return sides && { top: sides.top, bottom: sides.bottom, start: sides.left, end: sides.right }; };

// By its margins, its `align`, or because it stands in something that moves its blocks aside.
function alignOf({ own, element: { attributes }, parent }: Styled, rtl: boolean): TableProps['align'] | undefined {
  const [left, right] = [own['margin-left'], own['margin-right']], align = attributes.align?.toLowerCase() ?? /^-(?:webkit|moz)-(center|right)$/.exec(parent?.style['text-align'] ?? '')?.[1];
  if ((left === 'auto' && right === 'auto') || align === 'center') return 'center';
  const side = align === 'right' || own.float === 'right' || (left === 'auto' && right !== undefined) ? 'right' : undefined;
  return side ? (rtl ? undefined : 'end') : undefined;
}

