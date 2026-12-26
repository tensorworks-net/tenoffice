// What the settings of a form control say without looking at any cell: its kind, which cell it is linked with, and which option
// buttons belong together.
import { parseXml, XmlError } from '../../../core/package/xml.ts';
import type { SheetDrawing } from '../../model.ts';
import { type ChartCells, placesOf, type SheetPlace } from '../chart-data.ts';
import { memoize } from '../memo.ts';

export type Settings = Readonly<Record<string, string>>;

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

export type Here = Pick<ChartCells, 'workbook' | 'sheet'>;

// The cell that a control is linked with.
export function linkOf(item: SheetDrawing, { workbook, sheet }: Here): SheetPlace | undefined {
  const { objectType: kind, fmlaLink } = settingsOf(item);
  const link = kind === 'Radio' ? optionsBeside(item, workbook.sheets[sheet]?.drawings).map((one) => settingsOf(one)['fmlaLink']).find(Boolean) : fmlaLink;
  return link ? placesOf(link, { workbook, sheet })?.[0] : undefined;
}
