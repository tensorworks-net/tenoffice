// Form controls on a sheet: check boxes, buttons, lists, scroll bars. A file has their kind and state as XML, and what is
// written on them in the shape that stands for them. A cell that a control is linked with knows its state better.
import { entryOf } from '../../../core/entries.ts';
import { parseXml, XmlError } from '../../../core/package/xml.ts';
import { internFormat } from '../../format.ts';
import type { Scalar, SheetDrawing } from '../../model.ts';
import { textAt } from '../cell-text.ts';
import { type ChartCells, placesOf, type SheetPlace } from '../chart-data.ts';
import type { Looks } from '../look.ts';
import { memoize } from '../memo.ts';

export type Settings = Readonly<Record<string, string>>;

export interface ControlState {
  readonly settings: Settings;
  readonly linked?: Scalar | undefined;    // what its cell holds
  readonly number?: number | undefined;    // of an option button in its group, from 1
  readonly count: number;                  // of the entries of a list
  readonly first: number;                  // of those that are in sight, from 0
  readonly entries: readonly string[];     // in sight
}

export const ENTRY = internFormat({ font: { font: { latin: 'Segoe UI' }, size: 8 } });

const NONE: readonly SheetDrawing[] = [];
const known = new WeakMap<SheetDrawing, Settings>();

export function settingsOf(item: SheetDrawing): Settings {
  let settings = known.get(item);
  if (settings) return settings;
  try {
    settings = parseXml(item.control ?? '').attributes;
  } catch (error) {
    if (!(error instanceof XmlError)) throw error;
    settings = {};
  }
  known.set(item, settings);
  return settings;
}

export const isOn = (value: string | undefined): boolean => value === '1' || value === 'true';
export const whole = (value: string | undefined, usual = 0): number => (Number.isFinite(Number(value)) && value ? Math.trunc(Number(value)) : usual);
// Which entry of a list, from 1.
const chosen = ({ settings, linked }: Pick<ControlState, 'settings' | 'linked'>): number =>
  (typeof linked === 'number' ? Math.trunc(linked) : whole(settings['sel']));

// Option buttons come in groups, each from a button that says it is the first to the next one that does. The cell that one of
// them is linked with holds the number of the button that is on.
const optionsIn = memoize((drawings: readonly SheetDrawing[]): ReadonlyMap<SheetDrawing, readonly SheetDrawing[]> => {
  const groups: SheetDrawing[][] = [];
  for (const item of drawings) {
    if (item.control === undefined || settingsOf(item)['objectType'] !== 'Radio') continue;
    if (!groups.length || isOn(settingsOf(item)['firstButton'])) groups.push([]);
    groups.at(-1)!.push(item);
  }
  return new Map(groups.flatMap((group) => group.map((item) => [item, group] as const)));
});
export const optionsBeside = (item: SheetDrawing, drawings: readonly SheetDrawing[] = NONE): readonly SheetDrawing[] => optionsIn(drawings).get(item) ?? [item];

type Here = Pick<ChartCells, 'workbook' | 'sheet'>;

// The cell that a control is linked with.
export function linkOf(item: SheetDrawing, { workbook, sheet }: Here): SheetPlace | undefined {
  const { objectType: kind, fmlaLink } = settingsOf(item);
  const link = kind === 'Radio' ? optionsBeside(item, workbook.sheets[sheet]?.drawings).map((one) => settingsOf(one)['fmlaLink']).find(Boolean) : fmlaLink;
  return link ? placesOf(link, { workbook, sheet })?.[0] : undefined;
}

// Where the entries of a list are, and how many.
export function listOf(item: SheetDrawing, { workbook, sheet }: Here): (SheetPlace & { readonly count: number }) | undefined {
  const { objectType: kind, fmlaRange: range } = settingsOf(item);
  const list = range && (kind === 'List' || kind === 'Drop') ? placesOf(range, { workbook, sheet })?.[0] : undefined;
  return list && { ...list, count: Math.max(0, Math.min(list.bottom, workbook.sheets[list.sheet]!.grid.used?.bottom ?? -1) - list.top + 1) };
}

export function controlState(item: SheetDrawing, height: number, looks: Looks, context: ChartCells): ControlState {
  const settings = settingsOf(item), { objectType: kind } = settings, cell = linkOf(item, context), list = listOf(item, context);
  const number = kind === 'Radio' ? optionsBeside(item, context.workbook.sheets[context.sheet]?.drawings).indexOf(item) + 1 : undefined;
  const state = { settings, linked: cell && context.cells.value(cell.sheet, cell.top, cell.left), ...(number !== undefined && { number }) };
  if (!list) return { ...state, count: 0, first: 0, entries: [] };
  const { count } = list, most = kind === 'Drop' ? 1 : Math.ceil(height / looks.of(ENTRY).line.height);
  const first = kind === 'Drop' ? chosen(state) - 1 : Math.max(0, Math.min(whole(settings['val']), count - 1));
  const rows = Array.from({ length: Math.min(most, count - first) }, (_, i) => first + i).filter((row) => row >= 0);
  return { ...state, count, first, entries: rows.map((row) => textAt(context, list.sheet, list.top + row, list.left)) };
}

// What a control says or is set to.
export interface ControlValue {
  readonly kind: 'checkbox' | 'radio' | 'button' | 'choice' | 'field' | 'value' | 'text';
  readonly checked?: boolean;
  readonly value?: string;                 // that is chosen, or how far it is
}

const VALUES: Readonly<Record<string, (state: ControlState) => ControlValue>> = {
  CheckBox: (state) => ({ kind: 'checkbox', checked: checkedIn(state) === 'Checked' }),
  Radio: (state) => ({ kind: 'radio', checked: isChosen(state) }),
  Drop: ({ entries: [value] }) => ({ kind: 'choice', ...(value && { value }) }),
  List: (state) => ({ kind: 'choice', value: state.entries.filter((_, i) => selectedIn(state).has(state.first + i + 1)).join(', ') }),
  Spin: (state) => ({ kind: 'value', value: String(numberIn(state)) }), Scroll: (state) => ({ kind: 'value', value: String(numberIn(state)) }),
  Button: () => ({ kind: 'button' }), EditBox: () => ({ kind: 'field' }),
};
export const controlValue = (state: ControlState): ControlValue => entryOf(VALUES, state.settings['objectType'] ?? '')?.(state) ?? { kind: 'text' };

export function checkedIn({ settings, linked }: ControlState): string | undefined {
  if (linked === undefined || linked === '') return settings['checked'];
  return typeof linked === 'object' ? 'Mixed' : linked ? 'Checked' : undefined;
}
export const isChosen = ({ settings, linked, number }: ControlState): boolean => (typeof linked === 'number' ? Math.trunc(linked) === number : settings['checked'] === 'Checked');
export const numberIn = ({ settings, linked }: ControlState): number => (typeof linked === 'number' ? linked : whole(settings['val']));
// The entries of a list that are selected, from 1.
export const selectedIn = (state: ControlState): ReadonlySet<number> => {
  const { settings: { seltype, multiSel = '' } } = state;
  return new Set(seltype === 'multi' || seltype === 'extended' ? multiSel.split(',').map(Number) : [chosen(state)]);
};
