// Files with a password over the corpus:  ./dev node test/encrypted.corpus.ts [part of a path…]
// Tries the passwords that the projects the files come from use in their tests, and looks whether what comes out is a
// document: a package whose parts can be read, a workbook made of records, a Word document or a presentation.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DocumentError } from '../src/core/error.ts';
import { isCfb, isEncryptedOoxml, readCfb, readStream, type CfbStorage } from '../src/core/package/cfb.ts';
import { decryptWord, isEncryptedWord, openRc4, openWorkbook } from '../src/core/package/crypto/binary.ts';
import { decryptOdf } from '../src/core/package/crypto/odf.ts';
import { decryptOoxml } from '../src/core/package/crypto/ooxml.ts';
import { parseXml } from '../src/core/package/xml.ts';
import { readZip, type ZipEntry } from '../src/core/package/zip.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const PASSWORDS = [undefined, 'password', 'Password', 'abc', 'pass', 'solrcell', 'tika', 'passtika', 'pwd123', 'openwall', '12345', '1234', '123', '1', 'test', 'letmein', 'hello', 'secret', 'myPassword',
  'Password1234_', '123456789012345', '1234567890123456', 'cars', 'foobaa', 'foobar', 'aspose', 'syncfusion', 'a', 'abcd', 'xyz', 'Denied', 'openpassword', 'pass1', 'my password', 'thepassword', '1111', '000',
  'Test1234', 'password_tika', 'secret password', 'openxlsx2', 'miyako', 'pwd', 'PhpSpreadsheet', 'admin', '1234567890', 'infected', 'docPassword', 'inputPassword', 'e-iceblue', 'ABC123', 'abc123',
  '1012345678901234567890123456789012345678901234567890', '1012345678901234567890123456789012345678901234567890\u00a0', 'BB87453F47FEBF396099210496BDBA932A7D4D05', 'test1', 'pass123', 'password1', 'libreoffice', 'user', 'encrypted',
  'freedom', 'crypto', 'this is a test', 'Test001!!', 'inpassword', 'outpassword', 'PASSWORD', 'p@ssw0rd', 'P@ssw0rd', 'qwerty', 'Pass', 'my secret password', 'secretpassword'];

function readable(entries: ReadonlyMap<string, ZipEntry>): string {
  const parts = [...entries.values()].filter(({ name }) => name.endsWith('.xml'));
  for (const part of parts) if (part.size) parseXml(part.read());
  return `${parts.length} XML parts`;
}

function workbookOf(root: CfbStorage, password: string | undefined): string | undefined {
  const workbook = readStream(root, 'Workbook') ?? readStream(root, 'Book'), open = workbook && openWorkbook(workbook, password);
  if (!open) return undefined;
  const stream = open(workbook), view = new DataView(stream.buffer);
  let at = 0, sheets = 0;
  while (at + 4 <= stream.length) {
    if (view.getUint16(at, true) === 0x85) {
      const start = view.getUint32(at + 4, true), name = stream.subarray(at + 12, at + 12 + 8);
      if ((view.getUint16(start, true) & 0xff) !== 9 || name.every((byte) => byte > 127)) throw new Error('no sheet where one should be');
      sheets++;
    }
    at += 4 + view.getUint16(at + 2, true);
  }
  if (!sheets) throw new Error('no sheets');
  return `${sheets} sheets`;
}

function wordOf(root: CfbStorage, password: string | undefined): string | undefined {
  const main = readStream(root, 'WordDocument');
  if (!main || !isEncryptedWord(main)) return undefined;
  const table = readStream(root, main[11]! & 2 ? '1Table' : '0Table') ?? main;
  const opened = decryptWord({ main, table, data: readStream(root, 'Data') }, password), view = new DataView(opened.main.buffer, opened.main.byteOffset);
  const clx = view.getUint32(0x1a2, true), first = opened.table[clx]; // begins with a 1 or a 2
  if (first !== 1 && first !== 2) throw new Error('no piece table');
  return 'Word document';
}

function presentationOf(root: CfbStorage, password: string | undefined): string | undefined {
  const stream = readStream(root, 'PowerPoint Document');
  if (!stream) return undefined;
  const view = new DataView(stream.buffer);
  for (let at = 0; at + 8 < stream.length; at++) {
    if (view.getUint16(at + 2, true) !== 0x2f14 || view.getUint16(at, true) !== 0xf) continue; // CryptSession10Container
    openRc4(stream.subarray(at + 8, at + 8 + view.getUint32(at + 4, true)), password);
    return 'presentation';
  }
  return undefined;
}

async function open(data: Uint8Array, password: string | undefined): Promise<string | undefined> {
  if (!isCfb(data)) {
    const entries = readZip(data), opened = await decryptOdf(entries, password);
    return opened === entries ? undefined : readable(opened);
  }
  const root = readCfb(data);
  if (isEncryptedOoxml(root)) return readable(readZip(decryptOoxml(root, password)));
  return workbookOf(root, password) ?? wordOf(root, password) ?? presentationOf(root, password);
}

const wanted = process.argv.slice(2);
const results = new Map<string, string[]>();
for (const { path, flags, password: known } of await corpus()) {
  if (!flags.includes('encrypted') || !(wanted.length ? wanted : ['']).some((part) => path.includes(part))) continue;
  const data = new Uint8Array(readFileSync(join(LAB, 'corpus', path)));
  let result = 'unknown password';
  for (const password of known ? [known] : PASSWORDS) {
    try {
      const content = await open(data, password);
      result = content ? `opens: ${content.replace(/\d+/, 'n')}` : 'not encrypted in a way that is known here';
      if (content) console.log(`${path}: ${password ?? '(default)'}, ${content}`);
      break;
    } catch (error) {
      if (error instanceof DocumentError && error.reason === 'password') continue;
      result = error instanceof DocumentError ? `${error.reason}: ${error.message}` : `NOT A DocumentError ${String(error)}`;
      break;
    }
  }
  results.set(result, [...(results.get(result) ?? []), path]);
}
for (const [result, paths] of [...results].sort((a, b) => b[1].length - a[1].length)) console.log(`\n${paths.length} × ${result}${result.startsWith('opens') ? '' : `\n  ${paths.join('\n  ')}`}`);
