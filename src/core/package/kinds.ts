// The kinds of files that there are, and which a zip package is: what every application needs to open the files of today. What else
// there is, sniff.ts tells, which is loaded only for what is no package or a strange one.
//
// As little as possible is read: the directory of the package and a small part of it.
import { entryOf } from '../entries.ts';
import { DocumentError } from '../error.ts';
import type { OtherFormat } from './others.ts';
import { isZip, readZip, type ZipEntry } from './zip.ts';

export type App = 'word' | 'sheets' | 'slides' | 'visio';

// The formats, and the application each is for. Those that begin with `xml-` are of Office 2003, those with `flat-`
// OOXML packages written as one XML file. `ooxml` has a password, and only behind that can be seen what it is.
export const APPS = {
  docx: 'word', docm: 'word', dotx: 'word', dotm: 'word', doc: 'word', dot: 'word', rtf: 'word', odt: 'word', ott: 'word', fodt: 'word',
  'xml-word2003': 'word', 'flat-docx': 'word', html: 'word', mht: 'word', epub: 'word', pages: 'word', md: 'word', txt: 'word',
  xlsx: 'sheets', xlsm: 'sheets', xltx: 'sheets', xltm: 'sheets', xlsb: 'sheets', xls: 'sheets', xlt: 'sheets', ods: 'sheets', ots: 'sheets', fods: 'sheets',
  'xml-excel2003': 'sheets', 'flat-xlsx': 'sheets', csv: 'sheets', tsv: 'sheets', slk: 'sheets', dif: 'sheets', dbf: 'sheets', numbers: 'sheets',
  lotus: 'sheets', quattro: 'sheets', eth: 'sheets', prn: 'sheets',
  pptx: 'slides', pptm: 'slides', potx: 'slides', potm: 'slides', ppsx: 'slides', ppsm: 'slides', ppt: 'slides', pot: 'slides', pps: 'slides',
  odp: 'slides', otp: 'slides', fodp: 'slides', 'flat-pptx': 'slides',
  vsdx: 'visio', vsdm: 'visio', vstx: 'visio', vstm: 'visio', vssx: 'visio', vssm: 'visio',
  vsd: 'visio', vss: 'visio', vst: 'visio', vdx: 'visio', vsx: 'visio', vtx: 'visio', excalidraw: 'visio',
  ooxml: undefined,
} as const satisfies Record<string, App | undefined>;

export type FileFormat = keyof typeof APPS;

export interface Sniffed {
  readonly format: FileFormat | OtherFormat;
  readonly app?: App;
  readonly noun?: string;                  // 'a Visio drawing', of what is known but cannot be opened
  readonly encrypted?: boolean; // it takes a password
}

export const found = (format: FileFormat, more: Partial<Sniffed> = {}): Sniffed => {
  const app = APPS[format];
  return { format, ...(app && { app }), ...more };
};

// The application for a format, or for an extension, which is mostly the same.
export const appOf = (format: string): App | undefined => (Object.hasOwn(APPS, format) ? APPS[format as FileFormat] : undefined);

// In lower case, and empty if the name has none.
export const extensionOf = (name: string): string => (/\.([^./\\]+)$/.exec(name)?.[1] ?? '').toLowerCase();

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
  'ms-visio.drawing.main': 'vsdx', 'ms-visio.drawing.macroenabled.main': 'vsdm', 'ms-visio.template.main': 'vstx', 'ms-visio.template.macroenabled.main': 'vstm',
  'ms-visio.stencil.main': 'vssx', 'ms-visio.stencil.macroenabled.main': 'vssm',
};
const OOXML: ReadonlySet<string> = new Set(Object.values(MAIN_TYPES));
export const isOoxml = (name: string): name is FileFormat => OOXML.has(name);
// Where there are no content types, or strange ones: the parts that Office always names like this.
const MAIN_PARTS: Readonly<Record<string, FileFormat>> = {
  'word/document.xml': 'docx', 'xl/workbook.xml': 'xlsx', 'xl/workbook.bin': 'xlsb', 'ppt/presentation.xml': 'pptx', 'visio/document.xml': 'vsdx',
};

export const ODF_TYPES: Readonly<Record<string, FileFormat>> = {
  text: 'odt', 'text-template': 'ott', 'text-master': 'odt', 'text-web': 'odt', spreadsheet: 'ods', 'spreadsheet-template': 'ots',
  presentation: 'odp', 'presentation-template': 'otp',
};

export function mainType(text: string): FileFormat | undefined {
  for (const [, type] of text.matchAll(/["']application\/vnd\.([\w.-]+)\+?(?:xml)?["']/g)) {
    const format = entryOf(MAIN_TYPES, type!.toLowerCase());
    if (format) return format;
  }
  return undefined;
}

export const odfType = (text: string): FileFormat | undefined => entryOf(ODF_TYPES, /application\/(?:vnd|x-vnd)\.oasis\.opendocument\.([a-z-]+)/.exec(text)?.[1] ?? '');

export function sniffZip(data: Uint8Array): Sniffed | undefined {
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
  const mimetype = text(part('mimetype')), odf = odfType(mimetype) ?? odfType(described);
  if (odf) return found(odf, described.includes('encryption-data') ? { encrypted: true } : {});
  if (/^\s*application\/epub\+zip/.test(mimetype) || text(part('meta-inf/container.xml')).includes('application/oebps-package+xml')) return found('epub');
  const main = Object.keys(MAIN_PARTS).find((name) => names.has(name)) ?? '';
  // What a part is comes before what files are by their extension: some writers of xlsx say there that .bin is a binary workbook.
  const types = text(part('[content_types].xml')), format = mainType(types.replace(/<(?:\w+:)?Default\b[^<>]*>/g, '')) ?? mainType(types) ?? entryOf(MAIN_PARTS, main);
  return format && found(format);
}

// The same as `sniff`, for whoever can wait.
export async function sniffFile(data: Uint8Array, name = ''): Promise<Sniffed | undefined> {
  try {
    const found = isZip(data) ? sniffZip(data) : undefined;
    if (found) return found;
  } catch (error) {
    if (!(error instanceof DocumentError)) throw error;
  }
  return (await import('./sniff.ts')).sniff(data, name);
}
