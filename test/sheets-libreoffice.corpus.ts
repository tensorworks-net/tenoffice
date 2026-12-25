// Has LibreOffice open the files that test/sheets.corpus.ts --out wrote, and the originals, and compares what every cell
// shows in both. What differs was lost or changed by reading and writing it here.
//
//   ./dev node test/sheets-libreoffice.corpus.ts <directory> [--every 10] [--shard 1/4] [--formulas]
//
// With --formulas it compares the formulas instead of the values.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { cellName } from '../src/sheets/refs.ts';
import { scanFields } from '../src/sheets/csv/fields.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';

const { values, positionals: [directory] } = parseArgs({
  allowPositionals: true, options: { every: { type: 'string', default: '1' }, shard: { type: 'string', default: '1/1' }, formulas: { type: 'boolean', default: false } },
});
if (!directory) throw new Error('Which directory?');
const AT_ONCE = 12;                        // files for each start of LibreOffice
const [shard = 1, shards = 1] = values.shard.split('/').map(Number);
const originals = new Map((await corpus()).map(({ sha256, path }) => [sha256.slice(0, 8), join(LAB, 'corpus', path)]));
const written = readdirSync(directory).sort().filter((_, i) => i % (shards * Number(values.every)) === shard - 1);
const base = join(LAB, `tmp/sheets/lo-${process.pid}`), profile = join(base, 'profile');
mkdirSync(join(profile, 'user'), { recursive: true });

// Every sheet of every file as CSV: the texts that are shown, or the formulas.
function convert(from: string, to: string, files: readonly string[]): void {
  mkdirSync(to, { recursive: true });
  const env = { ...process.env, TMPDIR: base, HOME: base, SAL_USE_VCLPLUGIN: 'svp', LC_ALL: 'C.UTF-8' };
  try {
    execFileSync('soffice', [`-env:UserInstallation=file://${profile}`, '--headless', '--norestore', '--convert-to',
      `csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,${!values.formulas},${!values.formulas},${values.formulas},false,-1`, '--outdir', to, ...files.map((name) => join(from, name))], { env, timeout: 300_000, stdio: 'pipe' });
  } catch { /* what is missing afterwards is told */ }
}

const rowsOf = (file: string): string[][] => { const rows: string[][] = []; scanFields(readFileSync(file, 'utf8').replace(/^\ufeff/, ''), ',', (fields) => void rows.push(fields)); return rows; };
const counts = { files: 0, same: 0, different: 0, notOpened: 0, neitherOpened: 0, cells: 0, otherCells: 0 };
const findings: string[] = [];

for (let from = 0; from < written.length; from += AT_ONCE) {
  const names = written.slice(from, from + AT_ONCE), ours = join(base, 'ours'), theirs = join(base, 'theirs');
  for (const path of [ours, theirs]) mkdirSync(path, { recursive: true });
  const files = names.flatMap((name) => { const original = originals.get(name.slice(0, 8)); return original ? [{ name, plain: `${name.slice(0, 8)}${extname(name)}`, original }] : []; });
  for (const { name, plain, original } of files) { copyFileSync(join(directory, name), join(ours, plain)); copyFileSync(original, join(theirs, plain)); }
  convert(ours, join(base, 'a'), files.map(({ plain }) => plain));
  convert(theirs, join(base, 'b'), files.map(({ plain }) => plain));
  const list = (path: string, id: string): string[] => (existsSync(path) ? readdirSync(path).filter((name) => name.startsWith(id)).sort() : []);
  for (const { name, plain } of files) {
    const id = plain.slice(0, 8), a = list(join(base, 'a'), id), b = list(join(base, 'b'), id);
    counts.files++;
    if (!b.length && !a.length) { counts.neitherOpened++; continue; }
    if (!a.length) { counts.notOpened++; findings.push(`${name}: opened only as it was`); continue; }
    let other = 0, example = b.length && a.join() !== b.join() ? `sheets ${b.join()} are ${a.join()}` : '';
    for (const sheet of b.filter((one) => a.includes(one))) {
      const mine = rowsOf(join(base, 'a', sheet)), original = rowsOf(join(base, 'b', sheet));
      for (let row = 0; row < Math.max(mine.length, original.length); row++) {
        for (let column = 0; column < Math.max(mine[row]?.length ?? 0, original[row]?.length ?? 0); column++) {
          const now = mine[row]?.[column] ?? '', before = original[row]?.[column] ?? '';
          if (now || before) counts.cells++;
          if (now === before) continue;
          other++;
          example ||= `${sheet.slice(9, -4)}!${cellName(row, column)} ${JSON.stringify(before.slice(0, 90))} is ${JSON.stringify(now.slice(0, 90))}`;
        }
      }
    }
    counts.otherCells += other;
    if (example) { counts.different++; findings.push(`${name}: ${other} cells, ${example}`); } else counts.same++;
  }
  for (const path of ['ours', 'theirs', 'a', 'b']) rmSync(join(base, path), { recursive: true, force: true });
  writeFileSync(join(base, 'progress'), `${from + names.length} of ${written.length}`);
}
rmSync(base, { recursive: true, force: true });
console.log(counts);
for (const finding of findings) console.log(finding);
