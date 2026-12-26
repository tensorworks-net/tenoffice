// Filling in a form, and reading what others have filled in. Content controls go by their tag, or by their title if they have
// none, and the fields of older forms by their name.
import { applyAll, get, type Op, type Path } from '../core/document/op.ts';
import { entryOf } from '../core/entries.ts';
import { append } from '../core/lists.ts';
import { markersIn, settle, Splices, textOf as textAt, textsIn } from '../core/text/edit/index.ts';
import { LINE_BREAK, textLength, type RichText } from '../core/text/text.ts';
import { promptOf } from './defaults.ts';
import { builtInStyle } from './edit/context.ts';
import { fillControl, fillField, placeOf, tickControl, type ControlPlace, type Filling } from './edit/controls.ts';
import { wholeOps } from './edit/whole.ts';
import { formatDate, isoDate } from './fields/pictures.ts';
import { textBetween } from './fields/survey.ts';
import type { ControlStart, FieldStart, FormField, WordDocument } from './model.ts';

export type FormValue = string | boolean | Date;

interface Place {
  readonly name: string;
  readonly value: string | boolean;
  readonly from: number;                   // what is in it, in the text that holds it
  readonly to: number;
  fill(value: FormValue): Filling | undefined;
}

// What is in each place: whether a box is ticked, the value of what was chosen, a day as '2026-05-07', and otherwise the text.
// Where nothing has been filled in that is ''. Of several places of one name the first counts.
export function formValues(document: WordDocument): Record<string, string | boolean> {
  const values = new Map<string, string | boolean>();
  for (const path of placesIn(document)) {
    const place = placeAt(document, path);
    if (place && !values.has(place.name)) values.set(place.name, place.value);
  }
  return Object.fromEntries(values);
}

// The form with these values in all places of their names; other names are passed over. '' empties a place again. A choice
// that a list does not have is an error.
export function fillForm(document: WordDocument, values: Readonly<Record<string, FormValue>>): WordDocument {
  const ops: Op[] = [], splices = new Splices(), filled: { readonly holder: Path; readonly from: number; readonly to: number }[] = [];
  for (const path of placesIn(document)) {
    const place = placeAt(document, path), value = place && entryOf(values, place.name);
    // What is in a place that is filled itself goes, whatever its name.
    if (value === undefined || filled.some(({ holder, from, to }) => isWithin(path, holder, from, to))) continue;
    const filling = place!.fill(value);
    if (!filling) continue;
    append(ops, filling.ops);
    splices.add(filling.holder, filling.splices);
    filled.push({ ...place!, holder: filling.holder });
  }
  return applyAll(document, wholeOps(document, [...ops, ...splices.ops]));
}

function isWithin(path: Path, holder: Path, from: number, to: number): boolean {
  const at = path[holder.length];
  return typeof at === 'number' && at >= from && at < to && holder.every((key, i) => key === path[i]);
}

// Where controls and fields begin.
const placesIn = (document: WordDocument): Path[] => [...textsIn({ body: document.body, headers: document.headers })].flatMap(({ path, text }): Path[] => {
  const inside = markersIn(text).pairs.map(({ start }) => start).sort((a, b) => a - b).map((start) => [...path, start]);
  if (path.at(-3) !== 'cells') return inside;
  // A control around a cell stands with the cell.
  const controls = [...path.slice(0, -1), 'props', 'controls', 'start'];
  return [...(get(document, controls) as readonly ControlStart[] | undefined ?? []).map((_, i) => [...controls, i]), ...inside];
});

function placeAt(document: WordDocument, path: Path): Place | undefined {
  if (path.at(-3) === 'controls') {
    const holder = [...path.slice(0, -4), 'content'], text = textAt(document, holder);
    return controlPlace(document, { path, control: get(document, path) as ControlStart, holder, from: 0, to: settle(text, textLength(text)) ?? 0 });
  }
  const holder = path.slice(0, -1), text = textAt(document, holder), pair = markersIn(text).pairs.find(({ start }) => start === path.at(-1));
  if (pair?.embed.type === 'controlStart') return controlPlace(document, placeOf(holder, pair));
  const form = (pair?.embed as FieldStart | undefined)?.form;
  return form?.name ? fieldPlace(document, path, form, text, pair!.start + 1, pair!.end) : undefined;
}

// ---- content controls ----

const FILLED: ReadonlySet<ControlStart['kind']> = new Set(['text', 'richText', 'checkbox', 'dropdown', 'comboBox', 'date']);

function controlPlace(document: WordDocument, place: ControlPlace): Place | undefined {
  const { control, holder, from, to } = place, { kind, items = [], date } = control, name = control.tag || control.alias;
  if (!name || !FILLED.has(kind)) return undefined;
  const shown = control.placeholder ? '' : textBetween(textAt(document, holder), from, to).replaceAll(LINE_BREAK, '\n').replace(/\n$/, '');
  return {
    name, from, to,
    value: kind === 'checkbox' ? control.checked ?? false : (shown && kind === 'date' && date?.value?.slice(0, 10)) || (items.find(({ text }) => text === shown)?.value ?? shown),
    fill(value) {
      if (kind === 'checkbox') return tickControl(document, place, value === true);
      const { value: _, ...undated } = date ?? {}, change = kind === 'date' ? { date: undated } : {};
      if (value === '') {
        if (control.placeholder) return undefined;
        const style = builtInStyle(document, 'PlaceholderText');
        const filling = fillControl(document, place, promptOf(kind), { ...change, placeholder: true }, { style: style.id });
        return { ...filling, ops: [...style.ops, ...filling.ops] };
      }
      const day = kind !== 'date' ? undefined : value instanceof Date ? value : isoDate(String(value));
      if (day) return fillControl(document, place, formatDate(day, date?.format || 'M/d/yyyy', date?.language ?? 'en-US'), { date: { ...undated, value: `${dayOf(day)}T00:00:00Z` } });
      const said = wordsOf(value), item = items.find((one) => one.value === said) ?? items.find((one) => one.text === said);
      if (kind === 'dropdown' && !item) throw noChoice(name, said);
      return fillControl(document, place, (item?.text ?? said).replaceAll('\n', LINE_BREAK), change);
    },
  };
}

const noChoice = (name: string, value: string): RangeError => new RangeError(`"${value}" is not among the choices of "${name}"`);
const wordsOf = (value: FormValue): string => (value instanceof Date ? dayOf(value) : String(value));
const dayOf = (date: Date): string => formatDate(date, 'yyyy-MM-dd', 'en-US');

// ---- fields ----

function fieldPlace(document: WordDocument, path: Path, form: FormField, text: RichText, from: number, to: number): Place {
  const { name = '', type, entries = [] } = form;
  return {
    name, from, to,
    value: type === 'checkbox' ? form.checked ?? form.default === true : type === 'dropdown' ? entries[form.selected ?? Number(form.default ?? 0)] ?? '' : textBetween(text, from, to).trim(),
    fill(value) {
      if (type === 'checkbox') return fillField(document, path, value === true);
      if (type === 'text') return fillField(document, path, wordsOf(value) || EMPTY);
      const index = entries.indexOf(wordsOf(value));
      if (index < 0) throw noChoice(name, wordsOf(value));
      return fillField(document, path, index);
    },
  };
}
const EMPTY = '\u2002'.repeat(5);          // what Word shows in a field without a text
