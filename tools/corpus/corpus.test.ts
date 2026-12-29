import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { writeCfb } from '../../src/core/package/cfb.ts';
import { indexCorpus } from './index.ts';
import type { Memory } from './index.ts';
import { sniff } from './sniff.ts';
import { globPattern, select } from './source.ts';
import type { Source } from './source.ts';

/** A zip file with these entries, deflated. */
function zip(files: Record<string, string>, { directory = true } = {}): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    local.push(header, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const list = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat(directory ? [...local, list, end] : local);
}

const contentTypes = (type: string) => `<Types><Override PartName="/x.xml" ContentType="${type}"/></Types>`;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const XLSM = 'application/vnd.ms-excel.sheet.macroEnabled.main+xml';

test('globs match across directories, alternatives and case', () => {
  assert.ok(globPattern('**/*.{doc,docx}').test('a/b/C.DOCX'));
  assert.ok(globPattern('**/*.doc').test('top.doc'));
  assert.ok(globPattern('Noto{,Sans}-*.ttf').test('Noto-Bold.ttf'));
  assert.ok(!globPattern('*.doc').test('a/b.doc'));
  assert.ok(!globPattern('a.doc').test('axdoc'));
});

test('a limit keeps files from all over the list', () => {
  const source: Source = { name: 'x', license: '', include: ['*.csv'], limit: 3 };
  assert.deepEqual(select(source, ['a.csv', 'b.csv', 'c.csv', 'd.csv', 'e.csv', 'f.csv', 'g.txt']), ['a.csv', 'c.csv', 'e.csv']);
});

test('a package is what its main part says, whatever the file is called', () => {
  assert.deepEqual(sniff(zip({ '[Content_Types].xml': contentTypes(DOCX) }), 'zip'), { format: 'docx', app: 'word', flags: [] });
  const book = zip({ '[Content_Types].xml': contentTypes(XLSM), 'xl/vbaProject.bin': '' });
  assert.deepEqual(sniff(book, 'xlsx'), { format: 'xlsm', app: 'sheets', flags: ['macro'] });
});

test('strict packages are told by their relationships', () => {
  const strict = zip({
    '[Content_Types].xml': contentTypes(DOCX),
    '_rels/.rels': 'http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument',
  });
  assert.deepEqual(sniff(strict)?.flags, ['strict']);
});

test('a package without its directory is recognized and called corrupt', () => {
  const cut = zip({ '[Content_Types].xml': contentTypes(DOCX) }, { directory: false });
  assert.deepEqual(sniff(cut), { format: 'docx', app: 'word', flags: ['corrupt'] });
});

test('OpenDocument packages and flat files', () => {
  assert.equal(sniff(zip({ mimetype: 'application/vnd.oasis.opendocument.presentation-template' }))?.format, 'otp');
  const flat =
    '<?xml version="1.0"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">';
  assert.equal(sniff(Buffer.from(flat))?.format, 'fods');
});

test('text formats', () => {
  assert.equal(sniff(Buffer.from('{\\rtf1 x}'), 'doc')?.format, 'rtf');
  assert.equal(sniff(Buffer.from('ID;PWXL;N;E\r\n'))?.format, 'slk');
  assert.equal(sniff(Buffer.from('TABLE\r\n0,1\r\n"EXCEL"\r\n'))?.format, 'dif');
  assert.equal(sniff(Buffer.from('a,b\n1,2\n'), 'csv')?.format, 'csv');
  assert.equal(sniff(Buffer.from('digraph { a -> b }'), 'dot'), undefined);
  assert.equal(sniff(Buffer.from('<html><table></table></html>'), 'xls'), undefined);
});

test('a workbook with a text document inside is a workbook', () => {
  const inside = { entries: Object.entries({ WordDocument: new Uint8Array(32) }) };
  const file = writeCfb({ entries: [['MBD0001', inside], ['Workbook', new Uint8Array(4096)]] });
  assert.equal(sniff(Buffer.from(file), 'xls')?.format, 'xls');
  assert.equal(sniff(Buffer.from(writeCfb({ entries: [['Broken', inside]] })))?.format, 'doc');
});

test('drawings from before 2013, binary and XML, and stencils by their names', () => {
  const binary = Buffer.from(writeCfb({ entries: [['VisioDocument', new Uint8Array(64)]] })), xml = Buffer.from('<?xml version="1.0"?><VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core"/>');
  assert.deepEqual([sniff(binary), sniff(binary, 'vss'), sniff(xml), sniff(xml, 'vtx')].map((one) => [one?.format, one?.app]), [['vsd', 'visio'], ['vss', 'visio'], ['vdx', 'visio'], ['vtx', 'visio']]);
});

test('a second index reads only what changed and says the same', async () => {
  const root = await mkdtemp(join(tmpdir(), 'corpus-'));
  try {
    for (const [name, text] of [['one/a.csv', 'a,b\n1,2\n'], ['two/b.csv', 'a,b\n1,2\n'], ['two/c.rtf', '{\\rtf1 x}'], ['two/d.xls', '?']] as const) {
      await mkdir(join(root, name, '..'), { recursive: true });
      await writeFile(join(root, name), text);
    }
    const sources: Source[] = ['one', 'two'].map((name) => ({ name, license: '', include: ['**'] }));
    const memory: Memory = { sniffer: '', files: {} };
    const first = await indexCorpus(root, sources, memory);
    assert.deepEqual(first.documents.map(({ path, copies }) => [path, copies]), [['one/a.csv', ['two/b.csv']], ['two/c.rtf', undefined]]);
    assert.deepEqual(first.unrecognized.map(({ path }) => path), ['two/d.xls']);

    const kept: Memory = JSON.parse(JSON.stringify(memory));
    const again = await indexCorpus(root, sources, kept);
    assert.deepEqual({ ...again, generated: '' }, { ...first, generated: '' });

    await writeFile(join(root, 'two/c.rtf'), 'a,b,c\n1,2,3\n4,5,6\n');
    const changed = await indexCorpus(root, sources, kept);
    assert.notEqual(changed.documents.find(({ path }) => path === 'two/c.rtf')?.format, 'rtf');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
