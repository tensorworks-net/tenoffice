// Optional maintainer tool. Fetch only the trees and document blobs of pinned
// LibreOffice tags. Do not check out source, run filters or execute documents.
//   ./dev long node test/interop/releases.ts <scratch> [--discover] [--root <directory>]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { LAB } from '../../tools/corpus/source.ts';
import { sniff } from '../../tools/corpus/sniff.ts';
import sources from '../../tools/corpus/sources.json' with { type: 'json' };
import { inventory } from './history.ts';
import { bugsFor, idsOf, labelsOf } from './issues.ts';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  discover: { type: 'boolean' }, root: { type: 'string' },
} });
const [dir] = positionals;
assert.ok(dir && positionals.length === 1, 'Give an isolated scratch directory for the partial git repository');
const url = 'https://github.com/LibreOffice/core';
const root = values.root ?? join(LAB, 'cache', 'interop');
const text = readFileSync(new URL('./releases.tsv', import.meta.url), 'utf8');
const pins = text.split('\n').filter((line) => line.startsWith('#\t'));
const tags = pins.map((line) => {
  const [, name, repo, commit] = line.split('\t');
  assert.equal(repo, url);
  assert.ok(name && /^libreoffice-\d+(?:\.\d+){3}$/.test(name) && commit && /^[a-f0-9]{40}$/.test(commit), line);
  return { name, commit };
});
assert.ok(tags.length && tags.length === new Set(tags.map((tag) => tag.name)).size);
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');

// Preparation never silently replaces a different file. Reuse an intact cache without a network call.
const wanted = new Map<string, string>();
if (!values.discover) {
  for (const { file, sha256 } of inventory(text)) {
    const path = join(root, file);
    if (!existsSync(path)) wanted.set(file, sha256);
    else assert.equal(digest(readFileSync(path)), sha256, 'Changed fixture ' + file);
  }
  if (!wanted.size) {
    console.log('All release documents are present and match the inventory');
    process.exit(0);
  }
}

const repo = join(dir, 'history.git');
function git(args: string[], input?: string, cwd = repo): Buffer {
  return execFileSync('git', ['--no-lazy-fetch', '-C', cwd, '-c', 'credential.helper=', '-c', 'core.quotePath=false', ...args], {
    input, maxBuffer: 96_000_000, timeout: 240_000,
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false' },
  });
}
mkdirSync(repo, { recursive: true });
if (!existsSync(join(repo, 'HEAD'))) git(['init', '-q', '--bare']);
git(['config', 'remote.origin.url', url + '.git']);
git(['config', 'remote.origin.promisor', 'true']);
git(['config', 'remote.origin.partialclonefilter', 'blob:none']);

function fetchObjects(ids: string[], trees = false): void {
  const listing = git(['cat-file', '--batch-check'], ids.join('\n') + '\n').toString();
  const missing = listing.split('\n').filter((line) => line.endsWith(' missing')).map((line) => line.slice(0, 40));
  for (let i = 0; i < missing.length; i += 400)
    git(['-c', 'fetch.negotiationAlgorithm=noop', 'fetch', '-q', 'origin', '--no-tags', '--no-write-fetch-head',
      '--filter=blob:none', ...(trees ? ['--depth=1'] : []), '--stdin'], missing.slice(i, i + 400).join('\n') + '\n');
}
fetchObjects(tags.map((tag) => tag.commit), true);

const modules = ['sw', 'sd', 'sc', 'chart2', 'oox', 'sfx2', 'svx', 'filter', 'writerperfect', 'writerfilter', 'xmloff',
  'desktop', 'vcl', 'editeng', 'drawinglayer', 'sot', 'forms', 'unotools', 'starmath', 'embeddedobj', 'comphelper', 'cui',
  'libreofficekit', 'framework', 'dbaccess', 'package'];
function documents(commit: string, cwd = repo) {
  const lines = git(['ls-tree', '-r', '-z', commit, '--', ...modules.map((name) => name + '/qa')], undefined, cwd).toString();
  const all = new Map<string, string>();
  for (const line of lines.split('\0')) {
    const match = /^100644 blob ([a-f0-9]{40})\t([^\t\n]+?\.(?:do[ct][xm]?|rtf|xl[st][xmb]?|p(?:pt|ot|ps)[xm]?|o[dt][stp]|fod[stp]|csv|slk|dif))$/i.exec(line);
    if (!match) continue;
    const path = match[2]!;
    if (/\/fail\/|CVE-|fuzz|crash|ofz\d+|pass(word)?protect|encrypted|security|malformed|corrupt|malicious|mozillasec/i.test(path)) continue;
    // Keep CSV inputs, excluding configuration tables and the expected output of other tests.
    if (/\.csv$/i.test(path) && !path.startsWith('sc/qa/unit/data/csv/')) continue;
    all.set(path, match[1]!);
  }
  return all;
}

// Discovery selects the last tag with each version of a document. Normal
// preparation looks up the exact path in the pinned tree, even after a rename.
const main = sources.sources.find((s) => s.name === 'libreoffice')!.git!.commit;
const present = values.discover ? new Set(documents(main, join(LAB, 'cache/git/libreoffice.git')).values()) : new Set<string>();
const known = values.discover ? new Set(inventory(readFileSync(new URL('./history.tsv', import.meta.url), 'utf8')).map((r) => r.sha256)) : new Set<string>();
const paths = new Map<string, string>();
for (const { name, commit } of tags) for (const [path, blob] of documents(commit)) {
  const file = name + '/' + path;
  if (values.discover ? !present.has(blob) : wanted.has(file)) paths.set(blob, file);
}
const objects = [...paths.keys()];
fetchObjects(objects);
const rows: { file: string; sha256: string; app: string; format: string; ids: string[] }[] = [];
for (let start = 0; start < objects.length; start += 32) {
  const batch = objects.slice(start, start + 32);
  const data = git(['cat-file', '--batch'], batch.join('\n') + '\n');
  let offset = 0;
  for (const id of batch) {
    const end = data.indexOf(10, offset);
    const [hash, type, size] = data.toString('ascii', offset, end).split(' ');
    assert.ok(hash === id && type === 'blob' && size && /^\d+$/.test(size), id);
    const bytes = data.subarray(end + 1, end + 1 + Number(size)), sha256 = digest(bytes), file = paths.get(id)!;
    offset = end + 2 + Number(size);
    if (values.discover) {
      if (known.has(sha256)) continue;
      const doc = sniff(bytes, extname(file).slice(1).toLowerCase());
      if (!doc || doc.flags.includes('encrypted')) continue;
      rows.push({ file, sha256, app: doc.app, format: doc.format, ids: idsOf(basename(file)) });
      known.add(sha256);
    } else {
      assert.equal(sha256, wanted.get(file), file);
      const dest = join(root, file);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, bytes, { flag: 'wx' });
      wanted.delete(file);
    }
  }
  assert.equal(offset, data.length);
}

if (values.discover) {
  const numbers = new Set(rows.flatMap(({ ids }) => ids.filter((id) => /^(tdf|fdo)#/.test(id)).map((id) => Number(id.slice(4)))));
  const bugs = await bugsFor([...numbers].sort((a, b) => a - b));
  const lookup = new Map(bugs.map((bug) => [bug.id, bug]));
  const lines = [...pins];
  for (const { file, sha256, app, format, ids } of rows.sort((a, b) => a.file < b.file ? -1 : 1)) {
    const labels = labelsOf(ids, lookup);
    lines.push([sha256, app, format, ids.join(',') || '-', [...labels].join(',') || '-', '-', file].join('\t'));
  }
  writeFileSync(join(dir, 'releases.tsv'), lines.join('\n') + '\n');
  console.log(rows.length, 'different versions from', pins.length, 'tags,', bugs.length, 'public Bugzilla records');
} else {
  assert.equal(wanted.size, 0, 'Missing release document ' + wanted.keys().next().value);
  console.log('Prepared and verified', objects.length, 'release documents');
}
