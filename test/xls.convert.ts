// Has LibreOffice convert the corpus' files of one format to another, for the comparison in test/xls.corpus.ts:
//
//   ./dev node test/xls.convert.ts xls xlsx [part of a path]             → ~/tenoffice/tmp/xls/xls-xlsx/<start of the hash>.xlsx
//   ./dev node test/xls.convert.ts xls xlsx --directory <directory>      → <directory>-xlsx/<name>.xlsx, from the files in it
//
// What is there already is not made again. Small files come first; those that make it hang or crash are left out.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const SOFFICE = '/opt/libreoffice26.8/program/soffice', BATCH = 60, PATIENCE = 150; // seconds without a new file
const { values: { directory }, positionals: [from = 'xls', to = 'xlsx', wanted = ''] } = parseArgs({ allowPositionals: true, options: { directory: { type: 'string' } } });
const base = join(LAB, 'tmp/xls'), out = directory ? `${directory.replace(/\/$/, '')}-${to}` : join(base, `${from}-${to}`), links = join(base, `links-${from}-${process.pid}`), profile = join(base, `profile-${process.pid}`);
for (const path of [out, links, join(profile, 'user')]) mkdirSync(path, { recursive: true });
writeFileSync(join(profile, 'user/registrymodifications.xcu'), '<?xml version="1.0" encoding="UTF-8"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"/>');

const target = (file: string): string => join(out, basename(file).replace(/\w+$/, to)), isDone = (file: string): boolean => existsSync(target(file));

async function listed(): Promise<string[]> {
  if (directory) return readdirSync(directory).filter((name) => name.endsWith(`.${from}`)).map((name) => join(directory, name));
  const files: string[] = [];
  for (const { path, format, sha256, password, flags } of await corpus()) {
    if (format !== from || password !== undefined || flags.includes('encrypted') || !path.includes(wanted)) continue;
    const link = join(links, `${sha256.slice(0, 12)}.${from}`);
    symlinkSync(join(LAB, 'corpus', path), link);
    files.push(link);
  }
  return files;
}

// Until all of them are there, it has ended, or nothing came for too long.
async function convert(files: readonly string[]): Promise<void> {
  const child = spawn('systemd-run', [
    '--user', '--scope', '-q', '-p', 'MemoryMax=3G', 'timeout', '3000', SOFFICE, `-env:UserInstallation=file://${profile}`, '--headless', '--norestore', '--convert-to', to, '--outdir', out, ...files,
  ], { env: { ...process.env, TMPDIR: base, SAL_USE_VCLPLUGIN: 'svp', LC_ALL: 'C.UTF-8' }, stdio: 'ignore', detached: true });
  let hasEnded = false, done = 0, since = Date.now();
  child.on('exit', () => { hasEnded = true; });
  while (!hasEnded && Date.now() - since < PATIENCE * 1000) {
    await wait(1000);
    const now = files.filter(isDone).length;
    if (now > done) [done, since] = [now, Date.now()];
  }
  if (!hasEnded) process.kill(-child.pid!, 'SIGKILL');
}

let left = (await listed()).filter((file) => !isDone(file)).sort((a, b) => statSync(a).size - statSync(b).size);
console.log(`${left.length} files`);
while (left.length) {
  const batch = left.slice(0, BATCH);
  await convert(batch);
  const rest = batch.filter((file) => !isDone(file));
  if (rest.length) console.log(`not converted: ${rest[0]}`);
  left = [...rest.slice(1), ...left.slice(BATCH)];
}
for (const path of [links, profile]) rmSync(path, { recursive: true, force: true });
