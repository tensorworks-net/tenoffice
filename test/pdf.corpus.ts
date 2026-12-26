// PDFs of real documents with all options, as other programs see them: qpdf (is the file sound?), Poppler (which text is in it?) and
// pdf.js (forms, notes, attachments; it also fills in the forms, and Poppler looks whether what was filled in is there).
//
//   ./dev node test/pdf.corpus.ts [word|sheets|slides] [--sample 100] [--only <part of a name>] [--verapdf]
//
// `--verapdf`: each as PDF/UA-1 and PDF/A-3a by veraPDF, which is not on every server.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { AnyDocument, WritePdfOptions } from '../src/index.ts';
import { type App, APPS, corpus, NotThere, readDocument } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
import { varied } from '../tools/compare/sample.ts';
import { pdfOf, seenByPdfJs } from '../tools/pdf.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { sample: { type: 'string' }, only: { type: 'string' }, verapdf: { type: 'boolean', default: false } } });
const apps = positionals.length ? positionals as App[] : APPS, room = join(LAB, `tmp/pdf-${process.pid}`), file = join(room, 'one.pdf');
for (const folder of ['ua1', '3a']) mkdirSync(join(room, folder), { recursive: true });

const wordsOf = (text: string): string => text.replace(/\s+/g, '');
const poppler = (data: Uint8Array, password = ''): string => {
  writeFileSync(file, data);
  return execFileSync('pdftotext', ['-upw', password, '-raw', file, '-'], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
};
function check(data: Uint8Array, password = ''): string | undefined {
  writeFileSync(file, data);
  const { status, stdout, stderr } = spawnSync('qpdf', [`--password=${password}`, '--check', file], { encoding: 'utf8' });
  return status ? `qpdf: ${`${stdout}${stderr}`.split('\n').filter((line) => /warn|error/i.test(line) && !/No syntax|errors that/.test(line)).slice(0, 2).join(' | ')}` : undefined;
}

// ---- veraPDF ----

const VERAPDF = join(homedir(), 'tenoffice/opt/verapdf/verapdf.jar'), JAVA = join(homedir(), 'tenoffice/opt/jre/bin/java');
const FLAVOURS = ['ua1', '3a'] as const, waiting = new Map<string, { readonly path: string; readonly isShort: boolean }>();
// What a person has to add, and the claim that is not made without it.
const FOR_A_PERSON: ReadonlySet<string> = new Set(['7.3-1', '7.7-1', '5-1']);

// All files of a flavour at once, for it takes seconds to start.
function verify(): void {
  for (const flavour of FLAVOURS) {
    const folder = join(room, flavour), { stdout } = spawnSync(JAVA, ['-Xmx2g', '-cp', VERAPDF, 'org.verapdf.apps.GreenfieldCliWrapper', '--format', 'text', '-v', '--flavour', flavour, folder], { encoding: 'utf8', maxBuffer: 1 << 28 });
    let path = '', isShort = false;
    for (const line of stdout.split('\n')) {
      const [, result, name] = /^(PASS|FAIL) .*?([0-9]+)\.pdf/.exec(line) ?? [];
      if (result) {
        ({ path, isShort } = waiting.get(name!)!);
        counts[flavour] += result === 'PASS' ? 1 : 0;
        waiting.set(`${flavour} ${name}`, { path, isShort });
      } else if (line.trim() && !(isShort && FOR_A_PERSON.has(/FAIL (\S+)/.exec(line)?.[1] ?? ''))) say(`${flavour}: ${line.trim()}`, path);
    }
    for (const [name, { path }] of waiting) if (/^\d+$/.test(name) && !waiting.has(`${flavour} ${name}`)) say(`${flavour}: no answer`, path);
  }
}

// ---- all options ----

const found = new Map<string, string[]>(), counts = { documents: 0, fields: 0, filled: 0, notes: 0, ua1: 0, '3a': 0 };
const say = (what: string, path: string): void => { found.set(what, [...found.get(what) ?? [], path]); };

async function look(path: string, document: AnyDocument): Promise<void> {
  const make = async (options: Partial<WritePdfOptions>) => pdfOf(document, { range: '1-5', ...options }), plain = await make({}), text = wordsOf(poppler(plain));
  counts.documents++;
  if (values.verapdf) {
    const missing: string[] = [], name = String(counts.documents);
    const options = { accessible: true, comments: true, forms: true, title: 'A title', language: 'en', onWarning: ({ message }: { readonly message: string }) => { missing.push(message); } };
    writeFileSync(join(room, `ua1/${name}.pdf`), await make(options));
    for (const message of new Set(missing)) say(`missing: ${message}`, path);
    waiting.set(name, { path, isShort: missing.length > 0 });
    writeFileSync(join(room, `3a/${name}.pdf`), await make({ ...options, archive: 'a', attachments: [{ name: 'original.pdf', data: plain, type: 'application/pdf' }] }));
    return;
  }

  const locked = await make({ password: 'Süß', permissions: { password: 'owner', copy: false }, comments: true, forms: true, attachments: [{ name: 'Ünsal.txt', data: new TextEncoder().encode('inside') }], view: { page: 1, zoom: 'width', layout: 'pairs' } });
  const wrong = check(locked, 'Süß') ?? check(plain);
  if (wrong) say(wrong, path);
  const seen = await seenByPdfJs(locked, 'Süß');
  if (seen?.attachments[0] !== 'Ünsal.txt') say('pdf.js: no attachment', path);
  const annotations = seen?.pages.flatMap((page) => page.annotations) ?? [];
  counts.notes += annotations.filter(({ subtype }) => subtype === 'Text' || subtype === 'Highlight').length;

  // The letters of forms are not in the text of the pages.
  const forms = await make({ forms: true, comments: true }), widgets = annotations.filter(({ subtype }) => subtype === 'Widget');
  if (!widgets.length && wordsOf(poppler(forms)) !== text) say('Poppler: another text with notes', path);
  if (!widgets.length) return;
  counts.fields += widgets.length;
  const filled = await fill(forms), after = wordsOf(poppler(filled.data));
  if (filled.count && after.split('Zzz').length - 1 < filled.count) say(`filled in ${filled.count}, seen ${after.split('Zzz').length - 1}`, path);
  counts.filled += filled.count;
}

// Writes the same in all fields for text, by pdf.js, which draws them anew.
async function fill(data: Uint8Array): Promise<{ readonly data: Uint8Array; readonly count: number }> {
  const { getDocument } = await import(join(homedir(), 'tenoffice/opt/pdfjs/package/legacy/build/pdf.mjs'));
  const document = await getDocument({ data: data.slice(), verbosity: 0 }).promise, names = new Set<string>();
  let count = 0;
  for (let i = 1; i <= document.numPages; i++) for (const { id, fieldType, fieldName, subtype } of await (await document.getPage(i)).getAnnotations()) {
    if (subtype !== 'Widget' || fieldType !== 'Tx' || names.has(fieldName)) continue;
    names.add(fieldName);
    document.annotationStorage.setValue(id, { value: 'Zzz' });
    count++;
  }
  const saved = count ? await document.saveDocument() : data;
  await document.loadingTask.destroy();
  return { data: saved, count };
}

try {
  if (!existsSync(join(homedir(), 'tenoffice/opt/pdfjs')) && !values.verapdf) console.log('pdf.js is not here: only half of it is looked at');
  for (const app of apps) {
    const all = (await corpus()).filter((one) => one.app === app && existsSync(join(LAB, 'corpus', one.path)) && (!values.only || one.path.includes(values.only)));
    for (const { path, password } of values.only && !values.sample ? all : varied(all).slice(0, Number(values.sample ?? 60))) {
      try {
        const { document } = await readDocument({ path: join(LAB, 'corpus', path), password });
        await look(path, document as AnyDocument);
      } catch (error) {
        if (!(error instanceof NotThere)) say(`${(error as Error).name}: ${(error as Error).message.slice(0, 120)}`, path);
      }
    }
  }
  if (values.verapdf) verify();
} finally {
  rmSync(room, { recursive: true, force: true });
}
console.log(counts);
for (const [what, paths] of [...found].sort(([, a], [, b]) => b.length - a.length)) console.log(`${paths.length} × ${what}\n    ${paths.slice(0, 4).join('\n    ')}`);
