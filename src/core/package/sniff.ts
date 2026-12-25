// What kind of file it is, by looking inside. Names lie: "report.xls" is often a web page, and ".doc" may be RTF. A name
// only settles what the content leaves open: whether text is CSV or Markdown, whether a presentation is a show.
//
// As little as possible is read: the directory of a container and a small part of it, or the first few kilobytes.
import { DocumentError } from '../error.ts';
import { isCfb, isEncryptedOoxml, readCfb, readStream, type CfbStorage } from './cfb.ts';
import { byMark, decode, withoutMark } from './encoding.ts';
import { isZip, readZip, type ZipEntry } from './zip.ts';

export type App = 'word' | 'sheets' | 'slides';

// The formats, and the application each is for. Those that begin with `xml-` are of Office 2003, those with `flat-`
// OOXML packages written as one XML file. `ooxml` has a password, and only behind that can be seen what it is.
const APPS = {
  docx: 'word', docm: 'word', dotx: 'word', dotm: 'word', doc: 'word', dot: 'word', rtf: 'word', odt: 'word', ott: 'word', fodt: 'word',
  'xml-word2003': 'word', 'flat-docx': 'word', html: 'word', mht: 'word', md: 'word', txt: 'word',
  xlsx: 'sheets', xlsm: 'sheets', xltx: 'sheets', xltm: 'sheets', xlsb: 'sheets', xls: 'sheets', xlt: 'sheets', ods: 'sheets', ots: 'sheets', fods: 'sheets',
  'xml-excel2003': 'sheets', 'flat-xlsx': 'sheets', csv: 'sheets', tsv: 'sheets', slk: 'sheets', dif: 'sheets', dbf: 'sheets',
  pptx: 'slides', pptm: 'slides', potx: 'slides', potm: 'slides', ppsx: 'slides', ppsm: 'slides', ppt: 'slides', pot: 'slides', pps: 'slides',
  odp: 'slides', otp: 'slides', fodp: 'slides', 'flat-pptx': 'slides',
  odg: undefined, pdf: undefined, ooxml: undefined,
} as const satisfies Record<string, App | undefined>;

export type FileFormat = keyof typeof APPS;

export interface Sniffed {
  readonly format: FileFormat;
  readonly app?: App;
  readonly encrypted?: boolean; // it takes a password
}

// Keys come out of files: 'constructor' is in no table.
const lookUp = (table: Readonly<Record<string, FileFormat>>, key: string): FileFormat | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);

const found = (format: FileFormat, more: Partial<Sniffed> = {}): Sniffed => {
  const app = APPS[format];
  return { format, ...(app && { app }), ...more };
};

// The application for a format, or for an extension, which is mostly the same.
export const appOf = (format: string): App | undefined => (Object.hasOwn(APPS, format) ? APPS[format as FileFormat] : undefined);

// In lower case, and empty if the name has none.
export const extensionOf = (name: string): string => (/\.([^./\\]+)$/.exec(name)?.[1] ?? '').toLowerCase();

// Undefined for what is none of these. `name` is the file's, if it has one.
export function sniff(data: Uint8Array, name = ''): Sniffed | undefined {
  const extension = extensionOf(name);
  try {
    return (isZip(data) ? sniffZip(data) : isCfb(data) ? sniffCfb(readCfb(data), extension) : sniffBytes(data)) ?? sniffText(data, extension);
  } catch (error) {
    if (error instanceof DocumentError) return undefined;
    throw error;
  }
}

// ---- packages ----

const MAIN_TYPES: Readonly<Record<string, FileFormat>> = {
  'openxmlformats-officedocument.wordprocessingml.document.main': 'docx', 'openxmlformats-officedocument.wordprocessingml.template.main': 'dotx',
  'ms-word.document.macroenabled.main': 'docm', 'ms-word.template.macroenabledtemplate.main': 'dotm',
  'openxmlformats-officedocument.spreadsheetml.sheet.main': 'xlsx', 'openxmlformats-officedocument.spreadsheetml.template.main': 'xltx',
  'ms-excel.sheet.macroenabled.main': 'xlsm', 'ms-excel.template.macroenabled.main': 'xltm', 'ms-excel.addin.macroenabled.main': 'xlsm',
  'ms-excel.sheet.binary.macroenabled.main': 'xlsb',
  'openxmlformats-officedocument.presentationml.presentation.main': 'pptx', 'openxmlformats-officedocument.presentationml.template.main': 'potx',
  'openxmlformats-officedocument.presentationml.slideshow.main': 'ppsx', 'ms-powerpoint.presentation.macroenabled.main': 'pptm',
  'ms-powerpoint.template.macroenabled.main': 'potm', 'ms-powerpoint.slideshow.macroenabled.main': 'ppsm', 'ms-powerpoint.addin.macroenabled.main': 'pptm',
};
const OOXML: ReadonlySet<string> = new Set(Object.values(MAIN_TYPES));
const isOoxml = (name: string): name is FileFormat => OOXML.has(name);
// Where there are no content types, or strange ones: the parts that Office always names like this.
const MAIN_PARTS: Readonly<Record<string, FileFormat>> = {
  'word/document.xml': 'docx', 'xl/workbook.xml': 'xlsx', 'xl/workbook.bin': 'xlsb', 'ppt/presentation.xml': 'pptx',
};

const ODF_TYPES: Readonly<Record<string, FileFormat>> = {
  text: 'odt', 'text-template': 'ott', 'text-master': 'odt', 'text-web': 'odt', spreadsheet: 'ods', 'spreadsheet-template': 'ots',
  presentation: 'odp', 'presentation-template': 'otp', graphics: 'odg', 'graphics-template': 'odg',
};
const FLAT: Partial<Record<FileFormat, FileFormat>> = { odt: 'fodt', ott: 'fodt', ods: 'fods', ots: 'fods', odp: 'fodp', otp: 'fodp' };

function mainType(text: string): FileFormat | undefined {
  for (const [, type] of text.matchAll(/["']application\/vnd\.([\w.-]+)\+?(?:xml)?["']/g)) {
    const format = lookUp(MAIN_TYPES, type!.toLowerCase());
    if (format) return format;
  }
  return undefined;
}

const odfType = (text: string): FileFormat | undefined => lookUp(ODF_TYPES, /application\/(?:vnd|x-vnd)\.oasis\.opendocument\.([a-z-]+)/.exec(text)?.[1] ?? '');

function sniffZip(data: Uint8Array): Sniffed | undefined {
  const entries = readZip(data);
  const text = (entry: ZipEntry | undefined): string => {
    try {
      return entry ? new TextDecoder().decode(entry.read()) : '';
    } catch (error) {
      if (error instanceof DocumentError) return ''; // damaged, but the names of the others may tell
      throw error;
    }
  };
  const names = new Map([...entries.keys()].map((name) => [name.toLowerCase().replace(/^\/+/, ''), name]));
  const part = (name: string): ZipEntry | undefined => entries.get(names.get(name) ?? '');

  const manifest = part('meta-inf/manifest.xml'), described = text(manifest);
  const odf = odfType(text(part('mimetype'))) ?? odfType(described);
  if (odf) return found(odf, described.includes('encryption-data') ? { encrypted: true } : {});
  const main = Object.keys(MAIN_PARTS).find((name) => names.has(name)) ?? '';
  const format = mainType(text(part('[content_types].xml'))) ?? MAIN_PARTS[main];
  return format && found(format);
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
  const workbook = readStream(root, 'Workbook', 4096) ?? readStream(root, 'Book', 4096);
  return workbook && sniffWorkbook(workbook);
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

// Word and Excel before they used compound files begin with a number of their own.
const WORD_STARTS: ReadonlySet<number> = new Set([0xa59b, 0xa5db, 0xa5dc, 0xa5ec, 0xbe31]);
const EXCEL_STARTS: ReadonlySet<number> = new Set([0x0009, 0x0209, 0x0409, 0x0809]);
const DBASE_VERSIONS: ReadonlySet<number> = new Set([0x02, 0x03, 0x04, 0x05, 0x30, 0x31, 0x32, 0x43, 0x63, 0x83, 0x8b, 0x8e, 0xcb, 0xf5, 0xfb]);

function sniffBytes(data: Uint8Array): Sniffed | undefined {
  if (data.length < 16) return undefined;
  const start = data[0]! | (data[1]! << 8), next = data[2]! | (data[3]! << 8);
  if (WORD_STARTS.has(start)) return found('doc');
  if (EXCEL_STARTS.has(start) && next >= 4 && next <= 16) return sniffWorkbook(data);
  // The day it was changed, the length of the header, and a 13 at the end of the list of fields.
  const header = data[8]! | (data[9]! << 8);
  const isDbase = DBASE_VERSIONS.has(data[0]!) && data[2]! <= 12 && data[3]! <= 31 && header > 32;
  return isDbase && [header - 1, header - 264].some((at) => at % 32 === 0 && data[at] === 13) ? found('dbf') : undefined;
}

// ---- text ----

const LOOKED_AT = 1 << 14;
const TEXT_NAMES: Readonly<Record<string, FileFormat>> = {
  csv: 'csv', tsv: 'tsv', tab: 'tsv', md: 'md', markdown: 'md', txt: 'txt', text: 'txt', log: 'txt', slk: 'slk',
  html: 'html', htm: 'html', xhtml: 'html', mht: 'mht', mhtml: 'mht',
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
  [/^.{0,1000}?%PDF-\d/s, 'pdf'],
  [/^ID;P/, 'slk'],
  [/^TABLE[ \t]*\r?\n[ \t]*0[ \t]*,[ \t]*1[ \t]*\r?\n/i, 'dif'],
  [/^(?:[\w-]+:.*(?:\r?\n[ \t].*)*\r?\n)*?(?:MIME-Version:|Content-Type:\s*multipart\/related)/i, 'mht'],
  [/^<(?:!doctype\s+html|html|head|body|meta|title|style|table|div|p|h[1-6]|ul|ol|span|font|b|center)\b/i, 'html'],
];

function sniffText(data: Uint8Array, extension: string): Sniffed | undefined {
  const text = decodeStart(data), named = lookUp(TEXT_NAMES, extension);
  const content = skipProlog(text), xml = sniffXml(content);
  if (xml) return xml;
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

function sniffXml(text: string): Sniffed | undefined {
  const root = /^<(?:[\w.-]+:)?([\w.-]+)([^>]*)/.exec(skipProlog(text.replace(/^<!DOCTYPE[^>[]*(?:\[[^\]]*\]\s*)?>/i, '')));
  if (!root) return undefined;
  const [, name, attributes = ''] = root;
  if (name === 'document' && attributes.includes('urn:oasis:names:tc:opendocument:xmlns:office:1.0')) {
    const body = /<office:(text|spreadsheet|presentation)\b/.exec(text)?.[1] ?? '';
    const format = odfType(attributes) ?? ODF_TYPES[body];
    return format && found(FLAT[format] ?? format);
  }
  if (name === 'Workbook' && attributes.includes('urn:schemas-microsoft-com:office:spreadsheet')) return found('xml-excel2003');
  if (name === 'wordDocument' && attributes.includes('http://schemas.microsoft.com/office/word/2003/wordml')) return found('xml-word2003');
  if (name !== 'package' || !attributes.includes('http://schemas.microsoft.com/office/2006/xmlPackage')) return undefined;
  const app = APPS[mainType(text) ?? 'docx'];
  return found(app === 'sheets' ? 'flat-xlsx' : app === 'slides' ? 'flat-pptx' : 'flat-docx');
}

const MARKDOWN = /^(?:#{1,6} \S|```|[-*] \[[ x]\] |\|? *:?-{3,}:? *\|)|\[[^\]\n]{1,200}\]\([^)\s]+\)|^(?:={3,}|-{3,})$/m;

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
