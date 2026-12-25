// Links as Office keeps them outside XML (MS-OSHARED 2.3.7): the address is a "moniker", an object of Windows' that names
// a page, or a file by its path.
import type { Hyperlink } from '../../core/text/properties.ts';
import { readGuid, writeGuid } from '../../core/package/cfb.ts';
import { decodeText } from '../../core/package/codepage.ts';
import type { Reader, Writer } from '../../core/ole/biff/bytes.ts';

const HAS_ADDRESS = 1, IS_ABSOLUTE = 2, HAS_PLACE = 8, HAS_NAME = 0x10, HAS_FRAME = 0x80, IS_TEXT = 0x100;
const STANDARD_LINK = '79EAC9D0-BAF9-11CE-8C82-00AA004BA90B', URL_MONIKER = '79EAC9E0-BAF9-11CE-8C82-00AA004BA90B';
const FILE_MONIKER = '00000303-0000-0000-C000-000000000046',
  COMPOSITE = '00000309-0000-0000-C000-000000000046', ITEM = '00000304-0000-0000-C000-000000000046';
const ANTI = '00000305-0000-0000-C000-000000000046';

const idOf = (reader: Reader): string => readGuid(reader.bytes(16), 0).toUpperCase();
const upToZero = (text: string): string => text.replace(/\0.*$/s, '');
const string = (reader: Reader): string => upToZero(reader.utf16(reader.u32()));

export function readHyperlink(reader: Reader): { readonly link: Hyperlink; readonly name?: string } {
  const flags = reader.skip(20).u32();     // after the id of the class and a version
  const name = flags & HAS_NAME ? string(reader) : '', frame = flags & HAS_FRAME ? string(reader) : '';
  const address = !(flags & HAS_ADDRESS) ? '' : flags & IS_TEXT ? addressOf(string(reader)) : moniker(reader);
  const place = flags & HAS_PLACE ? string(reader) : '';
  return {
    link: { ...(address && { url: address }), ...(place && { anchor: place }), ...(frame && { target: frame }) },
    ...(name && { name }),
  };
}

// A path of Windows as xlsx has it. `ups` is how far up it begins.
const addressOf = (path: string, ups = ''): string =>
  (/^(?:[a-z]:|\\\\)/i.test(path) ? `file:///${path}` : /^[a-z][\w+.-]+:/i.test(path) ? path : ups + path.replaceAll('\\', '/'));

function moniker(reader: Reader): string {
  const kind = idOf(reader);
  if (kind === URL_MONIKER) return upToZero(reader.sub(reader.u32()).text());
  if (kind === FILE_MONIKER) {
    const ups = reader.u16(), short = upToZero(decodeText(reader.bytes(reader.u32()), 1252)), size = reader.skip(24).u32();
    const path = size > 6 ? reader.sub(size).skip(6).text() : short;
    return addressOf(path, '../'.repeat(ups));
  }
  if (kind === COMPOSITE) return Array.from({ length: Math.min(reader.u32(), 16) }, () => moniker(reader)).join('');
  if (kind === ANTI) return '../'.repeat(Math.min(reader.u32(), 64));
  if (kind === ITEM) {
    reader.skip(reader.u32());
    return upToZero(decodeText(reader.bytes(reader.u32()), 1252));
  }
  throw new RangeError('A link of an unknown kind');
}

// ---- writing ----

const writeString = (out: Writer, text: string): Writer => out.u32(text.length + 1).utf16(text).u16(0);

export function writeHyperlink(out: Writer, { url, anchor, target }: Hyperlink, name?: string): Writer {
  const file = url === undefined ? undefined : filePath(url);
  const isAbsolute = url !== undefined && (file === undefined || /^(?:[a-z]:|\\\\)/i.test(file));
  out.bytes(writeGuid(STANDARD_LINK)).u32(2);
  out.u32((url === undefined ? 0 : HAS_ADDRESS) | (isAbsolute ? IS_ABSOLUTE : 0) | (anchor ? HAS_PLACE : 0)
    | (name ? HAS_NAME | 4 : 0) | (target ? HAS_FRAME : 0));
  if (name) writeString(out, name);
  if (target) writeString(out, target);
  if (file !== undefined) {
    const ups = /^(?:\.\.\\)*/.exec(file)![0].length / 3, path = file.slice(ups * 3), short = path.replace(/[^\x20-\x7e]/g, '?');
    out.bytes(writeGuid(FILE_MONIKER)).u16(ups).u32(short.length + 1).latin(short).u8(0).u16(0xffff).u16(0xdead).zeros(20);
    if (short === path) out.u32(0);
    else out.u32(path.length * 2 + 6).u32(path.length * 2).u16(3).utf16(path);
  } else if (url !== undefined) out.bytes(writeGuid(URL_MONIKER)).u32(url.length * 2 + 2).utf16(url).u16(0);
  if (anchor) writeString(out, anchor);
  return out;
}

// The path of a file in the manner of Windows, or undefined for an address of another kind.
function filePath(url: string): string | undefined {
  if (/^file:/i.test(url)) return url.replace(/^file:(?:\/{3}(?=[a-z]:|\\\\))?/i, '').replaceAll('/', '\\');
  return /^[a-z][\w+.-]+:/i.test(url) ? undefined : url.replaceAll('/', '\\');
}
