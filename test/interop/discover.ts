// Maintainer tool, separate from the offline release run. Use only with public repositories and issue numbers.
//   ./dev long node test/interop/discover.ts ~/tenoffice/tmp/<work>
// Keeps the upstream query results in <work> so that a second run need not contact either service.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { LAB } from '../../tools/corpus/source.ts';
import { corpus } from '../../tools/documents.ts';
import sources from '../../tools/corpus/sources.json' with { type: 'json' };
import { collection, origins } from './origins.ts';

const dir = process.argv[2];
if (!dir) throw Error('Give a scratch directory for the query results and inventory');
await mkdir(dir, { recursive: true });
const projects = ['libreoffice', 'openoffice', 'openoffice-org'];
const revisions = projects.map((name) => sources.sources.find((s) => s.name === name)!.git!);
const revision = revisions[0]!.commit;
type Link = [path: string, line: number, name: string, test: string | null];
interface Bug { id: number; summary: string; creation_time: string; component: string; resolution: string }

async function cached<T>(name: string, load: () => Promise<T>): Promise<T> {
  const file = join(dir!, name + '.json');
  try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const data = await load();
  await writeFile(file, JSON.stringify(data));
  return data;
}

async function get(url: string): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw Error(url + ' returned ' + response.status);
  return response;
}

// Keep only the test's location, any issue number in its name and the document it names.
const qa = await cached<Link[]>('qa-complete', async () => {
  const paths = execFileSync('git', ['--no-lazy-fetch', 'ls-tree', '-r', '--name-only', revision, '--',
    'sw/qa', 'sd/qa/unit', 'sc/qa/unit', 'chart2/qa/extras', 'oox/qa/unit', 'xmloff/qa/unit', 'svx/qa/unit',
    'vcl/qa/cppunit/pdfexport', 'sd/qa/filter/eppt'],
    { cwd: join(LAB, 'cache/git/libreoffice.git'), encoding: 'utf8', maxBuffer: 4_000_000 });
  const links: Link[] = [];
  for (const path of paths.split('\n').filter((p) => p.endsWith('.cxx'))) {
    const tests = await cached<Link[]>('links-' + path.replaceAll('/', '_'), async () => {
      const code = await (await get('https://raw.githubusercontent.com/LibreOffice/core/' + revision + '/' + path)).text();
      await wait(200);
      return mentions(path, code);
    });
    links.push(...tests);
  }
  return links;
});

function mentions(path: string, code: string): Link[] {
  const links: Link[] = [];
  let test: string | null = null;
  for (const [i, line] of code.split('\n').entries()) {
    if (/^(?:CPPUNIT_TEST_FIXTURE|DECLARE_\w+_TEST|void )/.test(line)) test = line.match(/(?:tdf|fdo|bnc|ooo)\d{4,6}/i)?.[0]?.toLowerCase() ?? null;
    for (const match of line.matchAll(/"([^"\n]+\.(?:do[ct][xm]?|rtf|xl[st][xmb]?|p(?:pt|ot|ps)[xm]?|o[dt][stp]|fod[stp]|csv|slk|dif))"/ig)) links.push([path, i + 1, basename(match[1]!), test]);
    if (/^\}/.test(line)) test = null;
  }
  return links;
}

const byName = Map.groupBy(qa, (row) => row[2]);
const candidates = (await corpus()).flatMap(({ path, copies = [], flags, sha256, app, format }) =>
  [path, ...copies].filter((p) => projects.includes(p.split('/')[0]!)).map((file) => ({ file, name: basename(file), sha256, app, format, flags })));
const paths = Map.groupBy(candidates, ({ name }) => name);
const idsOf = (name: string): string[] => Array.from(name.matchAll(/(tdf|fdo|bnc|ooo|^n|(?:^|_)i)[-_#]?(\d{4,6})(?!\d)/ig), (match) => {
  const prefix = match[1]!.replace('_', '').toLowerCase();
  return (prefix === 'ooo' ? 'i' : prefix === 'n' ? 'bnc' : prefix) + '#' + match[2];
});
const rows = [];
for (const { file, name, sha256, app, format, flags } of candidates) {
  const ids = origins.get(file)?.issues ?? idsOf(name);
  if (name === 'conditional_array_calculation_test_cases.xls' && file.startsWith('openoffice-org/')) ids.push('i#4070', 'i#4485');
  if (name === 'bug171781_delete_object_chart_area.ods') ids.push('tdf#171781');
  // Do not assign a test just because another module also has an empty.docx.
  const links = byName.get(name)?.filter(([path]) => file.startsWith('libreoffice/' + path.split('/')[0] + '/')) ?? [];
  const siblings = paths.get(name)!.filter((other) => other.file.split('/')[1] === file.split('/')[1]);
  const link = siblings.length === 1 ? links[0] : links.find(([path]) => file.startsWith('libreoffice/' + path.slice(0, path.lastIndexOf('/') + 1)) &&
    siblings.filter((other) => other.file.startsWith('libreoffice/' + path.slice(0, path.lastIndexOf('/') + 1))).length === 1);
  if (!ids.length && link?.[3]) ids.push(...idsOf(link[3]));
  if (!ids.length && !link && !collection(file) && !origins.has(file)) continue;
  if (flags.includes('encrypted') || flags.includes('expected-fail')) { console.error('Excluded', flags, file); continue; }
  rows.push({ file, sha256, app, format, ids, test: link ? link[0] + '#L' + link[1] : '-' });
}

const numbers = [...new Set(rows.flatMap(({ ids }) => ids.filter((id) => /^(tdf|fdo)#/.test(id)).map((id) => Number(id.slice(4)))))].sort((a, b) => a - b);
const facts = await cached<Bug[]>('bugs', async () => {
  const bugs: Bug[] = [];
  for (let i = 0; i < numbers.length; i += 120) {
    const response = await get('https://bugs.documentfoundation.org/rest/bug?id=' + numbers.slice(i, i + 120).join(',') +
      '&include_fields=id,summary,creation_time,component,resolution&permissive=1');
    bugs.push(...(await response.json() as { bugs: Bug[] }).bugs);
    await wait(700);
  }
  return bugs;
});
const lookup = new Map(facts.map((bug) => [bug.id, bug]));
const lines = revisions.map(({ url, commit }, i) => ['#', projects[i], url, commit].join('\t'));
for (const { file, app, format, sha256, ids, test } of rows.sort((a, b) => a.file < b.file ? -1 : 1)) {
  const bugs = ids.flatMap((id) => /^(tdf|fdo)#/.test(id) ? lookup.get(Number(id.slice(4))) ?? [] : []);
  // The search labels aid triage. An upstream test may exercise more than the title of the bug says.
  const labels = new Set(bugs.flatMap((b) => [b.creation_time.slice(0, 4), ...b.summary.toLowerCase().match(/\b(?:fileopen|filesave|export|import|docx?|xlsx?|xlsb|pptx?|rtf|word|excel|powerpoint|ooxml|chart|table|formula|image|text|formatting)\b/g) ?? []]));
  lines.push([sha256, app, format, ids.join(',') || '-', [...labels].join(',') || '-', test, file].join('\t'));
}
console.log(rows.length, 'files,', facts.length, 'public Bugzilla records');
await writeFile(join(dir, 'history.tsv'), lines.join('\n') + '\n');
