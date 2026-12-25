// What is stored for a field beside its text ([MS-DOC] 2.9.158): the settings of the old form fields (2.9.78, FFData), and
// what an add-in keeps with its fields.
import { Reader } from '../../core/image/reader.ts';
import { decodeText } from '../../core/package/codepage.ts';
import { escapeAttribute } from '../../core/package/xml.ts';
import type { FormField } from '../model.ts';
import { Bytes } from './bytes.ts';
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

const text = (reader: Reader): string => {
  const result = decodeText(reader.bytes(reader.u16() * 2), 1200);
  reader.skip(2);
  return result;
};

export function readForm(data: Uint8Array): FormField | undefined {
  const reader = new Reader(data);
  try {
    if (reader.u32() !== VERSION) return undefined;
    const bits = reader.u16(), most = reader.u16(), size = reader.u16(), type = TYPES[bits & 3], result = (bits >> 2) & 31;
    if (!type) return undefined;
    const name = text(reader), start = type === 'text' ? text(reader) : reader.u16(), format = text(reader);
    const [help, status, entry, exit] = [text(reader), text(reader), text(reader), text(reader)];
    const extra = [
      bits & RECALCULATE && '<w:calcOnExit/>', entry && `<w:entryMacro w:val="${escapeAttribute(entry)}"/>`, exit && `<w:exitMacro w:val="${escapeAttribute(exit)}"/>`,
      help && bits & OWN_HELP && `<w:helpText w:type="text" w:val="${escapeAttribute(help)}"/>`, status && bits & OWN_STATUS && `<w:statusText w:type="text" w:val="${escapeAttribute(status)}"/>`,
    ].filter(Boolean).join('');
    const form: Mutable<FormField> = { type, ...(name && { name }), enabled: !(bits & PROTECTED), ...(extra && { extra }) };
    if (type === 'text') {
      const input = INPUTS[(bits >> 11) & 7];
      Object.assign(form, { ...(input && { input }), ...(start && { default: start }), ...(most && { maxLength: most }), ...(format && { format }) });
    } else if (type === 'checkbox') Object.assign(form, { default: start === 1, ...(result !== UNDEFINED && { checked: result === 1 }), ...(bits & EXACT_SIZE && size && { size: size / 2 }) });
    else Object.assign(form, { default: start, ...(result !== UNDEFINED && { selected: result }), entries: readStrings(data.subarray(reader.at)).texts });
    return form;
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

export function writeForm({ type, name = '', enabled = true, checked, default: start, entries = [], selected, input, maxLength = 0, format = '', size, extra = '' }: FormField): Uint8Array {
  const to = new Bytes(), string = (value: string): void => { to.u16(value.length).text(value).u16(0); };
  const kept = (element: string): string => unescape(new RegExp(`<w:${element} [^>]*?w:val="([^"]*)"`).exec(extra)?.[1] ?? '');
  const help = kept('helpText'), status = kept('statusText');
  const result = type === 'checkbox' ? (checked === undefined ? UNDEFINED : Number(checked)) : type === 'dropdown' ? selected ?? UNDEFINED : 0;
  to.u32(VERSION);
  to.u16(TYPES.indexOf(type) | (result << 2) | (help ? OWN_HELP : 0) | (status ? OWN_STATUS : 0) | (enabled ? 0 : PROTECTED) | (size === undefined ? 0 : EXACT_SIZE)
    | (type === 'text' ? Math.max(0, INPUTS.indexOf(input)) << 11 : 0) | (extra.includes('<w:calcOnExit') ? RECALCULATE : 0) | (type === 'dropdown' ? HAS_LIST : 0));
  to.u16(type === 'text' ? maxLength : 0, Math.round((size ?? 10) * 2));
  string(name);
  if (type === 'text') string(String(start ?? ''));
  else to.u16(Number(start) || 0);
  for (const value of [type === 'text' ? format : '', help, status, kept('entryMacro'), kept('exitMacro')]) string(value);
  if (type === 'dropdown') to.bytes(writeStrings(entries));
  return to.take();
}
const unescape = (value: string): string => value.replace(/&(amp|lt|gt|quot|#(\d+)|#x([\da-f]+));/gi, (whole, name: string, decimal?: string, hex?: string) =>
  (decimal ? String.fromCodePoint(Number(decimal)) : hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : { amp: '&', lt: '<', gt: '>', quot: '"' }[name.toLowerCase()] ?? whole));
