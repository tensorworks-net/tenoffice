// Containers, kinds and properties over the corpus:  ./dev node test/packages.corpus.ts [every how manieth] [part of a path]
// Every zip and compound file is opened and all of it read, all XML scanned, compound files and properties written and
// read again; what sniff.ts makes of a file is compared with the index, which was made by code that knows nothing of this
// library's (tools/corpus/sniff.ts). Prints what differed or failed, and what took longest, also when it is stopped.
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { DocumentError } from '../src/core/error.ts';
import { equal } from '../src/core/equal.ts';
import { readOdfProperties, writeOdfProperties } from '../src/core/document/odf-properties.ts';
import { DOCUMENT_SUMMARY, readOleProperties, SUMMARY, writeOleProperties } from '../src/core/document/ole-properties.ts';
import { isCfb, readCfb, readStream, writeCfb, type CfbStorage } from '../src/core/package/cfb.ts';
import { sniff } from '../src/core/package/sniff.ts';
import { decodeXml, parseXml, scanXml, writeXml } from '../src/core/package/xml.ts';
import { isZip, readZip } from '../src/core/package/zip.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const [every = '1', wanted = ''] = process.argv.slice(2);
const documents = (await corpus()).filter(({ path }) => path.includes(wanted)).filter((_, i) => i % Number(every) === 0);
const failures = new Map<string, string[]>(), counts = new Map<string, number>(), times: [ms: number, path: string][] = [];
const count = (what: string): void => void counts.set(what, (counts.get(what) ?? 0) + 1);

function streams(storage: CfbStorage, path = ''): [path: string, data: Uint8Array][] {
  return [...storage.entries].flatMap(([name, entry]) => ('read' in entry ? [[path + name, entry.read()] as [string, Uint8Array]] : streams(entry, `${path}${name}/`)));
}

function checkZip(data: Uint8Array, fail: (what: string) => void): void {
  for (const [name, entry] of readZip(data)) {
    count('zip entries');
    try {
      const content = entry.read();
      if (content.length !== entry.size) fail('an entry has another size than the archive says');
      if (!/\.(xml|rels)$/i.test(name) || !content.length) continue;
      count('XML parts');
      scanXml(decodeXml(content), { open() {}, close() {}, text() {} });
      if (name !== 'meta.xml') continue;
      count('OpenDocument properties');
      const properties = readOdfProperties(parseXml(content));
      if (!equal(readOdfProperties(parseXml(writeXml(writeOdfProperties(properties)))), properties)) fail('OpenDocument properties change');
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      fail(`${error.name} ${error.message.replace(/\d+/g, '#').replace(/^\S+ is/, 'an entry is')}`);
    }
  }
}

function checkCfb(data: Uint8Array, fail: (what: string) => void): void {
  const root = readCfb(data), found = streams(root);
  found.forEach(() => count('streams'));
  const again = streams(readCfb(writeCfb(root)));
  const same = again.length === found.length && found.every(([path, content]) => again.some(([other, copy]) => other === path && Buffer.compare(copy, content) === 0));
  if (!same) fail('a compound file changes');
  const properties = readOleProperties(readStream(root, SUMMARY), readStream(root, DOCUMENT_SUMMARY));
  if (Object.keys(properties).length) count('OLE properties');
  const written = Object.fromEntries(writeOleProperties(properties));
  if (!equal(readOleProperties(written[SUMMARY], written[DOCUMENT_SUMMARY]), properties)) fail('OLE properties change');
}

function checkKind(data: Uint8Array, { path, format, flags }: (typeof documents)[number], fail: (what: string) => void): void {
  const named = sniff(data, basename(path)), unnamed = sniff(data);
  if (named?.format !== format) fail(`kind: ${format} in the index, here ${named?.format}`);
  else if (unnamed?.format !== format && unnamed?.format !== 'ooxml') fail(`kind: ${format}, without its name ${unnamed?.format}`);
  if (Boolean(named?.encrypted) !== flags.includes('encrypted')) fail(`kind: ${format}, encrypted only ${named?.encrypted ? 'here' : 'in the index'}`);
}

function report(): void {
  console.log(`${times.length} of ${documents.length} files`, Object.fromEntries(counts));
  for (const [what, paths] of [...failures].sort((a, b) => b[1].length - a[1].length)) console.log(`\n${paths.length} × ${what}\n  ${paths.slice(0, 5).join('\n  ')}`);
  console.log('\nslowest, in processor time');
  for (const [ms, path] of times.sort((a, b) => b[0] - a[0]).slice(0, 8)) console.log(`${ms.toFixed(0).padStart(7)} ms  ${path}`);
}
process.on('SIGTERM', () => { report(); process.exit(1); });

for (const document of documents) {
  const { path } = document, data = new Uint8Array(await readFile(join(LAB, 'corpus', path)));
  const fail = (what: string): void => {
    const paths = failures.get(what) ?? [];
    if (paths.at(-1) !== path) failures.set(what, [...paths, path]);
  };
  const start = process.cpuUsage();
  try {
    checkKind(data, document, fail);
    if (isZip(data) && !document.flags.includes('encrypted')) { count('zip files'); checkZip(data, fail); }
    if (isCfb(data)) { count('compound files'); checkCfb(data, fail); }
  } catch (error) {
    fail(error instanceof DocumentError ? `${error.name} ${error.message}` : `NOT A DocumentError: ${error instanceof Error ? error.stack?.split('\n').slice(0, 3).join(' ') : String(error)}`);
  }
  times.push([process.cpuUsage(start).user / 1000, path]);
}
report();
