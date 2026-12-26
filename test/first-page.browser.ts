// What a browser loads until the first page of a Word document is there, and what that consists of: of a page that only shows
// it, and of one in which it is edited. In Chromium, because what is loaded with import() depends on the document, and with
// rolldown, because that is what divides an application of Vite (which comes with vitest).
//
//   ./dev light node test/first-page.browser.ts --fonts <what tools/fonts/pack.ts made>
//   … --why core/chart        what brings that part in, for each page
//   … --modules               every module by itself, not only their directories
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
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

// KB that we allow, compressed, so that they do not grow without anybody seeing it. The goal is 200 to show a letter and 300 to
// edit it. The report has pictures, shapes and a chart in it.
const MOST: Readonly<Record<string, { readonly show: number; readonly edit: number }>> = { letter: { show: 240, edit: 306 }, invoice: { show: 240, edit: 306 }, report: { show: 295, edit: 362 } };
const { values: { why, modules, fonts = join(homedir(), 'tenoffice/font-pack') } } = parseArgs({ options: { why: { type: 'string' }, modules: { type: 'boolean' }, fonts: { type: 'string' } } });
if (!existsSync(join(fonts, 'index.json'))) throw new Error(`No fonts in ${fonts}: without them no page is laid out, and what is loaded until then says nothing`);
const HERE = join(import.meta.dirname, 'first-page'), named = (id: string): string => relative(join(import.meta.dirname, '..'), id).replace(/^src\//, '');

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
console.log(wrong.length ? `Wrong:\n${wrong.join('\n')}` : 'All as small as they should be');
process.exitCode = wrong.length ? 1 : 0;

function tell(what: string, first: Loaded, all: Loaded, most: number): void {
  const later = [...all].filter((path) => !first.has(path)), size = sizeOf(first);
  console.log(`${what}: ${Math.round(size / 1000)} KB compressed in ${first.size} scripts, and ${Math.round(sizeOf(later) / 1000)} for screen readers when it is painted${size > most * 1000 ? `; more than ${most}` : ''}`);
  if (size > most * 1000) wrong.push(`${what}: ${Math.round(size / 1000)} KB`);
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
