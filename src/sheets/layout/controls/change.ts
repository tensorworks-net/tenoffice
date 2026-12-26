// What is to be written once a form control has been worked: in its own settings, and in the cell that it is linked with.
import { entryOf } from '../../../core/entries.ts';
import { parseXml, serialize } from '../../../core/package/xml.ts';
import type { Scalar, SheetDrawing, Workbook } from '../../model.ts';
import { linkOf, optionsBeside, settingsOf } from './settings.ts';

export interface ControlPress {
  // For a check box whether it is on, true for an option button, the number of a list's entry from 1 (or of all that are chosen then,
  // where there can be several), how far a scroll bar or a spinner is. Absent: there is nothing to set.
  readonly value?: boolean | number | readonly number[];
  readonly first?: number;                 // of the entries of a list in sight, from 0: it is scrolled
  readonly opens?: true;                   // the list of a drop-down is to be shown: `controlEntries`
  readonly drags?: number;                 // it is the thumb of a scroll bar, so far from its middle: `controlAt` with that says what it is dragged to
}

export interface ControlChange {
  readonly cell?: { readonly sheet: number; readonly row: number; readonly column: number; readonly value: Scalar }; // that it is linked with
  readonly controls: readonly { readonly item: number; readonly control: string }[]; // in the list of the sheet's drawings
}

export function controlChange(workbook: Workbook, index: number, item: SheetDrawing, { value, first }: ControlPress): ControlChange {
  const { drawings = [] } = workbook.sheets[index]!, controls: { item: number; control: string }[] = [], kind = settingsOf(item)['objectType'] ?? '';
  const set = (one: SheetDrawing, settings: Readonly<Record<string, string | undefined>>): void => {
    const root = parseXml(one.control!), { attributes } = root;
    if (Object.entries(settings).every(([name, now]) => entryOf(attributes, name) === now)) return;
    const all = Object.entries({ ...attributes, ...settings }).filter((entry): entry is [string, string] => entry[1] !== undefined);
    controls.push({ item: drawings.indexOf(one), control: serialize({ ...root, attributes: Object.fromEntries(all) }) });
  };
  if (first !== undefined) set(item, { val: String(first) });
  if (value === undefined) return { controls };
  const options = kind === 'Radio' ? optionsBeside(item, drawings) : undefined;
  if (options) for (const one of options) set(one, { checked: one === item ? 'Checked' : undefined });
  else if (kind === 'CheckBox') set(item, { checked: value === true ? 'Checked' : undefined });
  else if (typeof value === 'object') set(item, { multiSel: value.join(', ') || undefined, sel: value.length ? String(value[0]) : undefined });
  else set(item, { [kind === 'List' || kind === 'Drop' ? 'sel' : 'val']: String(value) });
  const link = typeof value === 'object' ? undefined : linkOf(item, { workbook, sheet: index });
  if (!link) return { controls };
  return { cell: { sheet: link.sheet, row: link.top, column: link.left, value: options ? options.indexOf(item) + 1 : value as boolean | number }, controls };
}
