// The box at the left of the bar: what is selected by its name, and what somebody writes there to go to it.
import type { SheetSelection } from '../../sheets/edit/selection.ts';
import { select, selected } from '../../sheets/edit/selection.ts';
import type { CellRange } from '../../sheets/grid.ts';
import type { Workbook } from '../../sheets/model.ts';
import { areaName, areaOf, bounds, parseArea, parseRange, rangeName, rangeOf, sameName } from '../../sheets/refs.ts';

export interface Named { readonly sheet: number; readonly ranges: readonly CellRange[] }

const named = ({ sheets }: Workbook, index: number, text: string): Named | undefined => {
  const area = parseArea(text.trim().replace(/^=/, ''));
  if (!area || area.sheet?.book || area.sheet?.last) return undefined;
  const name = area.sheet?.sheet, sheet = name === undefined ? index : sheets.findIndex((one) => sameName(one.name, name));
  return sheet < 0 ? undefined : { sheet, ranges: [rangeOf(area)] };
};

// B5, B2:C9 F1, Data!B5, A:A, the name of cells or of a table.
export function placeNamed(workbook: Workbook, index: number, text: string): Named | undefined {
  const all = text.includes('!') ? [] : text.trim().split(/[\s,;]+/).map(parseRange);
  if (all.length && all.every((range) => range !== undefined)) return { sheet: index, ranges: all };
  const place = named(workbook, index, text.trim());
  if (place) return place;
  const { names, sheets } = workbook, own = names.filter(({ name }) => sameName(name, text.trim())), { id } = sheets[index]!;
  const defined = own.find(({ sheet }) => sheet === id) ?? own.find(({ sheet }) => sheet === undefined);
  if (defined) return named(workbook, index, defined.formula);
  for (const [sheet, { tables = [] }] of sheets.entries()) {
    const range = parseRange(tables.find(({ name }) => sameName(name, text.trim()))?.range ?? '');
    if (range) return { sheet, ranges: [range] };
  }
  return undefined;
}

// The names that lead to cells, for the list.
export function namesToGoTo(workbook: Workbook, index: number): readonly { readonly name: string; readonly place: Named }[] {
  const { names, sheets } = workbook;
  const all = [
    ...names.filter(({ hidden, macro, sheet }) => !hidden && !macro && (sheet === undefined || sheet === sheets[index]!.id)).map(({ name, formula }) => ({ name, place: named(workbook, index, formula) })),
    ...sheets.flatMap(({ tables = [] }, sheet) => tables.map(({ name, range }) => ({ name, place: { sheet, ranges: [parseRange(range)].filter((one) => one !== undefined) } }))),
  ];
  return all.filter((one): one is typeof one & { place: Named } => (one.place?.ranges.length ?? 0) > 0).sort((a, b) => a.name.localeCompare(b.name));
}

// What the cells are called: by a name that was given to just them, or else by the active one of them.
export function nameOf(workbook: Workbook, selection: SheetSelection): string {
  const { index, sheet, ranges: [range, ...others] } = selected(workbook, selection);
  if (range && !others.length && workbook.names.length) {
    const area = areaName(areaOf(range, true, { sheet: sheet.name })), name = workbook.names.find(({ formula, hidden }) => !hidden && formula === area)?.name;
    if (name) return name;
  }
  const table = range && !others.length && sheet.tables?.find((one) => one.range === rangeName(range));
  return table ? table.name : rangeName(bounds([selected(workbook, select(index, selection.active)).ranges[0]!])!);
}
