// The places that a formula names while it is written, each in a color of its own, on the sheet and in the text.
import type { Rgba } from '../../core/color.ts';
import { rectPath, solid, type Scene } from '../../core/paint/scene.ts';
import { selected } from '../edit/selection.ts';
import { placesIn } from '../formula/typing.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import { rangeRect } from '../layout/geometry.ts';
import type { SheetWindow } from '../layout/panes.ts';
import type { Workbook } from '../model.ts';
import { areaName, intersection, parseArea, type Area, type Place } from '../refs.ts';
import { sheetOf, type WorkbookSelection } from './selection.ts';
import { isFormula } from './picking.ts';
import type { SheetInputOptions, SheetState } from './state.ts';

export interface WrittenPlace {
  readonly at: number;                     // in the text
  readonly end: number;
  readonly color: Rgba;                    // the same for the same place
  readonly areas: readonly (CellRange & { readonly sheet: number })[];
  readonly isPicked: boolean;              // the one that was pointed at last
  readonly written?: Area;                 // if it is written by its cells, and so can be dragged: not a name or a column of a table
}

const COLORS: readonly Rgba[] = [[46, 92, 207, 1], [200, 40, 50, 1], [122, 60, 185, 1], [20, 128, 70, 1], [200, 60, 140, 1], [190, 100, 10, 1], [10, 130, 150, 1]];

export function writtenPlaces(
  document: Workbook, selection: WorkbookSelection | undefined, { editing }: Pick<SheetState, 'editing'>, { calculation, locale }: NonNullable<SheetInputOptions['context']>,
): readonly WrittenPlace[] {
  if (!editing || !selection || !('active' in selection) || !isFormula(editing.text)) return [];
  const { picked } = editing, { active: { row, column } } = selected(document, selection);
  const found = calculation ? placesIn(editing.text, { sheet: sheetOf(selection), row, column }, calculation, locale) : [];
  const places = found.map(({ at, end, areas, color }): WrittenPlace => {
    const written = areas.length === 1 ? parseArea(editing.text.slice(at, end)) : undefined;
    return { at, end, areas, color: COLORS[color % COLORS.length]!, isPicked: at === picked?.at, ...(written && { written }) };
  });
  if (!picked || places.some(({ isPicked }) => isPicked) || !document.sheets[sheetOf(picked.cells)]) return places;
  return [...places, { at: picked.at, end: picked.end, areas: [{ ...selected(document, picked.cells).ranges.at(-1)!, sheet: sheetOf(picked.cells) }], color: COLORS[0]!, isPicked: true }];
}

// Around their cells, on the sheet that is looked at.
export function paintPlaces(places: readonly WrittenPlace[], index: number, { geometry, zoom, panes }: SheetWindow): Scene {
  const first = (side: 'top' | 'left'): number => Math.max(0, Math.min(...panes.map(({ cells }) => cells[side])) - 1);
  const last = (side: 'bottom' | 'right'): number => Math.max(...panes.map(({ cells }) => cells[side])) + 1;
  // Lines that are millions of points long are cut where nobody sees it.
  const seen: CellRange = { top: first('top'), left: first('left'), bottom: last('bottom'), right: last('right') };
  return places.flatMap(({ areas, color, isPicked, written }) => areas.flatMap((area) => {
    const range = area.sheet === index ? intersection(area, seen) : undefined;
    if (!range) return [];
    const [red, green, blue] = color, width = 1.5 / zoom, box = rangeRect(geometry, range), size = 4 / zoom;
    const corners = [box.x, box.x + box.width].flatMap((x) => [box.y, box.y + box.height].map((y) => ({ x: x - size / 2, y: y - size / 2, width: size, height: size })));
    return [{
      type: 'path', path: rectPath(box), fill: solid([red, green, blue, 0.1]),
      stroke: { paint: solid(color), width, ...(isPicked && { dash: [3 * width, 2 * width] }) },
    } as const, ...(written ? corners.map((corner) => ({ type: 'path', path: rectPath(corner), fill: solid(color) } as const)) : [])];
  }));
}

// ---- dragged ----

// A place that is taken by an edge, to have it elsewhere, or by a corner, to make it larger or smaller.
export interface Taken {
  readonly place: WrittenPlace;
  readonly range: CellRange;
  readonly stays?: Place;                  // the cell at the other corner
  readonly leans?: 'nwse' | 'nesw';        // which way from there to here
}

export function takenAt(places: readonly WrittenPlace[], index: number, { geometry, zoom }: SheetWindow, x: number, y: number, near = 3): Taken | undefined {
  const reach = near / zoom, side = (at: number, low: number, high: number): number => (Math.abs(at - high) <= reach ? 1 : Math.abs(at - low) <= reach ? -1 : 0);
  for (const place of places.toReversed()) { // the last ones are over the others
    const [range] = place.areas;
    if (!place.written || range?.sheet !== index) continue;
    const box = rangeRect(geometry, range), right = box.x + box.width, bottom = box.y + box.height;
    if (x < box.x - reach || x > right + reach || y < box.y - reach || y > bottom + reach) continue;
    const across = side(x, box.x, right), down = side(y, box.y, bottom);
    if (across && down) {
      const stays = { row: down > 0 ? range.top : range.bottom, column: (across > 0) !== (geometry.rtl === true) ? range.left : range.right };
      return { place, range, stays, leans: across === down ? 'nwse' : 'nesw' };
    }
    if (across || down) return { place, range };
  }
  return undefined;
}

// Where it is once the pointer has gone from one cell to another, and how it is written then: with the same $ signs.
export function draggedTo({ place: { written }, range, stays }: Taken, from: Place, to: Place): { readonly range: CellRange; readonly name: string } {
  const { whole, sheet, from: first, to: last = first } = written!;
  const along = (low: number, high: number, other: number | undefined, begun: number, now: number, limit: number): readonly [number, number] => {
    if (other !== undefined) return [Math.min(other, now), Math.max(other, now)];
    const by = Math.max(-low, Math.min(limit - 1 - high, now - begun));
    return [low + by, high + by];
  };
  const { top: above, bottom: below, left: before, right: behind } = range;
  const [top, bottom] = whole === 'columns' ? [above, below] : along(above, below, stays?.row, from.row, to.row, MAX_ROWS);
  const [left, right] = whole === 'rows' ? [before, behind] : along(before, behind, stays?.column, from.column, to.column, MAX_COLUMNS);
  const name = areaName({
    ...(sheet && { sheet }), ...(whole && { whole }), from: { ...first, row: top, column: left },
    ...((whole || top !== bottom || left !== right) && { to: { ...last, row: bottom, column: right } }),
  });
  return { range: { top, bottom, left, right }, name };
}
