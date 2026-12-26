// Where the values of a chart are: Numbers keeps formulas for the values of each series, for the names of the rows and for those of the columns.
import type { ChartPlaces } from '../../core/iwa/chart.ts';
import type { IwaPackage } from '../../core/iwa/archive.ts';
import type { Message } from '../../core/iwa/message.ts';
import { areaName, areaOf, parseArea, rangeOf } from '../refs.ts';
import type { CellRange } from '../grid.ts';
import { formulaText, type FormulaTable } from './formula.ts';

const BODY = 10000, MEDIATOR = 12006, WRAPPED = /^[\w.]+\((.*)\)$/;

export function chartPlaces(file: IwaPackage, chart: Message, known: ReadonlyMap<string, FormulaTable>): ChartPlaces | undefined {
  const formulas = file.get(chart.message(BODY)?.reference(8), MEDIATOR)?.message(3);
  if (!formulas) return undefined;
  const context = { row: 0, column: 0, tableOf: (id: string | undefined) => (id === undefined ? undefined : known.get(id)) };
  // They stand in a function that only charts have.
  const places = (field: number): (string | undefined)[] => formulas.messages(field).map((formula) => {
    const text = formulaText(formula, context), inside = text && (WRAPPED.exec(text)?.[1] ?? text);
    return inside && parseArea(inside) ? fixed(inside) : undefined;
  });
  const values = places(1), [names, categories] = areRows(values) ? [places(3), places(4)] : [places(4), places(3)], [all, allValues, allNames] = [joined(categories), joined(values), joined(names)];
  return { values, names, ...(all && { categories: all }), ...(allValues && { allValues }), ...(allNames && { allNames }) };
}

// Whether every series is a row.
function areRows([first, second]: readonly (string | undefined)[]): boolean {
  const [a, b] = [first, second].map((place) => { const area = place === undefined ? undefined : parseArea(place); return area && rangeOf(area); });
  return a !== undefined && (b ? a.left === b.left && a.top !== b.top : a.right - a.left > a.bottom - a.top);
}

function fixed(place: string): string { const area = parseArea(place)!; return areaName(areaOf(rangeOf(area), true, area.sheet)); }

// Cells one after another, each a formula of its own, as the range that they are.
function joined(places: readonly (string | undefined)[]): string | undefined {
  let whole: CellRange | undefined, sheet: string | undefined;
  for (const place of places) {
    const area = place === undefined ? undefined : parseArea(place), range = area && rangeOf(area);
    if (!range || (sheet !== undefined && sheet !== area.sheet?.sheet)) return undefined;
    sheet ??= area.sheet?.sheet;
    if (!whole) whole = range;
    else if (range.left === whole.left && range.right === whole.right && range.top === whole.bottom + 1) whole = { ...whole, bottom: range.bottom };
    else if (range.top === whole.top && range.bottom === whole.bottom && range.left === whole.right + 1) whole = { ...whole, right: range.right };
    else return undefined;
  }
  return whole && areaName(areaOf(whole, true, sheet === undefined ? undefined : { sheet }));
}
