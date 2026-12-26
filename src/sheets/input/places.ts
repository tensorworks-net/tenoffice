// The places that a formula names while it is written, each in a color of its own, on the sheet and in the text.
import type { Rgba } from '../../core/color.ts';
import { rectPath, solid, type Scene } from '../../core/paint/scene.ts';
import { selected } from '../edit/selection.ts';
import { placesIn } from '../formula/typing.ts';
import type { CellRange } from '../grid.ts';
import { rangeRect } from '../layout/geometry.ts';
import type { SheetWindow } from '../layout/panes.ts';
import type { Workbook } from '../model.ts';
import { intersection } from '../refs.ts';
import { sheetOf, type WorkbookSelection } from './selection.ts';
import { isFormula } from './picking.ts';
import type { SheetInputOptions, SheetState } from './state.ts';

export interface WrittenPlace {
  readonly at: number;                     // in the text
  readonly end: number;
  readonly color: Rgba;                    // the same for the same place
  readonly areas: readonly (CellRange & { readonly sheet: number })[];
  readonly isPicked: boolean;              // the one that was pointed at last
}

const COLORS: readonly Rgba[] = [[46, 92, 207, 1], [200, 40, 50, 1], [122, 60, 185, 1], [20, 128, 70, 1], [200, 60, 140, 1], [190, 100, 10, 1], [10, 130, 150, 1]];

export function writtenPlaces(
  document: Workbook, selection: WorkbookSelection | undefined, { editing }: Pick<SheetState, 'editing'>, { calculation, locale }: NonNullable<SheetInputOptions['context']>,
): readonly WrittenPlace[] {
  if (!editing || !selection || !('active' in selection) || !isFormula(editing.text)) return [];
  const { picked } = editing, { active: { row, column } } = selected(document, selection);
  const found = calculation ? placesIn(editing.text, { sheet: sheetOf(selection), row, column }, calculation, locale) : [];
  const places = found.map(({ at, end, areas, color }): WrittenPlace => ({ at, end, areas, color: COLORS[color % COLORS.length]!, isPicked: at === picked?.at }));
  if (!picked || places.some(({ isPicked }) => isPicked) || !document.sheets[sheetOf(picked.cells)]) return places;
  return [...places, { at: picked.at, end: picked.end, areas: [{ ...selected(document, picked.cells).ranges.at(-1)!, sheet: sheetOf(picked.cells) }], color: COLORS[0]!, isPicked: true }];
}

// Around their cells, on the sheet that is looked at.
export function paintPlaces(places: readonly WrittenPlace[], index: number, { geometry, zoom, panes }: SheetWindow): Scene {
  const first = (side: 'top' | 'left'): number => Math.max(0, Math.min(...panes.map(({ cells }) => cells[side])) - 1);
  const last = (side: 'bottom' | 'right'): number => Math.max(...panes.map(({ cells }) => cells[side])) + 1;
  // Lines that are millions of points long are cut where nobody sees it.
  const seen: CellRange = { top: first('top'), left: first('left'), bottom: last('bottom'), right: last('right') };
  return places.flatMap(({ areas, color, isPicked }) => areas.flatMap((area) => {
    const range = area.sheet === index ? intersection(area, seen) : undefined;
    if (!range) return [];
    const [red, green, blue] = color, width = 1.5 / zoom;
    return [{
      type: 'path', path: rectPath(rangeRect(geometry, range)), fill: solid([red, green, blue, 0.1]),
      stroke: { paint: solid(color), width, ...(isPicked && { dash: [3 * width, 2 * width] }) },
    } as const];
  }));
}
