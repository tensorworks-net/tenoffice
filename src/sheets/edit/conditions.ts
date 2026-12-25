// Conditional formats and validations. People write their formulas for the active cell; in the workbook they are for the
// first of all cells they apply to.
import { applyAll, type Op } from '../../core/document/op.ts';
import { equal } from '../../core/equal.ts';
import { isError, Matrix } from '../formula/values.ts';
import type { CellRange } from '../grid.ts';
import type { ConditionalFormat, Scalar, Sheet, Validation, Workbook } from '../model.ts';
import { quoted } from '../csv/fields.ts';
import { bounds, intersection, parseRanges, rangesName } from '../refs.ts';
import { cutConditions, joined, rebased, setRanges } from './attached.ts';
import { readFormula } from './formulas.ts';
import {
  isIn, nothing, selected, usedPart, type EditContext, type Place, type SheetCommand, type SheetSelection,
} from './selection.ts';
import { textsIn } from './texts.ts';

type Locale = Pick<EditContext, 'locale'>;

// The value with its formulas read as typed, and written for another cell. Undefined if one cannot be read.
function forCell<T extends object>(workbook: Workbook, value: T, from: Place, to: Place, { locale }: Locale): T | undefined {
  try {
    const read = applyAll(
      value,
      formulasIn(value).map(({ path, text }) => ({
        path: path.slice(FAKE), set: readFormula(text.replace(/^\s*=/, ''), workbook, locale),
      })),
    );
    return moved(read, to.row - from.row, to.column - from.column);
  } catch {
    return undefined;
  }
}
// Formulas are found by where they are in a workbook.
const PATHS = { condition: ['sheets', 0, 'conditions', 0], validation: ['sheets', 0, 'validations', 0] }, FAKE = 4;
const pathFor = (value: object) => ('rule' in value ? PATHS.condition : PATHS.validation);
const formulasIn = (value: object) => [...textsIn(value, pathFor(value))].filter(({ kind }) => kind === 'relative');
const moved = <T extends object>(value: T, rows: number, columns: number): T => (rows || columns
  ? applyAll(value, rebased(value, pathFor(value), rows, columns).map((op) => ({ ...op, path: op.path.slice(FAKE) }) as Op))
  : value);

const firstOf = (ranges: readonly CellRange[]): Place => {
  const { top: row, left: column } = bounds(ranges)!;
  return { row, column };
};

// ---- conditional formats ----

export type NewCondition = Omit<ConditionalFormat, 'ranges' | 'priority'>;

// The new one goes before all others.
export function addCondition(workbook: Workbook, selection: SheetSelection, condition: NewCondition, locale: Locale = {}): SheetCommand {
  const { index, sheet, ranges, active } = selected(workbook, selection), all = joined(ranges);
  const made = forCell(workbook, { ...condition, ranges: rangesName(all), priority: 1 }, active, firstOf(all), locale);
  const { conditions = [] } = sheet;
  const inOrder = conditions.map((_, i) => i).sort((a, b) => conditions[a]!.priority - conditions[b]!.priority);
  if (!made) return nothing(selection);
  return {
    ops: [
      ...prioritized(index, conditions, inOrder, 2),
      { path: ['sheets', index, 'conditions'], at: conditions.length, remove: 0, insert: [made] },
    ],
    selection,
  };
}

// Numbers them in this order. From `first` on those that leave room for it keep the numbers they have.
function prioritized(index: number, conditions: readonly ConditionalFormat[], items: readonly number[], first = 1): Op[] {
  let least = first;
  return items.flatMap((item): Op[] => {
    const { priority } = conditions[item]!, now = Math.max(least, first > 1 ? priority : least);
    least = now + 1;
    return now === priority ? [] : [{ path: ['sheets', index, 'conditions', item, 'priority'], set: now }];
  });
}

export interface ConditionHere<T = ConditionalFormat> {
  readonly item: number;                   // in the sheet's list
  readonly value: T;                       // with its formulas as seen from the active cell
}

// Those that apply to selected cells, the most important first.
export const conditionsAt = (workbook: Workbook, selection: SheetSelection): ConditionHere[] =>
  at(workbook, selection, 'conditions').sort((a, b) => a.value.priority - b.value.priority);

function at<K extends 'conditions' | 'validations'>(
  workbook: Workbook, selection: SheetSelection, key: K,
): ConditionHere<NonNullable<Sheet[K]>[number]>[] {
  const { sheet, ranges, active } = selected(workbook, selection), list: readonly NonNullable<Sheet[K]>[number][] = sheet[key] ?? [];
  return list.flatMap((value, item) => {
    const own = parseRanges(value.ranges), first = own.length ? firstOf(own) : undefined;
    return first && own.some((range) => ranges.some((one) => intersection(range, one)))
      ? [{ item, value: moved(value, active.row - first.row, active.column - first.column) }]
      : [];
  });
}

// What is said of it is new; formulas are typed for the active cell, and `ranges` are other cells for it.
export function changeCondition(
  workbook: Workbook, selection: SheetSelection, item: number,
  { ranges, ...change }: Partial<Omit<ConditionalFormat, 'priority'>>, locale: Locale = {},
): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), old = sheet.conditions?.[item];
  if (!old) return nothing(selection);
  const cells = parseRanges(ranges ?? old.ranges), path = ['sheets', index, 'conditions', item];
  if (!cells.length) return nothing(selection);
  const now = change.rule ? forCell(workbook, { ...old, ...change }, active, firstOf(cells), locale) : { ...old, ...change };
  if (!now) return nothing(selection);
  const said = (Object.keys(change) as (keyof typeof change)[]).filter((key) => !equal(now[key], old[key]));
  return {
    ops: [
      ...(!change.rule ? setRanges(index, sheet, 'conditions', item, cells)
        : rangesName(cells) !== old.ranges ? [{ path: [...path, 'ranges'], set: rangesName(cells) }]
        : []),
      ...said.map((key) => ({ path: [...path, key], set: now[key] })),
    ],
    selection,
  };
}

// Out of the selected cells, or all of the sheet.
export function clearConditions(workbook: Workbook, selection: SheetSelection, all = false): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection), count = sheet.conditions?.length ?? 0;
  return {
    ops: all
      ? (count ? [{ path: ['sheets', index, 'conditions'], at: 0, remove: count, insert: [] }] : [])
      : cutConditions(index, sheet, 'conditions', ranges),
    selection,
  };
}

export function removeCondition(workbook: Workbook, selection: SheetSelection, item: number): SheetCommand {
  const { index, sheet } = selected(workbook, selection);
  return sheet.conditions?.[item]
    ? { ops: [{ path: ['sheets', index, 'conditions'], at: item, remove: 1, insert: [] }], selection }
    : nothing(selection);
}

// Puts the conditions in this order of importance: all of the sheet's, by their places in its list.
export function orderConditions(workbook: Workbook, selection: SheetSelection, items: readonly number[]): SheetCommand {
  const { index, sheet: { conditions = [] } } = selected(workbook, selection);
  return new Set(items).size === conditions.length && items.every((item) => conditions[item])
    ? { ops: prioritized(index, conditions, items), selection }
    : nothing(selection);
}

// ---- validations ----

export type NewValidation = Omit<Validation, 'ranges'>;

// The choices of a list that are written out: a formula for a validation of the type 'list'.
export const listOf = (items: readonly string[]): string => `"${items.map((item) => quoted(item, ',')).join(',').replaceAll('"', '""')}"`;

// For the selected cells, in place of what they had; null takes it away. Cells with the same one share it.
export function setValidation(
  workbook: Workbook, selection: SheetSelection, validation: NewValidation | null, locale: Locale = {},
): SheetCommand {
  const { index, sheet, ranges, active } = selected(workbook, selection), all = joined(ranges);
  const cut = cutConditions(index, sheet, 'validations', all);
  if (!validation) return { ops: cut, selection };
  const made = forCell(workbook, { ...validation, ranges: rangesName(all) }, active, firstOf(all), locale);
  if (!made) return nothing(selection);
  const left: Sheet = applyAll({ sheets: { [index]: sheet } }, cut).sheets[index]!, { validations = [] } = left;
  const same = validations.findIndex((old) => {
    const own = parseRanges(old.ranges);
    if (!own.length) return false;
    const there = firstOf(own), here = firstOf(all);
    return equal(moved({ ...made, ranges: old.ranges }, there.row - here.row, there.column - here.column), old);
  });
  if (same >= 0) {
    return {
      ops: [...cut, ...setRanges(index, left, 'validations', same, joined([...parseRanges(validations[same]!.ranges), ...all]))],
      selection,
    };
  }
  return { ops: [...cut, { path: ['sheets', index, 'validations'], at: validations.length, remove: 0, insert: [made] }], selection };
}

// Those of the selected cells, with formulas as seen from the active cell. If there is one it may not be for all of them.
export const validationsAt = (workbook: Workbook, selection: SheetSelection): ConditionHere<Validation>[] =>
  at(workbook, selection, 'validations');

// What can be chosen in the active cell, if its validation is a list.
export function validChoices(
  workbook: Workbook, selection: SheetSelection, { calculation }: Pick<EditContext, 'calculation'> = {},
): readonly Scalar[] | undefined {
  const here = validationHere(workbook, selection);
  if (here?.validation.type !== 'list') return undefined;
  const [formula = ''] = here.validation.formulas, text = /^=?"((?:[^"]|"")*)"$/s.exec(formula)?.[1];
  if (text !== undefined) return text.replaceAll('""', '"').split(',').map((item) => item.trim());
  const result = calculation?.evaluate(formula, here.at, here.first);
  if (result === undefined || result === null || (isError(result) && !(result instanceof Matrix))) return [];
  if (!(result instanceof Matrix)) return typeof result === 'string' ? result.split(',').map((item) => item.trim()) : [result];
  return Array.from({ length: result.rows * result.columns }, (_, i) => result.at(Math.floor(i / result.columns), i % result.columns))
    .filter((value): value is Scalar => value !== null && value !== '');
}

function validationHere(workbook: Workbook, selection: SheetSelection) {
  const { index, sheet, active } = selected(workbook, selection);
  const validation = sheet.validations?.find(({ ranges }) => parseRanges(ranges).some((range) => isIn(range, active.row, active.column)));
  return validation && { validation, at: { sheet: index, ...active }, first: { sheet: index, ...firstOf(parseRanges(validation.ranges)) } };
}

// Whether the active cell may have a value. A custom formula looks at the cell itself, so it is asked with the value
// already in it: `calculation` is that of the workbook as it is then.
export function isValid(
  workbook: Workbook, selection: SheetSelection, value: Scalar | undefined,
  { calculation }: Pick<EditContext, 'calculation'> = {},
): boolean {
  const here = validationHere(workbook, selection);
  if (!here || here.validation.type === 'any') return true;
  const { validation: { type, operator = 'between', formulas, allowBlank }, at: place, first } = here;
  if (value === undefined || value === '') return allowBlank !== false;
  if (type === 'list') {
    return validChoices(workbook, selection, { ...(calculation && { calculation }) })!
      .some((choice) => String(choice).toLowerCase() === String(value).toLowerCase());
  }
  const evaluate = (formula: string): Scalar | undefined => {
    const constant = /^=?\s*(-?\d+(?:\.\d*)?(?:e[-+]?\d+)?)\s*$/i.exec(formula)?.[1];
    if (constant !== undefined) return Number(constant);
    const result = calculation?.evaluate(formula, place, first);
    return result === null || result instanceof Matrix ? undefined : result;
  };
  if (type === 'custom') {
    const result = evaluate(formulas[0] ?? '');
    return result === true || (typeof result === 'number' && result !== 0);
  }
  if (type !== 'textLength' && (typeof value !== 'number' || (type === 'whole' && !Number.isInteger(value)))) return false;
  const number = type === 'textLength' ? (typeof value === 'object' ? NaN : String(value).length) : value as number;
  const [a, b] = formulas.map((formula) => Number(evaluate(formula)));
  if (a === undefined || Number.isNaN(a) || Number.isNaN(b)) return true;
  switch (operator) {
    case 'lessThan': return number < a;
    case 'lessThanOrEqual': return number <= a;
    case 'equal': return number === a;
    case 'notEqual': return number !== a;
    case 'greaterThanOrEqual': return number >= a;
    case 'greaterThan': return number > a;
    case 'between': return number >= a && number <= (b ?? a);
    case 'notBetween': return number < a || number > (b ?? a);
  }
}

// The cells whose values are not valid: what Excel draws circles around. Blank ones are left out.
export function invalidCells(
  workbook: Workbook, selection: SheetSelection,
  context: Pick<EditContext, 'calculation'> & { readonly calculation: NonNullable<EditContext['calculation']> },
): Place[] {
  const { index, sheet } = selected(workbook, selection), found: Place[] = [];
  for (const { ranges } of sheet.validations ?? []) {
    for (const range of parseRanges(ranges)) {
      const part = usedPart(sheet, range);
      for (let row = part?.top ?? 0; part && row <= part.bottom; row++) {
        for (let column = part.left; column <= part.right; column++) {
          const value = context.calculation.value(index, row, column);
          const name = rangesName([{ top: row, left: column, bottom: row, right: column }]);
          if (value !== undefined && !isValid(workbook, { path: selection.path, ranges: name, active: name }, value, context)) {
            found.push({ row, column });
          }
        }
      }
    }
  }
  return found;
}
