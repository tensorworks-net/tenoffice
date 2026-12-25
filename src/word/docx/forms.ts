// Old form fields: w:ffData in the w:fldChar that begins FORMTEXT, FORMCHECKBOX and FORMDROPDOWN.
import { entryOf } from '../../core/entries.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import type { FormField } from '../model.ts';
import { flag, isOn, property, readProps, text, value, words, writeChildren, writeFlag, type Codecs, type Mutable } from './codec.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { halfPoints, integer, toHalfPoints } from './values.ts';

type Input = NonNullable<FormField['input']>;
const INPUTS = words<Input>({ number: 'number', date: 'date', currentTime: 'currentTime', currentDate: 'currentDate', calculated: 'calculated' });

const COMMON: Codecs<FormField> = {
  'w:name': value('name', String, (name) => String(name).slice(0, 65)), // Word takes no longer ones
  'w:label': null,
  'w:tabIndex': null,
  'w:enabled': flag('enabled'),
  'w:calcOnExit': null, 'w:entryMacro': null, 'w:exitMacro': null, 'w:helpText': null, 'w:statusText': null,
};
const CHECKBOX: Codecs<FormField> = {
  'w:size': value('size', halfPoints, toHalfPoints),
  'w:sizeAuto': { read() {}, write: ({ size }, name) => (size === undefined ? writeFlag(name, true) : undefined) },
  'w:default': property('default', (element) => isOn(element.attributes['w:val']), (on, name) => writeFlag(name, on === true)),
  'w:checked': flag('checked'),
};
const DROPDOWN: Codecs<FormField> = {
  'w:result': value('selected', integer, String),
  'w:default': value('default', integer, (index) => Number(index) || 0),
};
const TEXT: Codecs<FormField> = {
  'w:type': value('input', INPUTS.read, INPUTS.write),
  'w:default': value('default', (inner) => inner, String),
  'w:maxLength': value('maxLength', integer, String),
  'w:format': text('format'),
};
const KINDS = [['w:checkBox', 'checkbox', CHECKBOX], ['w:ddList', 'dropdown', DROPDOWN], ['w:textInput', 'text', TEXT]] as const;

export function readForm(data: XmlElement | undefined, context: ReadContext): FormField | undefined {
  if (!data) return undefined;
  const [name, type, codecs] = KINDS.find(([kind]) => child(data, kind)) ?? KINDS[2];
  const { extra, ...common } = readProps<FormField>({ ...data, children: data.children.filter((node) => typeof node !== 'object' || !('name' in node) || node.name !== name) }, COMMON, context);
  const form: Mutable<FormField> = { ...common, type };
  const own = child(data, name);
  for (const element of elements(own)) entryOf(codecs, element.name)?.read(element, form, context);
  const entries = [...elements(own, 'w:listEntry')].map((entry) => entry.attributes['w:val'] ?? '');
  if (entries.length) form.entries = entries;
  if (extra) form.extra = extra;
  return form;
}

export function writeForm(form: FormField, context: WriteContext): XmlElement {
  const [name, , codecs] = KINDS.find(([, type]) => type === form.type)!;
  const own = xml(name, null, writeChildren({ ...form, extra: undefined } as unknown as FormField, codecs, context), form.entries?.map((entry) => xml('w:listEntry', { 'w:val': entry })));
  return xml('w:ffData', null, writeChildren(form, COMMON, context), own);
}
