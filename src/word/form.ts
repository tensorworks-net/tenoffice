// Filling in a form, and reading what others have filled in. Content controls go by their tag, or by their title if they have
// none, and the fields of older forms by their name.
import { applyAll, get, type Op, type Path } from '../core/document/op.ts';
import { markersIn, textsIn } from '../core/text/edit/index.ts';
import { LINE_BREAK, textLength } from '../core/text/text.ts';
import { promptOf } from './content.ts';
import { builtInStyle } from './edit/context.ts';
import { fillControl, placeOf, setFormField, tickControl, type ControlPlace } from './edit/controls.ts';
import { formatDate, isoDate } from './fields/pictures.ts';
import { textBetween } from './fields/survey.ts';
import type { ControlStart, FieldStart, FormField, TableCell, WordDocument } from './model.ts';

export type FormValue = string | boolean | Date;

interface Place {
  readonly name: string;
  readonly value: string | boolean;
  fill(value: FormValue): readonly Op[];
}

// What is in each place: whether a box is ticked, the value of what was chosen, a day as '2026-05-07', and otherwise the text.
// Where nothing has been filled in that is ''. Of several places of one name the first counts.
export function formValues(document: WordDocument): Record<string, string | boolean> {
  const values = new Map<string, string | boolean>();
  for (const { name, value } of placesIn(document)) if (!values.has(name)) values.set(name, value);
  return Object.fromEntries(values);
}

// The form with these values in all places of their names; other names are passed over. '' empties a place again. A choice
// that a list does not have is an error.
export function fillForm(document: WordDocument, values: Readonly<Record<string, FormValue>>): WordDocument {
  for (const [name, value] of Object.entries(values)) {
    // One after the other, for each moves those behind it.
    for (let i = 0, place; (place = placesIn(document).filter((one) => one.name === name)[i]); i++) document = applyAll(document, place.fill(value));
  }
  return document;
}

function placesIn(document: WordDocument): Place[] {
  return [...textsIn({ body: document.body, headers: document.headers })].flatMap(({ path, text }): Place[] => {
    const inside = markersIn(text).pairs.flatMap((pair): Place[] => {
      if (pair.embed.type === 'controlStart') return controlPlace(document, placeOf(path, pair));
      const { form } = pair.embed as FieldStart;
      return form?.name ? [fieldPlace(document, [...path, pair.start], form, textBetween(text, pair.start + 1, pair.end))] : [];
    });
    if (path.at(-3) !== 'cells') return inside;
    // A control around a cell stands with the cell.
    const own = path.slice(0, -1), controls = (get(document, own) as TableCell).props.controls?.start ?? [];
    return [...controls.flatMap((control, i) => controlPlace(document, { path: [...own, 'props', 'controls', 'start', i], control, holder: path, from: 0, to: textLength(text) - 1 })), ...inside];
  });
}

// ---- content controls ----

const FILLED: ReadonlySet<ControlStart['kind']> = new Set(['text', 'richText', 'checkbox', 'dropdown', 'comboBox', 'date']);

function controlPlace(document: WordDocument, place: ControlPlace): Place[] {
  const { control, holder, from, to } = place, { kind, items = [], date } = control, name = control.tag || control.alias;
  if (!name || !FILLED.has(kind)) return [];
  const shown = control.placeholder ? '' : textBetween(get(document, holder) as Parameters<typeof textBetween>[0], from, to).replaceAll(LINE_BREAK, '\n').replace(/\n$/, '');
  return [{
    name,
    value: kind === 'checkbox' ? control.checked ?? false : (shown && kind === 'date' && date?.value?.slice(0, 10)) || (items.find(({ text }) => text === shown)?.value ?? shown),
    fill(value) {
      if (kind === 'checkbox') return tickControl(document, place, value === true);
      const { value: _, ...undated } = date ?? {}, change = kind === 'date' ? { date: undated } : {};
      if (value === '') {
        const style = builtInStyle(document, 'PlaceholderText');
        return control.placeholder ? [] : [...style.ops, ...fillControl(document, place, promptOf(kind), { ...change, placeholder: true }, { style: style.id })];
      }
      const day = kind !== 'date' ? undefined : value instanceof Date ? value : isoDate(String(value));
      if (day) return fillControl(document, place, formatDate(day, date?.format || 'M/d/yyyy', date?.language ?? 'en-US'), { date: { ...undated, value: `${dayOf(day)}T00:00:00Z` } });
      const said = textOf(value), item = items.find((one) => one.value === said) ?? items.find((one) => one.text === said);
      if (kind === 'dropdown' && !item) throw noChoice(name, said);
      return fillControl(document, place, (item?.text ?? said).replaceAll('\n', LINE_BREAK), change);
    },
  }];
}

const noChoice = (name: string, value: string): RangeError => new RangeError(`"${value}" is not among the choices of "${name}"`);
const textOf = (value: FormValue): string => (value instanceof Date ? dayOf(value) : String(value));
const dayOf = (date: Date): string => formatDate(date, 'yyyy-MM-dd', 'en-US');

// ---- fields ----

function fieldPlace(document: WordDocument, path: Path, form: FormField, shown: string): Place {
  const { name = '', type, entries = [] } = form;
  return {
    name,
    value: type === 'checkbox' ? form.checked ?? form.default === true : type === 'dropdown' ? entries[form.selected ?? Number(form.default ?? 0)] ?? '' : shown.trim(),
    fill(value) {
      if (type === 'checkbox') return setFormField(document, path, value === true);
      if (type === 'text') return setFormField(document, path, textOf(value) || EMPTY);
      const index = entries.indexOf(textOf(value));
      if (index < 0) throw noChoice(name, textOf(value));
      return setFormField(document, path, index);
    },
  };
}
const EMPTY = '\u2002'.repeat(5);          // what Word shows in a field without a text
