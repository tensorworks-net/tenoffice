// Content controls: places to fill in. And the fields of forms from before there were any.
import type { Op, Path } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import { thereIs } from '../../core/error.ts';
import type { Patch } from '../../core/text/delta.ts';
import {
  deletion, edited, insertion, isCaret, keeping, markersIn, newText, paragraphsIn, piecesIn, rangeOf, select, settle, textOf, withoutMarker, type Pair, type Splice, type TextEdit, type TextSelection,
} from '../../core/text/edit/index.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { RichText } from '../../core/text/text.ts';
import { CHECKED, promptOf, symbolProps, UNCHECKED } from '../defaults.ts';
import type { ControlEnd, ControlStart, FieldStart, FormField, WordDocument } from '../model.ts';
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

// `holder`: the text that its content is in.
export interface ControlPlace extends ControlAt { readonly holder: Path }

export const placeOf = (holder: Path, { start, end, embed }: Pair): ControlPlace => ({ path: [...holder, start], control: embed as ControlStart, holder, from: start + 1, to: end });

// The content controls a selection is in, the innermost last.
export function controlsAt(document: WordDocument, selection: TextSelection): ControlPlace[] {
  const { path, from, to } = rangeOf(document, selection);
  return markersIn(textOf(document, path)).pairs.filter(({ start, end, embed }) => embed.type === 'controlStart' && start < from && end >= to).map((pair) => placeOf(path, pair));
}

// Around the selection, or with a prompt in it that goes when something is written there. Whole paragraphs are surrounded as such.
export function insertControl(document: WordDocument, selection: TextSelection, props: Partial<ControlStart> & Pick<ControlStart, 'kind'>, prompt = promptOf(props.kind)): TextEdit {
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
  const symbol = on ? checked : unchecked;
  return { insert: symbol.text, props: symbolProps(symbol) };
};

function put(document: WordDocument, selection: TextSelection, start: ControlStart, content: { readonly insert: string; readonly props: CharacterProps }, ops: readonly Op[] = []): TextEdit {
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path), at = settle(text, from) ?? from;
  const insert = [insertion(start, {}), insertion(content.insert, content.props), insertion({ type: 'controlEnd' } satisfies ControlEnd, {})];
  return whole(document, { ops: [...ops, ...edited(path, [...deletion(text, from, to, true), { at, insert }])], selection: select(path, at + 1, at + 1 + content.insert.length) });
}

export const setControl = (document: WordDocument, selection: TextSelection, path: Path, change: Patch<ControlStart>): TextEdit =>
  ({ ops: setProps<ControlStart>(document, find(document, path).path, change), selection });

// `kinds`: the control has to be one of these.
function find(document: WordDocument, path: Path, ...kinds: readonly ControlStart['kind'][]): ControlPlace {
  const holder = path.slice(0, -1), start = path.at(-1) as number, pair = markersIn(textOf(document, holder)).pairs.find((one) => one.start === start);
  const place = pair?.embed.type === 'controlStart' ? placeOf(holder, pair) : undefined;
  return thereIs(place && (!kinds.length || kinds.includes(place.control.kind)) ? place : undefined, `${kinds.join(' or ') || 'content control'} at ${path.join('/')}`);
}

// What fills in a place: changes of the control or field itself, then those of the text that it is in.
export interface Filling { readonly ops: readonly Op[]; readonly holder: Path; readonly splices: readonly Splice[] }
const filled = (document: WordDocument, selection: TextSelection, { ops, holder, splices }: Filling): TextEdit =>
  keeping(document, selection, wholeOps(document, [...ops, ...edited(holder, splices)]));

// How text looks that is there, for another in its place.
function lookIn(text: RichText, from: number, to: number): CharacterProps {
  const pieces = [...piecesIn(text, from, to)].filter((piece) => piece.text !== undefined), { props } = pieces.find(({ props }) => !props.deleted) ?? pieces[0] ?? {};
  return props ? newText(props) : {};
}

// Puts text in a control instead of what is there, in the formatting that has.
export function fillControl(document: WordDocument, { path, control, holder, from, to }: ControlPlace, text: string, change: Patch<ControlStart> = {}, props?: CharacterProps): Filling {
  const around = textOf(document, holder), at = from < to ? from : settle(around, from) ?? from;
  const look = props ?? { ...(control.placeholder ? {} : lookIn(around, from, to)), ...control.character };
  return { ops: setProps<ControlStart>(document, path, { placeholder: null, ...change }), holder, splices: [...deletion(around, at, to, true), { at, insert: [insertion(text, look)] }] };
}

export const tickControl = (document: WordDocument, place: ControlPlace, checked: boolean): Filling => {
  const { insert, props } = symbolText(place.control.symbols ?? { checked: CHECKED, unchecked: UNCHECKED }, checked);
  return fillControl(document, place, insert, { checked }, props);
};
export function toggleCheckbox(document: WordDocument, selection: TextSelection, path: Path): TextEdit {
  const place = find(document, path, 'checkbox');
  return filled(document, selection, tickControl(document, place, !place.control.checked));
}

// Chooses an entry of a list by its value. A combo box takes any text besides.
export function chooseItem(document: WordDocument, selection: TextSelection, path: Path, value: string): TextEdit {
  const place = find(document, path, 'dropdown', 'comboBox'), { kind, items } = place.control, item = items?.find((one) => one.value === value);
  return filled(document, selection, fillControl(document, place, thereIs(item?.text ?? (kind === 'comboBox' ? value : undefined), `item '${value}' in the list`)));
}

// `text` is the date as the control's format says it; `date` is ISO 8601.
export function setControlDate(document: WordDocument, selection: TextSelection, path: Path, date: string, text: string): TextEdit {
  const place = find(document, path, 'date');
  return filled(document, selection, fillControl(document, place, text, { date: { ...place.control.date, value: date } }));
}

// Takes a control away, with what is in it or without.
export function removeControl(document: WordDocument, selection: TextSelection, path: Path, content = false): TextEdit {
  const { holder, from, to } = find(document, path), text = textOf(document, holder);
  return keeping(document, selection, wholeOps(document, edited(holder, content ? deletion(text, from - 1, to + 1) : [from - 1, to].flatMap((at) => withoutMarker(text, at)))));
}

// Fills in a field of an old form: ticks it, chooses an entry, or writes a text.
export const setFormField = (document: WordDocument, selection: TextSelection, path: Path, value: boolean | number | string): TextEdit =>
  filled(document, selection, thereIs(fillField(document, path, value), `field of a form at ${path.join('/')}`));

export function fillField(document: WordDocument, path: Path, value: boolean | number | string): Filling | undefined {
  const holder = path.slice(0, -1), text = textOf(document, holder), pair = markersIn(text).pairs.find(({ start }) => start === path.at(-1)), form = (pair?.embed as FieldStart | undefined)?.form;
  if (!pair || !form) return undefined;
  if (typeof value !== 'string') return { ops: setProps<FormField>(document, [...path, 'form'], typeof value === 'boolean' ? { checked: value } : { selected: value }), holder, splices: [] };
  const from = pair.start + 1;
  return { ops: [], holder, splices: [...deletion(text, from, pair.end, true), { at: from, insert: [insertion(form.maxLength ? value.slice(0, form.maxLength) : value, lookIn(text, from, pair.end))] }] };
}
