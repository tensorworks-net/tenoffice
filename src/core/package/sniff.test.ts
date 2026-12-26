import { expect, test } from 'vitest';
import { writeCfb } from './cfb.ts';
import { sniffFile } from './kinds.ts';
import { sniff } from './sniff.ts';
import { writeZip } from './zip.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const zip = (files: Record<string, string>) => writeZip(Object.entries(files).map(([name, text]) => ({ name, data: bytes(text) })));
const cfb = (streams: Record<string, Uint8Array>) => writeCfb({ entries: Object.entries(streams) });
const kind = (data: Uint8Array | string, name?: string) => sniff(typeof data === 'string' ? bytes(data) : data, name)?.format;

test('OOXML packages, by the type of their main part', () => {
  const types = (type: string) => zip({ '[Content_Types].xml': `<Types><Override PartName="/x" ContentType="application/vnd.${type}+xml"/></Types>` });
  expect(kind(types('openxmlformats-officedocument.wordprocessingml.document.main'))).toBe('docx');
  expect(kind(types('ms-word.template.macroEnabledTemplate.main'))).toBe('dotm');
  expect(kind(types('openxmlformats-officedocument.presentationml.slideshow.main'))).toBe('ppsx');
  expect(sniff(types('ms-excel.sheet.macroEnabled.main'), 'x.docx')).toEqual({ format: 'xlsm', app: 'sheets' });
  expect(kind(zip({ '[Content_Types].xml': '<Types><Default Extension="bin" ContentType="application/vnd.ms-excel.sheet.binary.macroEnabled.main"/></Types>' }))).toBe('xlsb');
  expect(kind(zip({ 'xl/workbook.xml': '<x/>' }))).toBe('xlsx');
  expect(kind(zip({ 'readme.txt': 'x' }))).toBeUndefined();
  const damaged = zip({ '[Content_Types].xml': '<Types>'.repeat(20), 'ppt/presentation.xml': '<x/>' });
  expect(kind(damaged.fill(0xff, 49, 60))).toBe('pptx');
});

test('OpenDocument packages, with and without a password', () => {
  const mimetype = 'application/vnd.oasis.opendocument.spreadsheet-template';
  expect(sniff(zip({ mimetype }))).toEqual({ format: 'ots', app: 'sheets' });
  expect(sniff(zip({ mimetype, 'META-INF/manifest.xml': '<manifest:encryption-data/>' }))).toEqual({ format: 'ots', app: 'sheets', encrypted: true });
  expect(kind(zip({ 'META-INF/manifest.xml': '<manifest:file-entry manifest:media-type="application/vnd.oasis.opendocument.graphics" manifest:full-path="/"/>' }))).toBe('odg');
});

test('compound files, by their streams', () => {
  const word = (flags: number) => cfb({ WordDocument: Uint8Array.from({ length: 40 }, (_, i) => (i === 10 ? flags & 255 : i === 11 ? flags >> 8 : 0)) });
  expect(sniff(word(0))).toEqual({ format: 'doc', app: 'word' });
  expect(sniff(word(0x101))).toEqual({ format: 'dot', app: 'word', encrypted: true });
  expect(sniff(cfb({ Workbook: Uint8Array.of(9, 8, 0, 0, 0x2f, 0, 0, 0, 0x60, 0, 0, 0) }))).toEqual({ format: 'xlt', app: 'sheets', encrypted: true });
  expect(kind(cfb({ 'PowerPoint Document': bytes('x') }))).toBe('ppt');
  expect(kind(cfb({ 'PowerPoint Document': bytes('x') }), 'show.PPS')).toBe('pps');
  expect(kind(cfb({ VisioDocument: bytes('x') }))).toBeUndefined();
});

test('an OOXML file with a password hides which it is, but for its name', () => {
  const file = cfb({ EncryptionInfo: bytes('x'), EncryptedPackage: bytes('x') });
  expect(sniff(file)).toEqual({ format: 'ooxml', encrypted: true });
  expect(sniff(file, 'a.pptx')).toEqual({ format: 'pptx', app: 'slides', encrypted: true });
  expect(sniff(file, 'a.xls')?.format).toBe('xlsx');
  expect(sniff(file, 'a.txt')).toEqual({ format: 'ooxml', encrypted: true });
});

test('files from before there were containers', () => {
  expect(kind(Uint8Array.from({ length: 40 }, (_, i) => [0xdb, 0xa5][i] ?? 0))).toBe('doc');
  expect(kind(Uint8Array.from({ length: 40 }, (_, i) => [0x09, 0x04, 0x06][i] ?? 0))).toBe('xls');
  expect(kind(Uint8Array.from({ length: 80 }, (_, i) => [3, 99, 12, 31, 1, 0, 0, 0, 65, 0][i] ?? (i === 64 ? 13 : 0)))).toBe('dbf');
});

test('XML, by its root', () => {
  const odf = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"';
  expect(kind(`<?xml version="1.0"?>\n<office:document ${odf} office:mimetype="application/vnd.oasis.opendocument.text">`)).toBe('fodt');
  expect(kind(`<office:document ${odf}><office:body><office:presentation>`)).toBe('fodp');
  expect(kind('<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">')).toBe('xml-excel2003');
  expect(kind('<w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml">')).toBe('xml-word2003');
  expect(kind('<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage"><pkg:part pkg:contentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml">')).toBe('flat-pptx');
  expect(kind('<?xml version="1.0"?><other/>')).toBeUndefined();
  expect(kind(new Uint8Array(new Uint16Array([0xfeff, ...bytes('<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">')]).buffer))).toBe('xml-excel2003');
});

test('any number of comments before the root', () => {
  const comments = '<?xml version="1.0"?>' + '<!-- a --> <!---->\n'.repeat(500);
  expect(kind(`${comments}<!DOCTYPE html><html>`)).toBe('html');
  expect(kind(`${comments}<!DOCTYPE x [ <!ENTITY a "b"> ]><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">`)).toBe('xml-excel2003');
  expect(kind(`${comments}+`)).toBeUndefined();
  expect(kind('['.repeat(20_000))).toBe('txt');
});

test('text that says what it is', () => {
  expect(kind('{\\rtf1\\ansi}', 'x.doc')).toBe('rtf');
  expect(kind('%PDF-1.7\n%\0\x01\x02')).toBe('pdf');
  expect(kind('{\\rtf1\\ansi}\0')).toBe('rtf');
  expect(kind('ID;PWXL;N;E\r\n')).toBe('slk');
  expect(kind('TABLE\r\n0,1\r\n"EXCEL"\r\n')).toBe('dif');
  expect(kind('From: <Saved by Windows>\r\nSubject: x\r\n y\r\nMIME-Version: 1.0\r\n')).toBe('mht');
  expect(sniff(bytes('<html><body>'), 'x.xls')).toEqual({ format: 'html', app: 'sheets' });
  expect(sniff(bytes('\n<!DOCTYPE html>'))).toEqual({ format: 'html', app: 'word' });
});

test('text that does not: by its name, or by how it looks', () => {
  expect(kind('a,b\n1,2\n', 'x.txt')).toBe('txt');
  expect(kind('just one line', 'x.csv')).toBe('csv');
  expect(kind('just one line', 'x.constructor')).toBe('txt');
  expect(kind('a,b\n1,"2,3"\n4,5\n')).toBe('csv');
  expect(kind('a\tb\n1\t2\t\n3\t[4](5)\n')).toBe('tsv');
  expect(kind(new Uint8Array(new Uint16Array([...bytes('a,b\n1,2\n')]).buffer), 'x.csv')).toBe('csv');
  expect(kind('# Title\n\nText, with [a link](https://example.com).\n')).toBe('md');
  expect(kind('Dear all,\n\nthis is a letter.\n')).toBe('txt');
  expect(kind(Uint8Array.of(1, 2, 3, 0, 5), 'x.csv')).toBeUndefined();
  expect(kind('')).toBeUndefined();
});

test('without loading what tells the others apart, if it is a package', async () => {
  for (const data of [zip({ 'xl/workbook.xml': '<x/>' }), zip({ 'readme.txt': 'x' }), cfb({ WordDocument: new Uint8Array(40) }), bytes('{\\rtf1'), bytes('PK\x03\x04 is no package'), bytes('')]) {
    expect(await sniffFile(data, 'a.csv')).toEqual(sniff(data, 'a.csv'));
  }
});
