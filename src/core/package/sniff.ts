// What kind of file it is, by looking inside. Names lie: "report.xls" is often a web page, and ".doc" may be RTF. A name
// only settles what the content leaves open: whether text is CSV or Markdown, whether a presentation is a show.
//
// As little as possible is read: the directory of a container and a small part of it, or the first few kilobytes.
import { entryOf } from '../entries.ts';
import { DocumentError } from '../error.ts';
import { otherApple, sniffApple } from './apple.ts';
import { isCfb, isEncryptedOoxml, readCfb, readStream, type CfbStorage } from './cfb.ts';
import { byMark, decode, withoutMark } from './encoding.ts';
import { APPS, extensionOf, found, isOoxml, mainType, ODF_TYPES, odfType, sniffZip, type FileFormat, type Sniffed } from './kinds.ts';
import { otherBytes, otherCompound, OTHERS, otherText, otherXml, otherZip, type OtherFormat } from './others.ts';
import { isZip } from './zip.ts';

export { appOf, extensionOf, type App, type FileFormat, type Sniffed } from './kinds.ts';
export type { OtherFormat };

const other = (format: OtherFormat | undefined): Sniffed | undefined => format && { format, noun: OTHERS[format] };

// Undefined for what is unknown. What is known and cannot be opened has no `app`, but a `noun`. `name` is the file's, if it has one.
export function sniff(data: Uint8Array, name = ''): Sniffed | undefined {
  const extension = extensionOf(name);
  try {
    if (isZip(data)) return sniffZip(data) ?? sniffApple(data) ?? other(otherApple(data, extension) ?? otherZip(data));
    if (isCfb(data)) return sniffCfb(readCfb(data), extension);
    return sniffBytes(data, extension) ?? sniffText(data, extension) ?? other(otherBytes(data));
  } catch (error) {
    if (error instanceof DocumentError) return undefined;
    throw error;
  }
}

// ---- compound files, and what was there before them ----

const FILE_PASS = 0x2f, TEMPLATE = 0x60;

function sniffCfb(root: CfbStorage, extension: string): Sniffed | undefined {
  if (isEncryptedOoxml(root)) return found([extension, `${extension}x`].find(isOoxml) ?? 'ooxml', { encrypted: true });
  const word = readStream(root, 'WordDocument', 32);
  if (word) return found((word[10] ?? 0) & 1 ? 'dot' : 'doc', (word[11] ?? 0) & 1 ? { encrypted: true } : {});
  if (readStream(root, 'PowerPoint Document', 0)) {
    const user = readStream(root, 'Current User', 16) ?? new Uint8Array(), token = [0xdf, 0xc4, 0xd1, 0xf3];
    const encrypted = token.every((byte, i) => user[12 + i] === byte);
    return found(extension === 'pps' || extension === 'pot' ? extension : 'ppt', encrypted ? { encrypted } : {});
  }
  if (readStream(root, 'PP40', 0)) return found('ppt'); // PowerPoint 4
  if (readStream(root, 'VisioDocument', 0)) return found(extension === 'vss' || extension === 'vst' ? extension : 'vsd');
  if (['NativeContent_MAIN', 'PerfectOffice_MAIN'].some((name) => isQuattro(readStream(root, name, 8)))) return found('quattro');
  const workbook = readStream(root, 'Workbook', 4096) ?? readStream(root, 'Book', 4096);
  return workbook ? sniffWorkbook(workbook) : other(otherCompound(root));
}

// What matters is in the first few records.
function sniffWorkbook(data: Uint8Array): Sniffed {
  let format: FileFormat = 'xls', encrypted = false;
  for (let at = 0, i = 0; at + 4 <= data.length && i < 8; i++) {
    const type = data[at]! | (data[at + 1]! << 8);
    if (type === FILE_PASS) encrypted = true;
    if (type === TEMPLATE) format = 'xlt';
    at += 4 + (data[at + 2]! | (data[at + 3]! << 8));
  }
  return found(format, encrypted ? { encrypted } : {});
}

// Word, Excel and PowerPoint before they used compound files begin with a number of their own.
const WORD_STARTS: ReadonlySet<number> = new Set([0xa59b, 0xa5db, 0xa5dc, 0xa5ec, 0xbe31]);
const EXCEL_STARTS: ReadonlySet<number> = new Set([0x0009, 0x0209, 0x0409, 0x0809]);
// The spreadsheets before Excel all begin with a record of two bytes or, later, of 26 for their version. Works has its own number for it.
const LOTUS_VERSIONS: ReadonlySet<number> = new Set([0x0404, 0x0405, 0x0406]), QUATTRO_VERSIONS: ReadonlySet<number> = new Set([0x5120, 0x5121, 0x1001, 0x1002, 0x1006, 0x1007]);
const isLotus = (start: number, length: number, version: number): boolean =>
  (length === 2 ? (start === 0 || start === 0xff) && LOTUS_VERSIONS.has(version) : start === 0 && length === 26 && version >= 0x1000 && version <= 0x1005);
function isQuattro(data: Uint8Array = new Uint8Array()): boolean {
  const [start, version] = [0, 4].map((at) => (data[at] ?? 0) | ((data[at + 1] ?? 0) << 8)) as [number, number];
  return start === 0 ? data[2] === 2 && data[3] === 0 && QUATTRO_VERSIONS.has(version) : start === 1 && String.fromCharCode(...data.subarray(4, 7)) === 'QPW';
}
const DBASE_VERSIONS: ReadonlySet<number> = new Set([0x02, 0x03, 0x04, 0x05, 0x30, 0x31, 0x32, 0x43, 0x63, 0x83, 0x8b, 0x8e, 0xcb, 0xf5, 0xfb]);

function sniffBytes(data: Uint8Array, extension: string): Sniffed | undefined {
  if (data.length < 16) return undefined;
  const start = data[0]! | (data[1]! << 8), next = data[2]! | (data[3]! << 8);
  // Visio 2 saved the drawing stream directly, before the compound file wrapper.
  if (start === 0x6956 && data.length >= 52 && data[0x24] === 0x14 && String.fromCharCode(...data.subarray(0, 20)) === 'Visio (TM) Drawing\r\n') return found(extension === 'vss' || extension === 'vst' ? extension : 'vsd');
  if (WORD_STARTS.has(start)) return found('doc');
  if ((start === 0xdeed && next === 0x0bad) || (start === 0xad0b && next === 0xedde)) return found('ppt'); // PowerPoint 3, of Windows or the Macintosh
  if (isLotus(start, next, data[4]! | (data[5]! << 8))) return found('lotus');
  if (isQuattro(data)) return found('quattro');
  if (EXCEL_STARTS.has(start) && next >= 4 && next <= 16) return sniffWorkbook(data);
  // The day it was changed, the length of the header, and a 13 at the end of the list of fields.
  const header = data[8]! | (data[9]! << 8);
  const isDbase = DBASE_VERSIONS.has(data[0]!) && data[2]! <= 12 && data[3]! <= 31 && header > 32;
  return isDbase && [header - 1, header - 264].some((at) => at % 32 === 0 && data[at] === 13) ? found('dbf') : undefined;
}

// ---- text ----

const LOOKED_AT = 1 << 14;
const TEXT_NAMES: Readonly<Record<string, FileFormat>> = {
  csv: 'csv', tsv: 'tsv', tab: 'tsv', md: 'md', markdown: 'md', txt: 'txt', text: 'txt', log: 'txt', slk: 'slk', sylk: 'slk', prn: 'prn',
  html: 'html', htm: 'html', xhtml: 'html', mht: 'mht', mhtml: 'mht', excalidraw: 'excalidraw',
};

function decodeStart(data: Uint8Array): string {
  const head = data.subarray(0, LOOKED_AT);
  return decode(head, byMark(head) ?? withoutMark(head) ?? 'utf-8');
}

// What follows the declaration, instructions and comments at the start. Step by step, for a pattern that repeats comments
// takes forever on a file with many.
function skipProlog(text: string): string {
  for (let at = 0; ;) {
    while (at < text.length && /[\s\ufeff]/.test(text[at]!)) at++;
    const end = text.startsWith('<!--', at) ? '-->' : text.startsWith('<?', at) ? '?>' : undefined, found = end ? text.indexOf(end, at + 2) : -1;
    if (!end) return text.slice(at);
    if (found < 0) return '';
    at = found + end.length;
  }
}

// In this order: the first that fits.
const TEXTS: readonly (readonly [test: RegExp, format: FileFormat])[] = [
  [/^\{\\u?rtf/, 'rtf'],
  [/^ID;P/, 'slk'],
  [/^\{[^]*?"type"\s*:\s*"excalidraw(?:\/clipboard)?"/, 'excalidraw'],
  [/^socialcalc:version:/i, 'eth'],
  [/^TABLE[ \t]*\r?\n[ \t]*0[ \t]*,[ \t]*1[ \t]*\r?\n/i, 'dif'],
  [/^(?:[\w-]+:.*(?:\r?\n[ \t].*)*\r?\n)*?(?:MIME-Version:|Content-Type:\s*multipart\/related)/i, 'mht'],
  [/^<(?:!doctype\s+html|html|head|body|meta|title|style|table|div|p|h[1-6]|ul|ol|span|font|b|center)\b/i, 'html'],
];

function sniffText(data: Uint8Array, extension: string): Sniffed | undefined {
  const text = decodeStart(data), named = entryOf(TEXT_NAMES, extension);
  const content = skipProlog(text), known = sniffXml(content, extension) ?? other(otherText(text));
  if (known) return known;
  const format = TEXTS.find(([test]) => test.test(content))?.[1];
  // Excel's web pages, and those that programs pass off as workbooks.
  const isSheet = (): boolean => /^xl/.test(extension) || /urn:schemas-microsoft-com:office:excel|Excel\.Sheet/.test(text);
  if (format === 'html') return found('html', isSheet() ? { app: 'sheets' } : {});
  if (format) return found(format);
  if (text.includes('\0')) return undefined;
  if (named) return found(named);
  if (!data.length || /^\s*<\?xml/.test(text) || /[\x01-\x08\x0e-\x1a]/.test(text)) return undefined;
  return found(guessText(text));
}

const FLAT: Partial<Record<FileFormat, FileFormat>> = { odt: 'fodt', ott: 'fodt', ods: 'fods', ots: 'fods', odp: 'fodp', otp: 'fodp' };

function sniffXml(text: string, extension: string): Sniffed | undefined {
  const root = /^<(?:[\w.-]+:)?([\w.-]+)([^>]*)/.exec(skipProlog(text.replace(/^<!DOCTYPE[^>[]*(?:\[[^\]]*\]\s*)?>/i, '')));
  if (!root) return undefined;
  const [, name = '', attributes = ''] = root;
  if (name === 'document' && attributes.includes('urn:oasis:names:tc:opendocument:xmlns:office:1.0')) {
    const body = /<office:(text|spreadsheet|presentation)\b/.exec(text)?.[1] ?? '';
    const format = odfType(attributes) ?? entryOf(ODF_TYPES, body);
    return format && found(FLAT[format] ?? format);
  }
  if (name === 'Workbook' && attributes.includes('urn:schemas-microsoft-com:office:spreadsheet')) return found('xml-excel2003');
  if (name === 'wordDocument' && attributes.includes('http://schemas.microsoft.com/office/word/2003/wordml')) return found('xml-word2003');
  if (name === 'VisioDocument') return found(extension === 'vsx' || extension === 'vtx' ? extension : 'vdx');
  if (name !== 'package' || !attributes.includes('http://schemas.microsoft.com/office/2006/xmlPackage')) return other(otherXml(name, attributes));
  const app = APPS[mainType(text) ?? 'docx'];
  return found(app === 'sheets' ? 'flat-xlsx' : app === 'slides' ? 'flat-pptx' : 'flat-docx');
}

const MARKDOWN = /^(?:#{1,6} \S|```|[-*] \[[ x]\] |\|? *:?-{3,}:? *\|)|\[[^\]\n]{1,200}\]\([^)\s]{1,300}\)|^(?:={3,}|-{3,})$/m;

// A table if its first lines have the same number of separators, some at least.
function guessText(text: string): FileFormat {
  const lines = text.split(/\r\n?|\n/).filter(Boolean).slice(0, 20), whole = lines.length > 2 ? lines.slice(0, -1) : lines; // the last may be cut off
  const regular = (separator: string): boolean => {
    const counts = whole.map((line) => line.replace(/"[^"]*"/g, '').split(separator).length);
    return whole.length > 1 && counts[0]! > 1 && counts.every((count) => count === counts[0]);
  };
  const tabs = whole.length > 1 && whole.every((line) => line.includes('\t')); // which are rare in other text
  return tabs ? 'tsv' : MARKDOWN.test(text) ? 'md' : regular(',') || regular(';') ? 'csv' : 'txt';
}
