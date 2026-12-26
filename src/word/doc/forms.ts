// What is stored for a field beside its text ([MS-DOC] 2.9.158): the settings of the old form fields (2.9.78, FFData), and
// what an add-in keeps with its fields.
import { Reader } from '../../core/image/reader.ts';
import { decodeText } from '../../core/package/codepage.ts';
import { escapeAttribute } from '../../core/package/xml.ts';
import type { FormField } from '../model.ts';
import { Bytes } from './bytes.ts';
import { attributeOf } from './extra.ts';
import { readStrings, writeStrings } from './plc.ts';
import type { Mutable } from './sprm.ts';

const TYPES = ['text', 'checkbox', 'dropdown'] as const, INPUTS = [undefined, 'number', 'date', 'currentDate', 'currentTime', 'calculated'] as const;
const UNDEFINED = 25, VERSION = 0xffffffff, HEADER = 0x44;
const PROTECTED = 0x200, EXACT_SIZE = 0x400, RECALCULATE = 0x4000, HAS_LIST = 0x8000, OWN_HELP = 0x80, OWN_STATUS = 0x100;

// The data in the Data stream.
export function binaryData(data: Uint8Array, at: number): Uint8Array | undefined {
  if (at + HEADER > data.length) return undefined;
  const reader = new Reader(data, at), length = reader.u32(), header = reader.u16();
  return length > header && at + length <= data.length ? data.subarray(at + header, at + length) : undefined;
}
export const wrapBinary = (content: Uint8Array): Uint8Array => new Bytes().u32(HEADER + content.length).u16(HEADER).zeros(HEADER - 6).bytes(content).take();

export function readForm(data: Uint8Array, codepage = 1252): FormField | undefined {
  const reader = new Reader(data);
  try {
    // What a file has kept from Word 95 is without a version, and has strings of one byte for each letter after two more bytes.
    const isOld = reader.u32() !== VERSION;
    if (isOld) reader.seek(0);
    const text = (): string => {
      const result = isOld ? decodeText(reader.bytes(reader.u8()), codepage) : decodeText(reader.bytes(reader.u16() * 2), 1200);
      if (isOld ? reader.u8() : reader.u16()) throw new RangeError('A string of a form field does not end');
      return result;
    };
    const bits = reader.u16(), most = reader.u16(), size = reader.u16(), type = TYPES[bits & 3], result = (bits >> 2) & 31;
    if (!type || (isOld && reader.u16())) return undefined;
    const name = text(), start = type === 'text' ? text() : reader.u16(), format = text(), [help, status, entry, exit] = [text(), text(), text(), text()];
    const extra = [
      bits & RECALCULATE && '<w:calcOnExit/>', entry && `<w:entryMacro w:val="${escapeAttribute(entry)}"/>`, exit && `<w:exitMacro w:val="${escapeAttribute(exit)}"/>`,
      help && bits & OWN_HELP && `<w:helpText w:type="text" w:val="${escapeAttribute(help)}"/>`, status && bits & OWN_STATUS && `<w:statusText w:type="text" w:val="${escapeAttribute(status)}"/>`,
    ].filter(Boolean).join('');
    const form: Mutable<FormField> = { type, ...(name && { name }), enabled: !(bits & PROTECTED), ...(extra && { extra }) };
    if (type === 'text') {
      const input = INPUTS[(bits >> 11) & 7];
      Object.assign(form, { ...(input && { input }), ...(start && { default: start }), ...(most && { maxLength: most }), ...(format && { format }) });
    } else if (type === 'checkbox') Object.assign(form, { default: start === 1, ...(result !== UNDEFINED && { checked: result === 1 }), ...(bits & EXACT_SIZE && size && { size: size / 2 }) });
    else Object.assign(form, { default: start, ...(result !== UNDEFINED && { selected: result }), entries: readStrings(data.subarray(reader.at), codepage).texts });
    return form;
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

// So many characters may each have at most, and a list so many entries.
const MOST = { name: 20, default: 255, format: 64, help: 255, status: 138, macro: 32 };
export const MOST_ENTRIES = 25;

export function writeForm({ type, name = '', enabled = true, checked, default: start, entries = [], selected, input, maxLength = 0, format = '', size, extra = '' }: FormField): Uint8Array {
  const to = new Bytes(), string = (value: string, most: number): void => { const short = value.slice(0, most); to.u16(short.length).text(short).u16(0); };
  const kept = (element: string): string => attributeOf(new RegExp(`<w:${element} [^>]*>`).exec(extra)?.[0] ?? '', 'val');
  const choices = entries.slice(0, MOST_ENTRIES), choice = (index: number): number => (choices[index] === undefined ? 0 : index);
  const help = kept('helpText'), status = kept('statusText');
  const result = type === 'checkbox' ? (checked === undefined ? UNDEFINED : Number(checked)) : type === 'dropdown' ? (selected === undefined ? UNDEFINED : choice(selected)) : 0;
  to.u32(VERSION);
  to.u16(TYPES.indexOf(type) | (result << 2) | (help ? OWN_HELP : 0) | (status ? OWN_STATUS : 0) | (enabled ? 0 : PROTECTED) | (size === undefined ? 0 : EXACT_SIZE)
    | (type === 'text' ? Math.max(0, INPUTS.indexOf(input)) << 11 : 0) | (extra.includes('<w:calcOnExit') ? RECALCULATE : 0) | (type === 'dropdown' ? HAS_LIST : 0));
  to.u16(type === 'text' ? maxLength : 0, Math.round((size ?? 10) * 2));
  string(name, MOST.name);
  if (type === 'text') string(String(start ?? ''), MOST.default);
  else to.u16(type === 'dropdown' ? choice(Number(start)) : Number(start) || 0);
  string(type === 'text' ? format : '', MOST.format);
  string(help, MOST.help);
  string(status, MOST.status);
  for (const macro of ['entryMacro', 'exitMacro']) string(kept(macro), MOST.macro);
  if (type === 'dropdown') to.bytes(writeStrings(choices));
  return to.take();
}
