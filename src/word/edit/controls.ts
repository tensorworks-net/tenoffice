// Content controls: places to fill in. And the fields of forms from before there were any.
import { get, type Op, type Path } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import type { Patch } from '../../core/text/delta.ts';
import {
  deletion, edited, insertion, isCaret, markersIn, paragraphsIn, piecesIn, rangeOf, select, settle, textOf, type Pair, type TextEdit, type TextSelection,
} from '../../core/text/edit/index.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { RichText } from '../../core/text/text.ts';
import type { ControlEnd, ControlStart, ControlSymbol, FieldStart, FormField, WordDocument } from '../model.ts';
import { selectedCells } from './cells.ts';
import { isNested } from './check.ts';
import { builtInStyle } from './context.ts';
import { surround } from './marks.ts';
import { whole, wholeOps } from './whole.ts';

export interface ControlAt {
  readonly path: Path;                     // of its start
  readonly control: ControlStart;
  readonly from: number;                   // what is in it
  readonly to: number;
}

// The content controls a selection is in, the innermost last.
export function controlsAt(document: WordDocument, selection: TextSelection): ControlAt[] {
  const { path, from, to } = rangeOf(document, selection);
  return markersIn(textOf(document, path)).pairs.filter(({ start, end, embed }) => embed.type === 'controlStart' && start < from && end >= to)
    .map(({ start, end, embed }) => ({ path: [...path, start], control: embed as ControlStart, from: start + 1, to: end }));
}

const CHECKED: ControlSymbol = { text: '\u2612', font: 'MS Gothic' }, UNCHECKED: ControlSymbol = { text: '\u2610', font: 'MS Gothic' };
const PROMPTS: Readonly<Partial<Record<ControlStart['kind'], string>>> = {
  dropdown: 'Choose an item.', comboBox: 'Choose an item.', date: 'Click or tap to enter a date.',
};

// Around the selection, or with a prompt in it that goes when something is written there. Whole paragraphs are surrounded as such.
export function insertControl(document: WordDocument, selection: TextSelection, props: Partial<ControlStart> & Pick<ControlStart, 'kind'>, prompt = PROMPTS[props.kind] ?? 'Click or tap here to enter text.'): TextEdit {
  if (selectedCells(document, selection)?.several) return { ops: [], selection }; // its two ends would be in different texts
  const end: ControlEnd = { type: 'controlEnd' }, id = props.id ?? String(crypto.getRandomValues(new Int32Array(1))[0]);
  if (props.kind === 'checkbox') {
    const symbols = props.symbols ?? { checked: CHECKED, unchecked: UNCHECKED };
    return put(document, selection, { type: 'controlStart', id, checked: false, ...props, symbols }, symbolText(symbols, props.checked ?? false));
  }
  const start: ControlStart = { type: 'controlStart', id, ...props };
  if (isCaret(selection)) {
    const style = builtInStyle(document, 'PlaceholderText');
    return put(document, selection, { ...start, placeholder: true }, { insert: prompt, props: { style: style.id } }, style.ops);
  }
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path), paragraphs = [...paragraphsIn(text, from, to)];
  if (paragraphs.length > 1 && props.kind !== 'text') {
    const first = paragraphs[0]!.start, last = paragraphs.at(-1)!.end;
    if (cuts(text, first, last)) return { ops: [], selection };
    return {
      ops: edited(path, [{ at: first, insert: [{ insert: { ...start, block: true } }] }, { at: last, insert: [{ insert: { ...end, block: true } }] }]), selection: select(path, from + 1, to + 1),
    };
  }
  return cuts(text, from, to) ? { ops: [], selection } : { ops: surround(document, selection, start, end), selection: select(path, from + 1, to + 1) };
}

// Whether a control around this stretch would be half in another one, or in a field.
const cuts = (text: RichText, from: number, to: number): boolean =>
  markersIn(text).pairs.some(({ start, end, embed }) => isNested(embed) && (start >= from && start < to) !== (end >= from && end < to));

const symbolText = ({ checked, unchecked }: NonNullable<ControlStart['symbols']>, on: boolean): { readonly insert: string; readonly props: CharacterProps } => {
  const { text, font } = on ? checked : unchecked;
  return { insert: text, props: font ? { font: { latin: font, other: font, eastAsian: font, hint: 'eastAsian' } } : {} };
};

function put(document: WordDocument, selection: TextSelection, start: ControlStart, content: { readonly insert: string; readonly props: CharacterProps }, ops: readonly Op[] = []): TextEdit {
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path), at = settle(text, from) ?? from;
  const insert = [insertion(start, {}), insertion(content.insert, content.props), insertion({ type: 'controlEnd' } satisfies ControlEnd, {})];
  return whole(document, { ops: [...ops, ...edited(path, [...deletion(text, from, to, true), { at, insert }])], selection: select(path, at + 1, at + 1 + content.insert.length) });
}

export const setControl = (document: WordDocument, path: Path, change: Patch<ControlStart>): Op[] => setProps<ControlStart>(document, path, change);

function find(document: WordDocument, path: Path): { readonly control: ControlStart; readonly holder: Path; readonly pair: Pair; readonly text: RichText } | undefined {
  const holder = path.slice(0, -1), start = path.at(-1) as number, text = textOf(document, holder), pair = markersIn(text).pairs.find((one) => one.start === start);
  return pair?.embed.type === 'controlStart' ? { control: pair.embed as ControlStart, holder, pair, text } : undefined;
}

// Puts text in a control instead of what is there, in the formatting that has.
function fill(document: WordDocument, path: Path, text: string, change: Patch<ControlStart>, props?: CharacterProps): Op[] {
  const found = find(document, path);
  if (!found) return [];
  const { holder, pair, control, text: around } = found, { start, end } = pair;
  const first = [...piecesIn(around, start + 1, end)].find((piece) => piece.text !== undefined), at = settle(around, start + 1) ?? start + 1;
  const look = props ?? { ...(control.placeholder ? {} : first?.props), ...control.character };
  return [...wholeOps(document, edited(holder, [...deletion(around, at, end, true), { at, insert: [insertion(text, look)] }])), ...setControl(document, path, { placeholder: null, ...change })];
}

export function toggleCheckbox(document: WordDocument, path: Path): Op[] {
  const control = find(document, path)?.control;
  if (control?.kind !== 'checkbox') return [];
  const { insert, props } = symbolText(control.symbols ?? { checked: CHECKED, unchecked: UNCHECKED }, !control.checked);
  return fill(document, path, insert, { checked: !control.checked }, props);
}

// Chooses an entry of a list by its value. A combo box takes any text besides.
export function chooseItem(document: WordDocument, path: Path, value: string): Op[] {
  const control = find(document, path)?.control, item = control?.items?.find((one) => one.value === value);
  return item || control?.kind === 'comboBox' ? fill(document, path, item?.text ?? value, {}) : [];
}

// `text` is the date as the control's format says it; `date` is ISO 8601.
export function setControlDate(document: WordDocument, path: Path, date: string, text: string): Op[] {
  const control = find(document, path)?.control;
  return control?.kind === 'date' ? fill(document, path, text, { date: { ...control.date, value: date } }) : [];
}

// Takes a control away, with what is in it or without.
export function removeControl(document: WordDocument, path: Path, content = false): Op[] {
  const found = find(document, path);
  if (!found) return [];
  const { holder, pair: { start, end }, text } = found;
  return wholeOps(document, edited(holder, content ? deletion(text, start, end + 1) : [{ at: start, delete: 1 }, { at: end, delete: 1 }]));
}

// Fills in a field of an old form: ticks it, chooses an entry, or writes a text.
export function setFormField(document: WordDocument, path: Path, value: boolean | number | string): Op[] {
  const field = get(document, path) as FieldStart | undefined, form: Patch<FormField> = typeof value === 'boolean' ? { checked: value } : typeof value === 'number' ? { selected: value } : {};
  if (!field?.form) return [];
  if (typeof value !== 'string') return setProps<FormField>(document, [...path, 'form'], form);
  const holder = path.slice(0, -1), start = path.at(-1) as number, text = textOf(document, holder), pair = markersIn(text).pairs.find((one) => one.start === start);
  if (!pair) return [];
  const first = [...piecesIn(text, start + 1, pair.end)].find((piece) => piece.text !== undefined), { maxLength } = field.form;
  return wholeOps(document, edited(holder, [...deletion(text, start + 1, pair.end, true), { at: start + 1, insert: [insertion(maxLength ? value.slice(0, maxLength) : value, first?.props ?? {})] }]));
}
