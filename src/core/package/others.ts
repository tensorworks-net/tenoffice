// Formats that are known by sight and cannot be read here, so that whoever opened such a file can be told what it is, and not only
// that it is no office document. Nothing is made of them, so a look at the first bytes or at a few names is enough.
import { entryOf } from '../entries.ts';
import { DocumentError } from '../error.ts';
import { readStream, type CfbStorage } from './cfb.ts';
import { readZip } from './zip.ts';

export const OTHERS = {
  // Pages that are done
  pdf: 'a PDF', postscript: 'a PostScript document', xps: 'an XPS document', djvu: 'a DjVu document',
  // What belongs to an office and is no text, table or presentation
  visio: 'a Visio drawing', publisher: 'a Publisher document', project: 'a Project plan', onenote: 'a OneNote notebook', access: 'an Access database', outlook: 'an Outlook message',
  odg: 'an OpenDocument drawing', 'odf-formula': 'an OpenDocument formula', 'odf-chart': 'an OpenDocument chart', odb: 'an OpenDocument database', autocad: 'an AutoCAD drawing',
  // Texts, tables and presentations of other programs
  pages: 'a Pages document', numbers: 'a Numbers spreadsheet', key: 'a Keynote presentation', works: 'a Microsoft Works document', write: 'a Windows Write document',
  wordperfect: 'a WordPerfect document', wordpro: 'a Lotus Word Pro document', lotus: 'a Lotus 1-2-3 spreadsheet', quattro: 'a Quattro Pro spreadsheet', hwp: 'a Hangul document',
  staroffice: 'a StarOffice document', sxw: 'an OpenOffice.org 1 text document', sxc: 'an OpenOffice.org 1 spreadsheet', sxi: 'an OpenOffice.org 1 presentation', sxd: 'an OpenOffice.org 1 drawing',
  abiword: 'an AbiWord document', gnumeric: 'a Gnumeric spreadsheet', uof: 'a Unified Office Format document', docbook: 'a DocBook document', latex: 'a LaTeX document',
  fb2: 'a FictionBook', kindle: 'a Kindle book',
  // Anything else
  svg: 'an SVG drawing', picture: 'a picture', sound: 'a sound recording', video: 'a video', archive: 'an archive', program: 'a program', font: 'a font', sqlite: 'an SQLite database',
} as const;
export type OtherFormat = keyof typeof OTHERS;

// ---- by the first bytes ----

const text = (at: number, characters: string): readonly [number, string] => [at, characters];
// In this order. Characters above 127 stand for their bytes.
const MARKS: readonly (readonly [format: OtherFormat, ...marks: (readonly [at: number, characters: string])[]])[] = [
  ['postscript', text(0, '\xc5\xd0\xd3\xc6')], ['djvu', text(0, 'AT&TFORM')], ['autocad', text(0, 'AC10')], ['autocad', text(0, 'AC1.')],
  ['wordperfect', text(0, '\xffWPC')], ['wordpro', text(0, 'WordPro')], ['lotus', text(0, '\0\0\x02\0\x04\x04')], ['lotus', text(0, '\0\0\x02\0\x05\x04')], ['lotus', text(0, '\0\0\x02\0\x06\x04')],
  ['lotus', text(0, '\0\0\x1a\0')], ['quattro', text(0, '\0\0\x02\0\x20\x51')], ['quattro', text(0, '\0\0\x02\0\x21\x51')], ['quattro', text(0, '\0\0\x02\0\x01\x10')], ['quattro', text(0, '\0\0\x02\0\x02\x10')],
  ['works', text(0, '\xff\0\x02\0\x04\x04')], ['write', text(0, '\x31\xbe\0\0\0\xab')], ['write', text(0, '\x32\xbe\0\0\0\xab')], ['hwp', text(0, 'HWP Document File')], ['staroffice', text(0, 'SW5HDR')], ['staroffice', text(0, 'SW3HDR')],
  ['onenote', text(0, '\xe4\x52\x5c\x7b\x8c\xd8\xa7\x4d')], ['access', text(4, 'Standard Jet DB')], ['access', text(4, 'Standard ACE DB')], ['kindle', text(60, 'BOOKMOBI')], ['kindle', text(60, 'TEXtREAd')], ['sqlite', text(0, 'SQLite format 3')],
  ['picture', text(0, '\x89PNG')], ['picture', text(0, '\xff\xd8\xff')], ['picture', text(0, 'GIF8')], ['picture', text(0, 'II*\0')], ['picture', text(0, 'MM\0*')], ['picture', text(0, 'RIFF'), text(8, 'WEBP')], ['picture', text(0, '8BPS')],
  ['picture', text(0, 'BM'), text(14, '\x28\0\0\0')], ['picture', text(4, 'ftyphei')], ['picture', text(4, 'ftypmif1')], ['picture', text(4, 'ftypavif')], ['picture', text(0, '\xd7\xcd\xc6\x9a')], ['picture', text(40, ' EMF')], ['picture', text(0, '\0\0\x01\0')],
  ['sound', text(0, 'ID3')], ['sound', text(0, '\xff\xfb')], ['sound', text(0, 'OggS')], ['sound', text(0, 'fLaC')], ['sound', text(0, 'RIFF'), text(8, 'WAVE')], ['sound', text(4, 'ftypM4A')],
  ['video', text(4, 'ftyp')], ['video', text(0, 'RIFF'), text(8, 'AVI ')], ['video', text(0, '\x1a\x45\xdf\xa3')], ['video', text(0, '\x30\x26\xb2\x75')],
  ['archive', text(0, '7z\xbc\xaf\x27\x1c')], ['archive', text(0, 'Rar!')], ['archive', text(0, '\x1f\x8b')], ['archive', text(0, 'BZh')], ['archive', text(0, '\xfd7zXZ')], ['archive', text(0, 'MSCF')], ['archive', text(257, 'ustar')],
  ['program', text(0, 'MZ')], ['program', text(0, '\x7fELF')], ['program', text(0, '\xcf\xfa\xed\xfe')], ['program', text(0, '\xca\xfe\xba\xbe')],
  ['font', text(0, 'OTTO')], ['font', text(0, '\0\x01\0\0\0')], ['font', text(0, 'ttcf')], ['font', text(0, 'wOFF')], ['font', text(0, 'wOF2')],
];
export const otherBytes = (data: Uint8Array): OtherFormat | undefined =>
  MARKS.find(([, ...marks]) => marks.every(([at, characters]) => at + characters.length <= data.length && [...characters].every((character, i) => data[at + i] === character.charCodeAt(0))))?.[0];

// ---- by what a compound file has in it ----

const STREAMS: Readonly<Record<string, OtherFormat>> = {
  VisioDocument: 'visio', VisioInformation: 'visio', Quill: 'publisher', '__properties_version1.0': 'outlook', FileHeader: 'hwp', MatOST: 'works', SPELLING: 'works', MM: 'works', PerfectOffice_MAIN: 'wordperfect', PerfectOffice_OBJECTS: 'wordperfect',
  StarWriterDocument: 'staroffice', StarCalcDocument: 'staroffice', StarDrawDocument: 'staroffice', StarDrawDocument3: 'staroffice', StarImpressDocument: 'staroffice', StarChartDocument: 'staroffice', StarMathDocument: 'staroffice',
  NativeContent_MAIN: 'quattro', TBkMark: 'project',
};
export function otherCompound(root: CfbStorage): OtherFormat | undefined {
  const names = [...root.entries.keys()], named = names.map((name) => entryOf(STREAMS, name)).find(Boolean);
  if (named) return named;
  const contents = readStream(root, 'CONTENTS', 16);
  if (contents && String.fromCharCode(...contents.subarray(0, 7)) === 'CHNKWKS') return 'works';
  return names.some((name) => /^ {3}1\d\d$/.test(name)) ? 'project' : undefined; // its storages are called '   114'
}

// ---- by what an archive has in it ----

const TYPES: readonly (readonly [type: RegExp, format: OtherFormat])[] = [
  [/opendocument\.graphics/, 'odg'], [/opendocument\.formula/, 'odf-formula'], [/opendocument\.chart/, 'odf-chart'], [/opendocument\.(?:base|database)/, 'odb'],
  [/sun\.xml\.writer/, 'sxw'], [/sun\.xml\.calc/, 'sxc'], [/sun\.xml\.impress/, 'sxi'], [/sun\.xml\.draw/, 'sxd'], [/sun\.xml\.math/, 'odf-formula'], [/hwp\+zip/, 'hwp'], [/ms-visio\./, 'visio'], [/package\.xps|oxps|ms-package\.xps/, 'xps'],
];
const PARTS: readonly (readonly [name: RegExp, format: OtherFormat])[] = [
  [/^visio\//i, 'visio'], [/\.fdseq$/i, 'xps'], [/^Contents\/section0\.xml$/, 'hwp'], [/^index\.apxl(?:\.gz)?$/, 'key'], [/^(?:Index\/)?Presentation\.iwa$|^Index\/Slide/, 'key'], [/^Index\/CalculationEngine\.iwa$/, 'numbers'], [/^uof\.xml$/, 'uof'],
];
export function otherZip(data: Uint8Array, extension: string): OtherFormat {
  const entries = readZip(data), said = ['mimetype', 'META-INF/manifest.xml', '[Content_Types].xml', 'Contents/content.hpf'].map((name) => {
    try { return new TextDecoder().decode(entries.get(name)?.read()); } catch (error) { if (error instanceof DocumentError) return ''; throw error; }
  }).join('\n');
  const type = TYPES.find(([type]) => type.test(said))?.[1] ?? PARTS.find(([part]) => [...entries.keys()].some((name) => part.test(name)))?.[1];
  // Pages and Numbers keep the same parts. The names of the files say which it is, as those of Apple always do.
  return type === 'numbers' && extension === 'pages' ? 'pages' : type ?? 'archive';
}

// ---- by the first element ----

const ROOTS: Readonly<Record<string, OtherFormat>> = { svg: 'svg', FictionBook: 'fb2', abiword: 'abiword', awml: 'abiword', Workbook: 'gnumeric', book: 'docbook', article: 'docbook', UOF: 'uof', VisioDocument: 'visio', Project: 'project' };
export const otherXml = (name: string, attributes: string): OtherFormat | undefined => {
  const format = entryOf(ROOTS, name);
  if (format === 'docbook') return /docbook/i.test(attributes) ? format : undefined;
  if (format === 'project') return attributes.includes('schemas.microsoft.com/project') ? format : undefined;
  return format === 'gnumeric' && !attributes.includes('gnumeric') ? undefined : format;
};
export const otherText = (start: string): OtherFormat | undefined =>
  (/^.{0,1000}?%PDF-\d/s.test(start) ? 'pdf' : start.startsWith('%!PS') ? 'postscript' : /^\s*(?:%[^\n]*\n\s*)*\\documentclass\b/.test(start) ? 'latex' : undefined);
