// Paints the cells of an area, in the coordinates of the sheet: fills, the lines of the grid, borders, text and what else
// cells show. Only what is asked for is looked at, and what reaches into it from beside it: text that goes on over empty
// cells, merged cells, slanted ones. A scene may draw a little outside of its area; whoever shows it cuts that off.
import { resolveColor } from '../../core/color.ts';
import { sizeOf } from '../../core/drawing/edit/media.ts';
import { entryOf } from '../../core/entries.ts';
import { type Item, type Paint, type Rect, rectPath, type Scene, solid, type Tag } from '../../core/paint/scene.ts';
import { formatOf } from '../format.ts';
import type { CellRange } from '../grid.ts';
import type { PageSetup, Sheet, Workbook } from '../model.ts';
import { type Edges, edgesOf, gridPath, Lines } from './borders.ts';
import { paintCellBorders } from './cell-borders.ts';
import { paintFills } from './cell-fills.ts';
import { paintCellPicture } from './cell-pictures.ts';
import { CellTexts } from './cell-texts.ts';
import { cellsOf, type SheetEnvironment } from './environment.ts';
import { buttonAt, commentAt } from './extras.ts';
import type { Point } from './frame.ts';
import { geometryOf, type SheetGeometry } from './geometry.ts';
import { paintBar, paintCheckbox, paintCommentMark, paintFilterButton, paintIcon, paintMistakeMark } from './marks.ts';
import { type Look, looksOf } from './look.ts';
import { CellMatrix, withLeaning } from './matrix.ts';
import { mistakeAt } from './mistakes.ts';
import { PIXEL } from './sizes.ts';
import { paintSparkline, sparklineAt } from './sparklines.ts';
import { type CellView, viewOf } from './view.ts';

export interface PaintOptions {
  readonly pixel?: number;                 // the size in points of a pixel on the screen, zoom included. 0: on paper, where lines go where they are
  readonly gridLines?: boolean;            // absent: as the sheet says
  readonly marks?: boolean;                // what only the screen has: filter buttons, corners of notes and mistakes. Default true
  readonly editing?: { readonly row: number; readonly column: number }; // its text is not painted: the editor is there
  readonly errors?: PageSetup['errors'];
  readonly origin?: Point;                 // the place of the sheet that is 0, 0 in the scene. Absent: its beginning
  readonly plain?: boolean;                // black on white, without fills
  readonly within?: Rect;                  // where all ends but the lines, which are whole on its edge too: on paper there is nothing beside it
  readonly tags?: CellTags;
}

// What rows and cells are in the structure of a document, where that is wanted: on paper. It costs a group for each.
export interface CellTags {
  readonly row: (row: number) => Tag;
  readonly cell: (row: number, column: number, merge: CellRange | undefined) => Tag;
}
const BESIDE: Tag = { role: 'Artifact' };

const GRID: Paint = solid([212, 212, 212, 1]), PRINTED_GRID: Paint = solid([0, 0, 0, 1]), WHITE: Paint = solid([255, 255, 255, 1]);
const ERRORS: Readonly<Record<string, string>> = { blank: '', dash: '--', NA: '#N/A' };
const AUTOMATIC = 64;                      // the number of the color that is up to Excel

export function paintCells(
  workbook: Workbook, index: number, area: CellRange, environment: SheetEnvironment, options: PaintOptions = {},
  geometry: SheetGeometry = geometryOf(workbook, workbook.sheets[index]!, environment.fonts),
): Scene {
  const sheet = workbook.sheets[index]!, { pixel = PIXEL, marks = true, editing, errors = 'displayed', plain = false, within, tags } = options;
  const { resolved } = looksOf(workbook, environment.fonts);
  const rotationOf = (row: number, column: number): Look['rotation'] => {
    const format = formatOf(sheet, row, column);
    return (format && resolved(format).align?.rotation) ?? 0;
  };
  const all = withLeaning(geometry, area, rotationOf);
  const cells = new CellMatrix(geometry, all, { pixel, origin: options.origin }, (area) => viewOf(workbook, index, area, environment), ERRORS[errors]);
  const { rows, columns, view: { looks } } = cells;
  if (!rows.length || !columns.length) return [];
  const texts = new CellTexts(cells, sheet.grid, environment.paper?.printer);
  const geometryAt = (sheet: number): SheetGeometry => geometryOf(workbook, workbook.sheets[sheet]!, environment.fonts);
  const images = environment.images ?? ((id: string) => sizeOf(entryOf(workbook.media, id)));
  const source = cellsOf(workbook, environment), behind: Item[] = [], above: Item[] = [], lines = new Lines(pixel);

  const draw = (r: number, cell: CellView, own: Rect, merge?: CellRange): void => {
    const { row, column, value, picture, look, conditions } = cell, { diagonalUp, diagonalDown } = look.borders ?? {}, { x, y, width, height } = own;
    if (diagonalUp) lines.add(diagonalUp, ['M', x, y + height], ['L', x + width, y]);
    if (diagonalDown) lines.add(diagonalDown, ['M', x, y], ['L', x + width, y + height]);
    if (conditions?.bar) behind.push(...paintBar(conditions.bar, own, looks));
    const sparkline = sparklineAt(sheet.sparklines, row, column);
    if (sparkline) texts.scene.push(...paintSparkline(sparkline, own, { workbook, sheet: index, cells: source, geometry: geometryAt }, looks));
    if (picture) texts.scene.push(...paintCellPicture(picture, own, look, images(picture.media)));
    else if (look.format.checkbox && typeof value === 'boolean') texts.scene.push(...paintCheckbox(own, look, value));
    else if (value !== undefined || conditions?.icon) {
      const box = merge ? own : texts.boxAcross(r, cell, own);
      if (conditions?.icon) behind.push(...paintIcon(conditions.icon, box, look, looks, conditions.hidesValue === true));
      if (!conditions?.hidesValue && !(editing?.row === row && editing.column === column)) texts.draw(r, cell, box, merge);
    }
    if (marks) above.push(...marksOf(sheet, cell, own, geometry.rtl, source.value(index, row, column)));
  };
  // Puts what was drawn since then into a group of its own.
  const tag = (from: number, own: Tag): void => { texts.scene.push({ type: 'group', tag: own, items: texts.scene.splice(from) }); };
  const done = new Set<CellRange>();
  for (let r = 0; r < rows.length; r++) {
    const rowFrom = texts.scene.length;
    for (let c = 0; c < columns.length; c++) {
      const merge = cells.mergeAt(r, c), cellFrom = texts.scene.length;
      if (merge && done.has(merge)) continue;
      if (merge) done.add(merge);
      const cell = merge ? cells.origin(merge) : cells.at(r, c)!;
      draw(r, cell, merge ? cells.frame.rect(merge) : cells.box(r, c), merge);
      if (tags) tag(cellFrom, tags.cell(cell.row, cell.column, merge));
    }
    const besideFrom = texts.scene.length;
    texts.drawFromBeside(r, false);
    texts.drawFromBeside(r, true);
    if (tags && texts.scene.length > besideFrom) tag(besideFrom, BESIDE);
    if (tags) tag(rowFrom, tags.row(rows[r]!.index));
  }

  const edges = paintCellBorders(cells, lines, !!within && environment.paper?.printer !== undefined);
  const grid = options.gridLines ?? sheet.view?.gridLines !== false ? paintGrid(sheet, cells, edges, texts, plain) : [];
  const ink = (scene: Scene): Scene => (plain ? blackened(scene) : scene);
  const cut = (scene: Scene): Scene => (within && scene.length ? [{ type: 'group', items: scene, clip: rectPath(within) }] : scene);
  return [...cut(plain ? [] : paintFills(cells)), ...grid, ...cut(behind), ...ink(lines.scene()), ...cut(ink(texts.scene)), ...above];
}

function marksOf(sheet: Sheet, { row, column, look, picture }: CellView, box: Rect, rtl: boolean, value: CellView['value']): Scene {
  const button = buttonAt(sheet, row, column, look.format.pivotButton), comment = commentAt(sheet, row, column);
  return [
    ...(button ? paintFilterButton(box, button, rtl) : []), ...(comment ? paintCommentMark(box, comment.threaded === true, rtl) : []),
    ...(!picture && mistakeAt(sheet, row, column, value) ? paintMistakeMark(box, rtl) : []),
  ];
}

// Its lines are not seen around cells that are filled, where there is a border, within merged cells and under text.
function paintGrid({ view = {} }: Sheet, cells: CellMatrix, { vertical, horizontal }: Edges, texts: CellTexts, plain: boolean): Scene {
  const { frame: { pixel }, rows, columns, view: { looks } } = cells;
  const isFilled = (r: number, c: number): boolean => !plain && cells.look(r, c)?.fill !== undefined;
  const path = gridPath(edgesOf(columns), edgesOf(rows), pixel, {
    vertical: (r, c) => vertical(r, c) !== undefined || texts.crosses(r, c) || cells.together(r, c - 1, r, c) || isFilled(r, c - 1) || isFilled(r, c),
    horizontal: (r, c) => horizontal(r, c) !== undefined || cells.together(r - 1, c, r, c) || isFilled(r - 1, c) || isFilled(r, c),
  });
  const { gridColor = AUTOMATIC } = view;
  const paint = !pixel ? PRINTED_GRID : gridColor === AUTOMATIC ? GRID : solid(resolveColor({ indexed: gridColor }, looks.colors));
  return path.length ? [{ type: 'path', path, stroke: { paint, width: pixel || PIXEL / 4 } }] : [];
}

// ---- black and white ----

const BLACK: Paint = solid([0, 0, 0, 1]);
const isWhite = (paint: Paint): boolean => paint === WHITE || (paint.type === 'solid' && paint.color.slice(0, 3).every((part) => part === 255));

export const blackened = (scene: Scene): Scene => scene.map((item): Item => {
  if (item.type === 'group') return { ...item, items: blackened(item.items) };
  if (item.type === 'image') return { ...item, filters: [...(item.filters ?? []), { type: 'grayscale' }] };
  const { fill, stroke } = item;
  return { ...item, ...(fill && { fill: item.type === 'path' && isWhite(fill) ? fill : BLACK }), ...(stroke && { stroke: { ...stroke, paint: BLACK } }) };
});
