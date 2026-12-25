// Whether files look the same after they have been read and written: LibreOffice makes a PDF of each before and after, and
// the pages are compared as pictures: `./dev node test/docx-looks.corpus.ts [part of a path] [--every <n>] [--from <n>]
// [--keep <directory>]`. Says which files differ, by how much, and where their text first does.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import * as formats from '../src/word/docx/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const SOFFICE = '/opt/libreoffice26.8/program/soffice';
const PAIRS = 6;                           // to a run of LibreOffice, which takes a while to start
const SEEN = 40;                           // how much a pixel has to differ, of 255
const PAGES = 40;                          // looked at in each file
const RESOLUTION = 24;                     // so low that letters may be half a point aside: LibreOffice kerns within runs, and here equal ones are joined

const { values: { every = '1', from = '0', keep }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { every: { type: 'string' }, from: { type: 'string' }, keep: { type: 'string' } },
});
const documents = (await corpus()).filter(({ format, path }) => format in formats && path.includes(wanted)).filter((_, index) => index % Number(every) === Number(from));
const base = join(homedir(), 'tenoffice/tmp/docx');
mkdirSync(base, { recursive: true });
const directory = mkdtempSync(join(base, 'looks-'));
const counts = { files: 0, same: 0, different: 0, 'other number of pages': 0, 'not converted before': 0, 'not converted after': 0, 'not read': 0 };
process.on('SIGTERM', () => { console.log(counts); process.exit(1); });
const found = (part: number, path: string, what: string): void => console.log(`${(part * 100).toFixed(2)} % ${path}\n    ${what}`);

const run = (program: string, ...options: string[]): string => execFileSync(program, options, {
  env: { ...process.env, FONTCONFIG_FILE: join(LAB, 'fonts.conf'), TMPDIR: directory, HOME: directory, SAL_USE_VCLPLUGIN: 'svp', LC_ALL: 'C.UTF-8' }, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28, timeout: 300_000,
}).toString();

for (let first = 0; first < documents.length; first += PAIRS) {
  const work = join(directory, 'work');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const names: string[] = [], paths = new Map<string, string>();
  for (const [index, { path, format }] of documents.slice(first, first + PAIRS).entries()) {
    const file = formats[format as keyof typeof formats], data = readFileSync(join(LAB, 'corpus', path)), name = (part: string): string => join(work, `${index}-${part}.${format === 'flat' ? 'xml' : format}`);
    try {
      writeFileSync(name('after'), await file.write!(await file.read!(data)));
      writeFileSync(name('before'), data);
      names.push(name('before'), name('after'));
      paths.set(String(index), path);
    } catch { counts['not read']++; }
  }
  try {
    if (names.length) run(SOFFICE, `-env:UserInstallation=file://${join(directory, 'profile')}`, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', work, ...names);
  } catch { /* what there is of them */ }
  for (const [index, path] of paths) compare(join(work, `${index}-before.pdf`), join(work, `${index}-after.pdf`), path);
}
rmSync(directory, { recursive: true, force: true });
console.log(counts);

function compare(before: string, after: string, path: string): void {
  counts.files++;
  if (!existsSync(before)) return void counts['not converted before']++;
  if (!existsSync(after)) {
    counts['not converted after']++;
    found(1, path, 'is not converted');
    return;
  }
  const [old, now] = [picturesOf(before), picturesOf(after)];
  const parts = old.map((picture, i) => different(picture, now[i])), worst = Math.max(0, ...parts);
  if (old.length !== now.length) counts['other number of pages']++;
  if (old.length === now.length && worst === 0) counts.same++;
  else {
    counts.different++;
    found(worst, path, `${old.length !== now.length ? `${old.length} pages → ${now.length}; ` : ''}page ${parts.indexOf(worst) + 1}; ${textDifference(before, after)}`);
    if (keep) {
      mkdirSync(keep, { recursive: true });
      for (const [file, part] of [[before, 'before'], [after, 'after']] as const) copyFileSync(file, join(keep, `${path.replace(/\W+/g, '-').slice(-60)}.${part}.pdf`));
    }
  }
}

function picturesOf(pdf: string): Uint8Array[] {
  const pages = `${pdf}-pages`;
  mkdirSync(pages);
  try {
    run('mutool', 'draw', '-q', '-r', String(RESOLUTION), '-c', 'rgb', '-F', 'ppm', '-o', join(pages, '%04d.ppm'), pdf, `1-${PAGES}`);
  } catch { /* a page that is not to be had is missing in both */ }
  return readdirSync(pages).sort().map((name) => readFileSync(join(pages, name)));
}

// The part of the pixels that differ. The head of the file, with its size, is the same or all of it differs.
function different(a: Uint8Array, b: Uint8Array | undefined): number {
  if (!b || a.length !== b.length) return 1;
  let count = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > SEEN) count++;
  return count / a.length;
}

function textDifference(before: string, after: string): string {
  const [a, b] = [before, after].map((file) => run('mutool', 'draw', '-q', '-F', 'text', file).split(/\s+/)) as [string[], string[]];
  const at = a.findIndex((word, i) => word !== b[i]);
  return at < 0 && a.length === b.length ? 'text the same' : `"${a.slice(Math.max(0, at - 3), at + 5).join(' ')}" → "${b.slice(Math.max(0, at - 3), at + 5).join(' ')}"`;
}
