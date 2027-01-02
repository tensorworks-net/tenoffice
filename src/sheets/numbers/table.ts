// One table of Numbers as a sheet: values, formulas, and what cells look like.
import { resolveColor, toHex, type Color } from '../../core/color.ts';
import type { Message } from '../../core/iwa/message.ts';
import type { Reading } from '../../core/iwa/reading.ts';
import type { Allowance } from '../../core/limits.ts';
import { storyText } from '../../core/iwa/shape-text.ts';
import { ALIGNMENTS, ANCHORS, characterOf, fillOf, lineOf, paddingOf } from '../../core/iwa/style.ts';
import { FORMAT, kindOf, type ValueFormat } from '../../core/iwa/format.ts';
import type { Header, IwaTable, TableCell } from '../../core/iwa/table.ts';
import { CELL, TableLook, type TablePart } from '../../core/iwa/table-look.ts';
import type { Fill } from '../../core/drawing/model.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { plainText, richText } from '../../core/text/text.ts';
import type { NewSheet } from '../create.ts';
import { internFormat } from '../format.ts';
import { GridBuilder } from '../grid.ts';
import type { Cell, CellBorder, CellComment, CellFill, CellFont, CellFormat, CellValue, SheetView, Validation } from '../model.ts';
import { cellName, rangeName } from '../refs.ts';
import { widthOfPoints } from '../widths.ts';
import { formulaText, tableIdOf, type FormulaTable } from './formula.ts';
import { codeOf } from './format.ts';
import { conditionsOf, Places } from './rules.ts';

type Known = ReadonlyMap<string, FormulaTable>;
const EPOCH = 36_892, DAY = 86_400;        // 1 January 2001 as a serial number
const MOST_EMPTY = 100_000;                // cells without a value that are written for the lines around them
const SIDES = ['left', 'right', 'top', 'bottom'] as const;

export function sheetOf(reading: Reading, table: IwaTable, known: Known, room: Allowance): Omit<NewSheet, 'name'> {
  const grid = new GridBuilder(room), looks = new CellLooks(reading, table), comments: CellComment[] = [], menus = new Places<string>(), rules = new Places<number>(), cells = new Map<number, true>(), { merges } = table;
  const spans = new Map(merges.map(({ row, column, rows, columns }) => [`${row} ${column}`, [rows, columns] as const])), isSmall = table.rows * table.columns <= MOST_EMPTY;
  // A formula is used in the table that it is in, whose places need no name.
  const own = known.get(ownId(table)), here = own && { ...own, sheet: '' }, tableOf = (id: string | undefined): FormulaTable | undefined => (id === undefined ? here : own && known.get(id) === own ? here : known.get(id));
  for (const cell of table.cells()) {
    const { row, column } = cell, format = looks.of(row, column, cell, spans.get(`${row} ${column}`)), value = valueOf(reading, table, cell), code = table.entry('formula', cell.formula)?.message(5);
    const formula = code && formulaText(code, { row, column, tableOf });
    if (value !== undefined || formula !== undefined || format) grid.cell(row, column, { ...(value !== undefined && { value }), ...(formula !== undefined && { formula }), ...(format && { format }) } satisfies Cell);
    if (isSmall) cells.set(row * table.columns + column, true);
    comments.push(...commentsOf(reading, table.entry('comment', cell.comment)?.reference(10), cellName(row, column), comments.length));
    const choices = table.choices(cell)?.filter((choice) => choice?.trim());
    if (choices?.length) menus.add(JSON.stringify(choices), cell);
    if (cell.condition !== undefined) rules.add(cell.condition, cell);
  }
  if (isSmall) for (let row = 0; row < table.rows; row++) for (let column = 0; column < table.columns; column++) {
    const format = cells.has(row * table.columns + column) ? undefined : looks.of(row, column, undefined, spans.get(`${row} ${column}`));
    if (format) grid.cell(row, column, { format });
  }
  for (const [at, { size, hidden }] of table.columnHeaders) if (at < table.columns) grid.columns(at, 1, { ...(size && { width: widthOfPoints(size), custom: true }), ...(hidden && { hidden }) });
  for (const [at, { size, hidden }] of table.rowHeaders) if (at < table.rows) grid.rows(at, 1, { ...(size && { height: size, custom: true }), ...(hidden && { hidden }) });

  const isFrozen = (field: number): boolean => table.model.flag(field) ?? true, view: SheetView = {
    gridLines: false, ...(table.headerRows && isFrozen(12) && { frozenRows: table.headerRows }), ...(table.headerColumns && isFrozen(13) && { frozenColumns: table.headerColumns }),
  };
  const validations = [...menus].flatMap(([key, ranges]): Validation[] => {
    const list = (JSON.parse(key) as string[]).map((item) => (/[",]/.test(item) ? `"${item.replaceAll('"', '""')}"` : item)).join(',');
    return list.length > 255 ? [] : [{ ranges, type: 'list', formulas: [`"${list.replaceAll('"', '""')}"`], allowBlank: true }];
  });
  const conditions = conditionsOf(reading, table, rules, tableOf);
  return {
    grid: grid.build(), view, defaults: { rowHeight: table.defaultHeight, columnWidth: widthOfPoints(table.defaultWidth) },
    ...(merges.length && { merges: merges.map(({ row, column, rows, columns }) => rangeName({ top: row, left: column, bottom: row + rows - 1, right: column + columns - 1 })) }),
    ...(comments.length && { comments }), ...(conditions.length && { conditions }), ...(validations.length && { validations }),
  };
}
const ownId = (table: IwaTable): string => tableIdOf(table.model.text(1) ?? '');

function valueOf(reading: Reading, table: IwaTable, cell: TableCell): CellValue | undefined {
  const { kind, number } = cell;
  if (kind === 'text') return table.textOf(cell);
  const chosen = table.chosen(cell);
  if (chosen !== undefined) return chosen || undefined;
  if (kind === 'rich') {
    const storage = table.storageOf(cell), text = storage && storyText(reading, storage);
    if (!text) return undefined;
    // Only if there is something in it that is not of the whole cell.
    const looks = new Set(text.blocks.flatMap((block) => ('content' in block && Array.isArray(block.content) ? block.content.map(({ props }: { readonly props: CharacterProps }) => JSON.stringify(props)) : [])));
    return looks.size > 1 ? text : plainText(text);
  }
  if (kind === 'error') return { error: '#VALUE!' };
  if (number === undefined) return undefined;
  return kind === 'boolean' ? number !== 0 : kind === 'date' ? number / DAY + EPOCH : kind === 'duration' ? number / DAY : number;
}

function commentsOf({ file }: Reading, id: number | undefined, cell: string, count: number): CellComment[] {
  const first = file.get(id);
  if (!first) return [];
  return [first, ...first.references(4).flatMap((reply) => file.get(reply) ?? [])].map((comment, i): CellComment => {
    const author = file.get(comment.reference(3))?.text(1), seconds = comment.message(2)?.float(1), date = seconds === undefined ? undefined : new Date((EPOCH - 25_569) * DAY * 1000 + seconds * 1000);
    return {
      id: `c${count + i + 1}`, cell, text: richText((comment.text(1) ?? '').trimEnd()), threaded: true, ...(author && { author }), ...(date && !Number.isNaN(date.getTime()) && { date: date.toISOString() }), ...(i && { parent: `c${count + 1}` }),
    };
  });
}

// ---- looks ----

// Cells that have the same styles, format and lines have the same look, which is made once.
class CellLooks {
  readonly #reading: Reading;
  readonly #table: IwaTable;
  readonly #look: TableLook;
  readonly #made = new Map<string, CellFormat | undefined>();
  readonly #numbers = new Map<Message, number>();
  readonly #heights: ReadonlyMap<number, Header>;

  constructor(reading: Reading, table: IwaTable) { [this.#reading, this.#table, this.#look] = [reading, table, new TableLook(table, reading.styles)]; this.#heights = table.rowHeaders; }

  #numberOf(message: Message | undefined): number {
    if (!message) return 0;
    let number = this.#numbers.get(message);
    if (number === undefined) this.#numbers.set(message, (number = this.#numbers.size + 1));
    return number;
  }

  of(row: number, column: number, cell: TableCell | undefined, [rows, columns]: readonly [number, number] = [1, 1]): CellFormat | undefined {
    const part = this.#look.partOf(row, column), format = cell && this.#reading.formatOf(this.#table.formatOf(cell)), number = cell && codeOf(cell, format), isBox = cell?.kind === 'boolean' && kindOf(format?.format) === FORMAT.checkbox;
    const edges = this.#look.edges(row, column, rows, columns), fill = this.#look.fill(cell, row, part), height = rows > 1 ? Infinity : this.#heights.get(row)?.size ?? this.#table.defaultHeight;
    const key = [part, cell?.cellStyle, cell?.textStyle, number, isBox, height, this.#numberOf(fill), ...SIDES.map((side) => this.#numberOf(edges[side]))].join('|');
    if (this.#made.has(key)) return this.#made.get(key);
    const made = this.#make(part, cell, number, isBox, fill, edges, height);
    this.#made.set(key, made);
    return made;
  }

  #make(part: TablePart, cell: TableCell | undefined, number: string | undefined, isBox: boolean, colors: Message | undefined, edges: ReturnType<TableLook['edges']>, height: number): CellFormat | undefined {
    const { styles, pictureOf } = this.#reading, look = this.#look.cellStyle(cell, part), style = this.#look.textStyle(cell, part), paragraph = styles.look(style, 12);
    const horizontal = ALIGNMENTS[paragraph.number(1) ?? 4], vertical = ANCHORS[look.number(CELL.anchor) ?? 0], fill = cellFill(fillOf(colors, pictureOf)), font = fontOf(characterOf(styles.look(style, 11)));
    const borders = Object.fromEntries(SIDES.flatMap((side) => { const border = borderOf(edges[side]); return border ? [[side, border]] : []; })), { insetLeft, insetTop, insetBottom } = paddingOf(look.message(CELL.padding)), indent = (paragraph.float(11) ?? 0) > 6 ? Math.round(paragraph.float(11)! / 9) : 0;
    // Cells have no room above their text here. In a row that is just high enough for a line it is the same as if it stood in the middle.
    const isOneLine = height < insetTop + insetBottom + 2 * 1.2 * (font.size ?? 10);
    return internFormat({
      ...(number && number !== 'General' && { number }), font, ...(fill && { fill }), ...(Object.keys(borders).length && { borders }), ...(isBox && { checkbox: true }),
      align: { ...(horizontal && horizontal !== 'start' && { horizontal }), vertical: isOneLine ? 'center' : vertical ?? 'top', ...(look.flag(CELL.wrap) && { wrap: true }), ...(indent && { indent }), ...(insetLeft && { padding: insetLeft }) },
    });
  }
}

function fontOf({ font, size, bold, italic, underline, strike, color, script }: CharacterProps): CellFont {
  return {
    ...(font && { font }), ...(size && { size }), ...(bold && { bold }), ...(italic && { italic }), ...(underline && underline !== 'none' && { underline }), ...(strike && strike !== 'none' && { strike }), ...(color && { color }),
    ...(script && script !== 'normal' && { script }),
  };
}
function cellFill(fill: Fill | undefined): CellFill | undefined {
  if (fill?.type === 'solid') return { type: 'pattern', pattern: 'solid', color: fill.color };
  return fill?.type === 'gradient' ? { type: 'gradient', stops: fill.stops, ...(fill.angle !== undefined && { angle: fill.angle }) } : undefined;
}
function borderOf(stroke: Message | undefined): CellBorder | undefined {
  const line = lineOf(stroke), width = line?.width ?? 1, color = line?.fill?.type === 'solid' ? line.fill.color : undefined;
  if (!color) return undefined;
  const dash = Array.isArray(line!.dash) ? (Number(line!.dash[0]) < 1.5 ? 'dotted' : width > 1 ? 'mediumDashed' : 'dashed') : undefined;
  return { style: dash ?? (width > 2 ? 'thick' : width > 1.1 ? 'medium' : 'thin'), color: width < THIN ? paler(color, width / THIN) : color };
}
// A line that is thinner than any here looks as if its color were paler.
const THIN = 0.75;
const paler = (color: Color, part: number): Color => {
  const [r, g, b] = resolveColor(color, {}).slice(0, 3).map((value) => 255 - (255 - value) * part) as [number, number, number];
  return { rgb: toHex([r, g, b, 1]) };
};
