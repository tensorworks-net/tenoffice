// What is filled in: content controls (loext:content-control), lists to choose from (text:drop-down), and the form fields
// of old Word files, which LibreOffice has as marks with parameters (field:fieldmark).
import { entryOf } from '../../core/entries.ts';
import { boolean, defined, integer, words, type Mutable } from '../../core/odf/values.ts';
import { elements, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { ControlStart, FieldStart, FormField } from '../model.ts';

type Kind = ControlStart['kind'];
const KINDS: readonly (readonly [string, Kind])[] = [
  ['loext:checkbox', 'checkbox'], ['loext:dropdown', 'dropdown'], ['loext:combobox', 'comboBox'], ['loext:date', 'date'], ['loext:picture', 'picture'], ['loext:plain-text', 'text'],
];
const LOCKS = words<NonNullable<ControlStart['lock']>>({ contentLocked: 'content', sdtLocked: 'control', sdtContentLocked: 'both' });
const APPEARANCE = words<NonNullable<ControlStart['appearance']>>({ boundingBox: 'box', tags: 'tags', hidden: 'none' });

export function readControl(element: XmlElement): ControlStart {
  const { attributes } = element, get = (name: string): string | undefined => attributes[`loext:${name}`] || undefined;
  const kind = KINDS.find(([name]) => entryOf(attributes, name) === 'true')?.[1] ?? 'richText';
  const items = [...elements(element, 'loext:list-item')].map(({ attributes: item }) => ({ text: item['loext:display-text'] ?? item['loext:value'] ?? '', value: item['loext:value'] ?? '' }));
  const [on, off] = [get('checked-state'), get('unchecked-state')];
  return defined<ControlStart>({
    type: 'controlStart', kind, id: get('id'), alias: get('alias'), tag: get('tag'), lock: LOCKS.read(get('lock')), placeholder: boolean(get('showing-place-holder')) || undefined, checked: kind === 'checkbox' ? get('checked') === 'true' : undefined,
    items: items.length ? items : undefined, symbols: on !== undefined && off !== undefined ? { checked: { text: on }, unchecked: { text: off } } : undefined, appearance: APPEARANCE.read(get('appearance')),
    date: kind === 'date' ? defined({ value: get('current-date'), format: get('date-format'), language: get('date-rfc-language-tag') }) : undefined,
    extra: kept(element, /^loext:(checkbox|dropdown|combobox|date|picture|plain-text|id|alias|tag|lock|showing-place-holder|checked|checked-state|unchecked-state|appearance|current-date|date-format|date-rfc-language-tag)$/),
  });
}
function kept({ name, attributes }: XmlElement, known: RegExp): string | undefined {
  const rest = Object.fromEntries(Object.entries(attributes).filter(([own]) => !known.test(own)));
  return Object.keys(rest).length ? serialize(xml(name, rest)) : undefined;
}

export function writeControl(control: ControlStart, more: Readonly<Record<string, string>> = {}): Pick<XmlElement, 'name' | 'attributes' | 'children'> {
  const { kind, id, alias, tag, lock, placeholder, checked, items = [], symbols, appearance, date } = control, name = KINDS.find(([, own]) => own === kind)?.[0];
  return xml('loext:content-control', {
    ...more, 'loext:showing-place-holder': placeholder ? 'true' : undefined, ...(name && { [name]: 'true' }), 'loext:id': id !== undefined && /^-?\d+$/.test(id) ? id : undefined, 'loext:alias': alias, 'loext:tag': tag, 'loext:lock': lock && LOCKS.write(lock),
    ...(kind === 'checkbox' && { 'loext:checked': checked ? 'true' : undefined, 'loext:checked-state': symbols?.checked.text ?? '☒', 'loext:unchecked-state': symbols?.unchecked.text ?? '☐' }),
    ...(kind === 'date' && { 'loext:date-format': date?.format, 'loext:date-rfc-language-tag': date?.language, 'loext:current-date': date?.value }), 'loext:appearance': appearance && APPEARANCE.write(appearance),
  }, items.map(({ text, value }) => xml('loext:list-item', { 'loext:display-text': text, 'loext:value': value })));
}

// ---- lists to choose from ----

export function readDropDown(element: XmlElement): { readonly control: ControlStart; readonly shown: string } {
  const labels = [...elements(element, 'text:label')], chosen = labels.find(({ attributes }) => attributes['text:current-selected'] === 'true');
  const items = labels.map(({ attributes }) => ({ text: attributes['text:value'] ?? '', value: attributes['text:value'] ?? '' }));
  const own = element.children.filter((node) => typeof node === 'string').join('');
  return {
    control: { type: 'controlStart', kind: 'dropdown', ...(element.attributes['text:name'] && { alias: element.attributes['text:name'] }), ...(items.length && { items }), extra: serialize(xml('text:drop-down', element.attributes)) },
    shown: own || (chosen?.attributes['text:value'] ?? ''),
  };
}

export const writeDropDown = ({ alias, items = [] }: ControlStart, attributes: Readonly<Record<string, string>>, shown: string): XmlElement =>
  xml('text:drop-down', { ...attributes, 'text:name': alias ?? '' }, items.map(({ value }) => xml('text:label', { 'text:value': value, 'text:current-selected': value === shown ? 'true' : undefined })), shown);

// ---- marks of old forms ----

const TYPE = 'vnd.oasis.opendocument.field.', INPUTS = words<NonNullable<FormField['input']>>({ number: 'number', date: 'date', currentTime: 'currentTime', currentDate: 'currentDate', calculated: 'calculated' });
const NAMES: Readonly<Record<string, FormField['type']>> = { FORMTEXT: 'text', FORMCHECKBOX: 'checkbox', FORMDROPDOWN: 'dropdown' };

// The parameters say what a mark is; there may be more than one of a name.
export function readFieldMark(element: XmlElement): FieldStart | ControlStart {
  const own = element.attributes['field:type'] ?? '', type = own.startsWith(TYPE) ? own.slice(TYPE.length) : undefined, params = new Map<string, string[]>();
  for (const { attributes } of elements(element, 'field:param')) {
    const name = attributes['field:name'] ?? '', values = params.get(name);
    if (values) values.push(attributes['field:value'] ?? '');
    else params.set(name, [attributes['field:value'] ?? '']);
  }
  const get = (name: string): string | undefined => params.get(name)?.[0] || undefined, extra = serialize(xml(element.name, element.attributes, [...elements(element, 'field:param')])), name = element.attributes['text:name'] || undefined;
  if (type === 'FORMDATE') {
    return defined<ControlStart>({
      type: 'controlStart', kind: 'date', alias: undefined, tag: name, date: defined({ value: get('DateField_CurrentDate'), format: get('DateField_DateFormat'), language: get('DateField_DateFormat_Language') }), extra,
    });
  }
  const kind = type === undefined ? undefined : entryOf(NAMES, type);
  if (!kind) return { type: 'fieldStart', instruction: ` ${(type === undefined ? own : get(`${TYPE}code`) ?? '').trim()} `, extra };
  const form: Mutable<FormField> = defined<FormField>({
    type: kind, name: get('Name') ?? get('Checkbox_Name') ?? name, input: INPUTS.read(get('Type')), maxLength: integer(get('MaxLength')), format: get('Format'), default: kind === 'text' ? get('Content') : undefined,
  });
  if (kind === 'checkbox') form.checked = get('Checkbox_Checked') === 'true';
  if (kind === 'dropdown') Object.assign(form, { entries: params.get('Dropdown_ListEntry') ?? [], ...(get('Dropdown_Selected') && { selected: integer(get('Dropdown_Selected')) ?? 0 }) });
  return { type: 'fieldStart', instruction: ` ${type} `, form, extra };
}

// The type and the parameters that say what a field of Word's is, in an element of the given name.
export function writeFieldMark(field: FieldStart, name: string, mark: string): XmlElement {
  const { form, instruction } = field, params: (readonly [string, string | undefined])[] = [];
  if (form?.type === 'text') params.push(['Name', form.name], ['Type', form.input && INPUTS.write(form.input)], ['MaxLength', form.maxLength === undefined ? undefined : String(form.maxLength)], ['Content', form.default === undefined ? undefined : String(form.default)], ['Format', form.format]);
  if (form?.type === 'checkbox') params.push(['Checkbox_Name', form.name], ['Checkbox_Checked', (form.checked ?? form.default) === true ? 'true' : undefined]);
  if (form?.type === 'dropdown') params.push(['Name', form.name], ...(form.entries ?? []).map((entry) => ['Dropdown_ListEntry', entry] as const), ['Dropdown_Selected', form.selected === undefined ? undefined : String(form.selected)]);
  if (!form) params.push([`${TYPE}code`, instruction.trim()]);
  const type = form ? Object.keys(NAMES).find((key) => entryOf(NAMES, key) === form.type)! : 'UNHANDLED';
  return xml(name, { 'text:name': mark, 'field:type': `${TYPE}${type}` }, params.flatMap(([own, value]) => (value === undefined ? [] : [xml('field:param', { 'field:name': own, 'field:value': value })])));
}

