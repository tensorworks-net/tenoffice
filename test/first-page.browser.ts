// What a browser loads until the first page of a Word document is there, and what that consists of: of a page that only shows
// it, and of one in which it is edited. In Chromium, because what is loaded with import() depends on the document, and with
// rolldown, because that is what divides an application of Vite (which comes with vitest).
//
//   ./dev light node test/first-page.browser.ts
//   … --why core/chart        what brings that part in, for each page
//   … --modules               every module by itself, not only their directories
//   … --keep ~/tenoffice/tmp/kept.json      what is loaded now, for later runs to compare with. It belongs in test/first-page:
//                             TENOFFICE_HOST=server2 ./dev pull tenoffice/tmp/kept.json test/first-page/
//   … --fonts directory       what tools/fonts/pack.ts made
//
// If a page is larger than it may be, it says which modules are new or have grown since `kept.json`.
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { rolldown } from 'rolldown';
import { invoice } from '../examples/word/invoice.ts';
import { letter } from '../examples/word/letter.ts';
import { report } from '../examples/word/report.ts';
import { write } from '../src/index.ts';
import { openBrowser } from '../tools/browser.ts';

// KB that we allow, compressed. The report has pictures, shapes and a chart in it.
const LETTER = { show: 240, edit: 320 }, MOST: Readonly<Record<string, typeof LETTER>> = { letter: LETTER, invoice: LETTER, report: { show: 300, edit: 375 } };
const { values: { why, modules, keep, fonts = join(homedir(), 'tenoffice/font-pack') } } = parseArgs({ options: { why: { type: 'string' }, modules: { type: 'boolean' }, keep: { type: 'string' }, fonts: { type: 'string' } } });
if (!existsSync(join(fonts, 'index.json'))) throw new Error(`No fonts in ${fonts}: without them no page is laid out, and what is loaded until then says nothing`);
// What the pages have loaded: of each module its bytes, before they are compressed, and by their numbers the pages that it is in.
type Sizes = ReadonlyMap<string, number>;
interface Kept { readonly pages: readonly string[]; readonly modules: Readonly<Record<string, readonly [bytes: number, ...pages: number[]]>> }
const HERE = join(import.meta.dirname, 'first-page'), KEPT = join(HERE, 'kept.json'), kept: Kept = existsSync(KEPT) ? JSON.parse(await readFile(KEPT, 'utf8')) as Kept : { pages: [], modules: {} };
const now = new Map<string, Sizes>();
const named = (id: string): string => relative(join(import.meta.dirname, '..'), id).replace(/^src\//, '');

const imported = new Map<string, readonly string[]>();
const bundle = await rolldown({
  input: { show: join(HERE, 'show.ts'), edit: join(HERE, 'edit.ts') }, platform: 'browser', resolve: { conditionNames: ['source', 'import', 'browser', 'default'] },
  plugins: [{ name: 'imports', buildEnd() { for (const id of this.getModuleIds()) { const { importedIds, dynamicallyImportedIds } = this.getModuleInfo(id)!; imported.set(named(id), [...importedIds, ...dynamicallyImportedIds].map(named)); } } }],
});
interface Chunk {
  readonly code: string;
  readonly packed: number;                 // bytes, compressed
  readonly modules: readonly (readonly [name: string, length: number])[];
}
const { output } = await bundle.generate({ format: 'esm', minify: true });
const chunks = new Map<string, Chunk>(output.flatMap((one) => (one.type === 'chunk' ? [[`/${one.fileName}`, { code: one.code, packed: gzipSync(one.code).length, modules: Object.entries(one.modules).flatMap(([id, { renderedLength }]) => (renderedLength ? [[named(id), renderedLength] as const] : [])) }] as const] : [])));
type Loaded = ReadonlySet<string>;

let file: Uint8Array = new Uint8Array();
const server = createServer(({ url = '/' }, response) => {
  const chunk = chunks.get(url), font = join(fonts, url.slice('/fonts/'.length));
  if (chunk) response.setHeader('content-type', 'text/javascript').end(chunk.code);
  else if (url === '/document.docx') response.end(file);
  else if (url.startsWith('/fonts/')) { if (existsSync(font)) void readFile(font).then((data) => response.end(data)); else response.writeHead(404).end(); }
  else response.setHeader('content-type', 'text/html').end(`<!doctype html><meta charset=utf-8><body><script type=module src=/${url.slice(2)}.js></script>`);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

const browser = await openBrowser('chromium'), wrong: string[] = [];
for (const [name, document] of Object.entries({ letter, invoice, report: report() })) {
  file = await write(document);
  for (const kind of ['show', 'edit'] as const) {
    const page = await browser.newPage(), loaded = new Set<string>();
    page.on('response', (response) => { const { pathname } = new URL(response.url()); if (chunks.has(pathname)) loaded.add(pathname); });
    page.on('pageerror', (error) => { wrong.push(`${name}, ${kind}: ${error.stack}`); });
    const until = async (sign: string): Promise<Loaded> => {
      await page.waitForFunction(`globalThis.${sign}`, undefined, { timeout: 60_000, polling: 1 }).catch((error: Error) => { wrong.push(`${name}, ${kind}: ${error.message}`); });
      return new Set(loaded);
    };
    // What comes next is held back, or it would be counted as well.
    let go = (): void => undefined;
    const isOver = new Promise<void>((done) => { go = done; });
    await page.route((url) => /\/speak[-.\w]*\.js$/.test(url.pathname), async (route) => { await isOver; await route.continue(); });
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/?${kind}`);
    const first = await until('ready');
    go();
    const all = await until('spoken');
    await page.close();
    tell(`${name}, to ${kind}`, first, all, MOST[name]![kind]);
  }
}
await browser.close();
server.close();
if (keep) {
  const pages = [...now.keys()], bytes = new Map([...now.values()].flatMap((sizes) => [...sizes])), names = [...bytes.keys()].sort();
  const lines = names.map((name) => `  ${JSON.stringify(name)}: ${JSON.stringify([bytes.get(name), ...pages.flatMap((page, i) => (now.get(page)!.has(name) ? [i] : []))])}`);
  await writeFile(keep, `{\n "pages": ${JSON.stringify(pages)},\n "modules": {\n${lines.join(',\n')}\n }\n}\n`);
}
console.log(wrong.length ? `Wrong:\n${wrong.join('\n')}` : 'All as small as they should be');
process.exitCode = wrong.length ? 1 : 0;

function tell(what: string, first: Loaded, all: Loaded, most: number): void {
  const later = [...all].filter((path) => !first.has(path)), size = sizeOf(first);
  console.log(`${what}: ${Math.round(size / 1000)} KB compressed in ${first.size} scripts, and ${Math.round(sizeOf(later) / 1000)} for screen readers when it is painted${size > most * 1000 ? `; more than ${most}` : ''}`);
  const sizes: Sizes = new Map([...first].flatMap((path) => chunks.get(path)!.modules));
  now.set(what, sizes);
  if (size > most * 1000) wrong.push(`${what}: ${Math.round(size / 1000)} KB, not ${most}. ${grown(what, sizes)}`);
  // Of a script that is compressed as a whole each module gets as much as its part of it.
  const parts = new Map<string, number>();
  for (const path of first) {
    const { modules: inside, packed } = chunks.get(path)!, whole = inside.reduce((sum, [, length]) => sum + length, 0);
    for (const [module, length] of inside) {
      const part = modules ? module : dirname(module);
      parts.set(part, (parts.get(part) ?? 0) + (length / whole) * packed);
    }
  }
  console.log([...parts].toSorted(([, a], [, b]) => b - a).filter(([, part]) => part >= (modules ? 700 : 1000)).map(([part, bytes]) => `  ${(bytes / 1000).toFixed(1).padStart(6)}  ${part}`).join('\n'));
  if (why) console.log(`  ${why}: ${chain(`test/first-page/${what.split(' ').at(-1)}.ts`, new Set([...first].flatMap((path) => chunks.get(path)!.modules.map(([module]) => module)))) ?? 'is not there'}`);
}

// What a page has that it had not, or not as much of. What is compressed makes about a third of these bytes.
function grown(what: string, sizes: Sizes): string {
  const page = kept.pages.indexOf(what), had = (module: string): number => { const [bytes = 0, ...pages] = kept.modules[module] ?? []; return pages.includes(page) ? bytes : 0; };
  const more = [...sizes].map(([module, bytes]) => ({ module, isNew: !had(module), by: bytes - had(module) })).filter(({ by }) => by > 100).sort((a, b) => b.by - a.by), rest = more.slice(15);
  if (!more.length) return 'Nothing has grown since it was kept';
  const said = (bytes: number, name: string): string => `${(bytes / 1000).toFixed(1).padStart(8)}  ${name}`;
  return ['Grown since it was kept, in KB before compression:', ...more.slice(0, 15).map(({ module, isNew, by }) => said(by, module + (isNew ? ', which is new' : ''))),
    ...(rest.length ? [said(rest.reduce((sum, { by }) => sum + by, 0), `${rest.length} others`)] : [])].join('\n');
}

function sizeOf(paths: Iterable<string>): number { return [...paths].reduce((sum, path) => sum + chunks.get(path)!.packed, 0); }

// The shortest way of imports to a part, through what has been loaded, and the index files, of which nothing is.
function chain(start: string, there: ReadonlySet<string>): string | undefined {
  const from = new Map<string, string | undefined>([[start, undefined]]);
  for (const [at] of from) {
    if (at.startsWith(why!) && there.has(at)) {
      const way: string[] = [];
      for (let step: string | undefined = at; step; step = from.get(step)) way.unshift(step);
      return way.join(' → ');
    }
    for (const next of imported.get(at) ?? []) if ((there.has(next) || next.endsWith('/index.ts')) && !from.has(next)) from.set(next, at);
  }
  return undefined;
}
