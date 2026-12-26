// Filling in a form with the keyboard: content controls, and the fields of old forms while the document is protected for it.
import { setProps } from '../../core/document/patch.ts';
import type { Path } from '../../core/document/op.ts';
import { isBefore } from '../../core/text/edit/input/pointing.ts';
import { markersIn, rangeOf, select, textOf, textsIn, type Direction, type Pair, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { ControlStart, FieldStart, FormField, WordDocument } from '../model.ts';
import { protectionOf } from './guard.ts';

type Place = Pair & { readonly path: Path };

const formOf = ({ embed }: Pair): FormField | undefined => (embed.type === 'fieldStart' ? (embed as FieldStart).form : undefined);
const FILLED: ReadonlySet<ControlStart['kind']> = new Set(['text', 'richText', 'checkbox', 'dropdown', 'comboBox', 'date']);
const isPlace = (pair: Pair): boolean => {
  const { kind, lock } = pair.embed as ControlStart;
  if (pair.embed.type === 'controlStart') return FILLED.has(kind) && (lock ?? 'control') === 'control';
  const form = formOf(pair);
  return form !== undefined && form.enabled !== false;
};

export const isForm = (document: WordDocument): boolean => protectionOf(document) === 'forms';

// From one place to fill in to the next, and from the last to the first. What is in it is selected, so that typing replaces it.
export function nextPlace(document: WordDocument, selection: TextSelection, direction: Direction): TextSelection | undefined {
  const places = [...textsIn({ body: document.body })].flatMap(({ path, text }) => markersIn(text).pairs.filter(isPlace).map((pair): Place => ({ ...pair, path })))
    .sort((a, b) => (isBefore({ path: a.path, offset: a.start }, { path: b.path, offset: b.start }) ? -1 : 1));
  const { path, from, to } = rangeOf(document, selection), starts = ({ path, start }: Place) => ({ path, offset: start });
  const next = direction > 0 ? places.find((place) => isBefore({ path, offset: to }, starts(place))) ?? places[0]
    : places.findLast((place) => isBefore({ path: place.path, offset: place.end }, { path, offset: Math.max(0, from - 1) })) ?? places.at(-1);
  if (!next) return undefined;
  // The box of an old form has no text in it to select.
  return formOf(next) && next.end === next.start + 1 ? select(next.path, next.start, next.end + 1) : select(next.path, next.start + 1, next.end);
}

// Space or an x while the box of an old form is selected.
export function tickedBy(document: WordDocument, selection: TextSelection, text: string): TextEdit | undefined {
  if (!/^[ xX]$/.test(text) || !isForm(document)) return undefined;
  const { path, from, to } = rangeOf(document, selection), box = markersIn(textOf(document, path)).pairs.find((pair) => pair.start === from && pair.end + 1 === to && formOf(pair)?.type === 'checkbox');
  if (!box) return undefined;
  const { checked, default: first } = formOf(box)!;
  return { ops: setProps<FormField>(document, [...path, box.start, 'form'], { checked: !(checked ?? first === true) }), selection };
}

// How much of a text there is room for in the field of an old form.
export function fitting(document: WordDocument, selection: TextSelection, text: string): string {
  if (!isForm(document)) return text;
  const { path, from, to } = rangeOf(document, selection), field = markersIn(textOf(document, path)).pairs.find((pair) => pair.start < from && pair.end >= to && formOf(pair)?.maxLength);
  return field ? text.slice(0, Math.max(0, formOf(field)!.maxLength! - (field.end - field.start - 1 - (to - from)))) : text;
}
