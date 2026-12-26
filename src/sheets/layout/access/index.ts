// What a window shows of a sheet, as a tree for those who do not see it (core/access): a grid with the headings of its rows and
// columns, and what lies over the cells. Only what is in the window is there; how many rows there are is said, and each says
// which it is. An entry point of its own, for who does not ask for it need not load it.
//
//   layer.show(accessSheet(workbook, index, window, environment, { selection }), pixelsPerPoint);
//   layer.follow(field.element, { path: cellPath(index, row, column) });   // the field speaks for the active cell
import { ENGLISH, type AccessNode, type AccessWords } from '../../../core/access/index.ts';
import { plainParagraphs } from '../../../core/access/plain.ts';
import type { Path } from '../../../core/document/op.ts';
import type { MathWords } from '../../../core/math/speech/index.ts';
import type { Rect } from '../../../core/paint/scene.ts';
import type { CellRange } from '../../grid.ts';
import type { CellComment, Sheet, Workbook } from '../../model.ts';
import { cellName, columnName } from '../../refs.ts';
import { commentAt } from '../extras.ts';
import type { ChartSheetWindow } from '../chart-sheet.ts';
import { drawingsIn, drawingsRect } from '../drawings.ts';
import type { SheetEnvironment } from '../environment.ts';
import { MISTAKES, type Mistake } from '../mistakes.ts';
import type { SheetWindow } from '../panes.ts';
import { isWithin } from '../ranges.ts';
import { mergeAt } from '../merges.ts';
import { viewOf, type AreaView } from '../view.ts';
import { cellNode, commentId, type CellReader } from './cell.ts';
import { DrawingReader } from './drawings.ts';
import { headsOf } from './heads.ts';
import { columnsIn, extentOf, rowsIn, type Extent, type SeenLine } from './lines.ts';

export interface AccessSheetOptions {
  readonly words?: AccessWords;
  readonly mathWords?: MathWords;
  readonly mistakes?: Readonly<Record<Mistake, string>>; // what cells with a green corner may have wrong
  readonly selection?: readonly CellRange[];
  readonly comments?: boolean;             // false: the application shows them itself, as elements
}

// Where a cell is, for `AccessLayer.follow` and `trailTo`: of merged cells the first.
export const cellPath = (sheet: number, row: number, column: number): Path => ['sheets', sheet, 'grid', row, column];

const PLAIN: AccessSheetOptions = {};

export function accessSheet(workbook: Workbook, index: number, window: SheetWindow, environment: SheetEnvironment, options: AccessSheetOptions = PLAIN): AccessNode {
  const { words = ENGLISH } = options, { zoom, geometry, panes, cells } = window, sheet = workbook.sheets[index]!;
  const size = { width: cells.x + cells.width, height: cells.y + cells.height }, scaled = zoomed(zoom), box: Rect = { x: 0, y: 0, width: size.width / zoom, height: size.height / zoom };
  const reader = new DrawingReader(workbook, index, geometry, environment, options), { used } = sheet.grid, taken = new Set<unknown>();
  // A drawing that several panes show a part of is told of once, in the one that scrolls if that has any of it.
  const over = panes.toReversed().flatMap(({ rect, scroll }): AccessNode[] => {
    const area: Rect = { ...scroll, width: rect.width / zoom, height: rect.height / zoom }, own = drawingsIn(sheet, geometry, area).filter(({ item }) => !taken.has(item));
    for (const { item } of own) taken.add(item);
    const children = own.flatMap((placed) => reader.read(placed, area) ?? []);
    return children.length ? [{ role: 'group', box: { ...area, x: rect.x, y: rect.y }, ...scaled, cuts: true, children }] : [];
  });
  const { grid, comments } = new GridReader(workbook, index, window, environment, options).read();
  return {
    role: 'sheet', name: sheet.name, path: ['sheets', index], box: { x: 0, y: 0, ...size }, rtl: geometry.rtl,
    ...(used && { description: words.grid.used(cellName(used.top, used.left), cellName(used.bottom, used.right)) }),
    children: [
      { role: 'grid', path: ['grid'], box, ...scaled, rows: geometry.rows.count, columns: geometry.columns.count, children: grid }, ...over,
      ...(comments.length ? [{ role: 'comments', name: words.comments, unseen: true, children: comments } as const] : []),
    ],
  };
}

// A sheet that is a chart, in the window that it is painted in.
export function accessChartSheet(workbook: Workbook, index: number, window: ChartSheetWindow, environment: SheetEnvironment, options: AccessSheetOptions = PLAIN): AccessNode {
  const { rect, zoom } = window, sheet = workbook.sheets[index]!, area: Rect = { x: 0, y: 0, width: rect.width / zoom, height: rect.height / zoom };
  const reader = new DrawingReader(workbook, index, undefined, environment, options), children = drawingsRect(sheet, area).flatMap((placed) => reader.read(placed, area) ?? []);
  return {
    role: 'sheet', name: sheet.name, path: ['sheets', index], box: { x: 0, y: 0, width: rect.x + rect.width, height: rect.y + rect.height },
    children: [{ role: 'group', box: { ...area, x: rect.x, y: rect.y }, ...zoomed(zoom), children }],
  };
}

const zoomed = (zoom: number): Pick<AccessNode, 'turn'> => (zoom === 1 ? {} : { turn: [zoom, 0, 0, zoom] });

// ---- cells ----

class GridReader {
  readonly #workbook: Workbook;
  readonly #index: number;
  readonly #sheet: Sheet;
  readonly #window: SheetWindow;
  readonly #environment: SheetEnvironment;
  readonly #options: AccessSheetOptions;
  readonly #words: AccessWords;
  readonly #cells: CellReader;
  readonly #rows: readonly SeenLine[];
  readonly #columns: readonly SeenLine[];
  readonly #views = new Map<string, AreaView>();
  readonly #commented: { readonly comment: CellComment; readonly box: Rect }[] = [];

  constructor(workbook: Workbook, index: number, window: SheetWindow, environment: SheetEnvironment, options: AccessSheetOptions) {
    const { words = ENGLISH, mistakes = MISTAKES } = options, sheet = workbook.sheets[index]!;
    this.#workbook = workbook;
    this.#index = index;
    this.#sheet = sheet;
    this.#window = window;
    this.#environment = environment;
    this.#options = options;
    this.#words = words;
    this.#cells = { sheet, words, mistakes, heads: headsOf(sheet), rtl: window.geometry.rtl };
    this.#rows = rowsIn(window);
    this.#columns = columnsIn(window);
  }

  read(): { readonly grid: readonly AccessNode[]; readonly comments: readonly AccessNode[] } {
    const { zoom, cells, headings, geometry: { rtl } } = this.#window, width = (cells.x + cells.width) / zoom, sizes = { width: headings.width / zoom, height: headings.height / zoom };
    // Headings that are turned off are there all the same, for those who cannot see where a cell is.
    const letters: Rect = { x: 0, y: cells.y / zoom - sizes.height, width, height: sizes.height || 1 };
    const numbers = { x: rtl ? width : cells.x / zoom - sizes.width, width: sizes.width || 1 }, merged = new Set<CellRange>();
    const top: AccessNode = {
      role: 'row', box: letters, ...(!sizes.height && { unseen: true }), children: this.#columns.map(({ index, from, to }): AccessNode => {
        const title = this.#titleOf(index), name = columnName(index);
        return { role: 'columnHeader', column: index, box: { x: from, y: 0, width: to - from, height: letters.height }, ...(title && { name: this.#words.grid.column(name, title) }), children: [{ role: 'text', text: name }] };
      }),
    };
    const rows = this.#rows.map((row): AccessNode => {
      const height = row.to - row.from, box: Rect = { x: 0, y: row.from, width, height };
      const number: AccessNode = { role: 'rowHeader', box: { ...numbers, y: 0, height }, ...(!sizes.width && { unseen: true }), children: [{ role: 'text', text: String(row.index + 1) }] };
      return { role: 'row', row: row.index, box, children: [number, ...this.#columns.flatMap((column) => this.#cell(row, column, merged) ?? [])] };
    });
    return { grid: [top, ...rows], comments: this.#options.comments === false ? [] : this.#comments() };
  }

  // A column of a table whose headings have been scrolled away.
  #titleOf(column: number): string | undefined {
    const first = this.#rows.find(({ pane }) => pane === this.#window.panes.at(-1));
    return first && this.#cells.heads.titleOf(column, first.index);
  }

  #cell(row: SeenLine, column: SeenLine, merged: Set<CellRange>): AccessNode | undefined {
    const merge = mergeAt(this.#sheet, row.index, column.index), { geometry } = this.#window;
    if (merge && merged.has(merge)) return undefined;
    let down: Extent = row, across: Extent = column;
    if (merge) {
      merged.add(merge);
      down = extentOf(this.#rows, merge.top, merge.bottom, geometry, 'y');
      across = extentOf(this.#columns, merge.left, merge.right, geometry, 'x');
    }
    const r = merge?.top ?? row.index, c = merge?.left ?? column.index, view = this.#viewAt(row, column, r, c);
    const box: Rect = { x: across.from, y: down.from - row.from, width: across.to - across.from, height: down.to - down.from };
    const comment = commentAt(this.#sheet, r, c), selected = this.#options.selection?.some((range) => isWithin(range, r, c)) === true;
    if (comment) this.#commented.push({ comment, box: { x: box.x + box.width, y: row.from + box.y, width: 1, height: box.height } });
    return cellNode(this.#cells, view, view.at(r, c), {
      box, whole: { x: across.at, y: down.at - row.from, width: across.size, height: down.size }, ...(merge && { merge }), ...(selected && { selected }),
    });
  }

  // Conditional formats look at the cells of an area, so there is one for each pane, as for the painter.
  #viewAt({ pane: { cells: { top, bottom } } }: SeenLine, { pane: { cells: { left, right } } }: SeenLine, row: number, column: number): AreaView {
    const isOut = row < top || row > bottom || column < left || column > right; // the first of merged cells may be out of sight
    const area: CellRange = isOut ? { top: row, bottom: row, left: column, right: column } : { top, bottom, left, right }, key = `${area.top}:${area.left}:${area.bottom}:${area.right}`;
    let view = this.#views.get(key);
    if (!view) this.#views.set(key, (view = viewOf(this.#workbook, this.#index, area, this.#environment)));
    return view;
  }

  #comments(): AccessNode[] {
    const { comments = [] } = this.#sheet, words = this.#words;
    const node = (comment: CellComment, box?: Rect): AccessNode => {
      const { id, author = '', text, resolved, cell } = comment;
      return {
        role: 'comment', id: commentId(comment), name: words.comment(author, box ? cell : ''), ...(resolved && { description: words.resolved }), ...(box && { box, unseen: true }),
        children: [{ role: 'group', path: ['comments', comments.indexOf(comment), 'text'], children: plainParagraphs(text) }, ...comments.filter(({ parent }) => parent === id).map((answer) => node(answer))],
      };
    };
    return this.#commented.map(({ comment, box }) => node(comment, box));
  }
}
