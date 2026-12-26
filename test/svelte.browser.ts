// The package as others get it: packed, installed in an application of Svelte and Vite (examples/svelte) and one of SvelteKit
// (test/svelte/kit, with the same components), and used there: types, chunks, on the server, while developing and built. Then the
// applications are used, in Chromium.
//
//   ./dev light node test/svelte.browser.ts                   everything
//   ./dev light node test/svelte.browser.ts --steps build,built     some of the steps, with what the last run has left; this one takes seconds
//   … --only vite (or kit)   --files word,sheet,slide,office,phone   --browser firefox (or webkit)   --pictures directory   --fonts directory (which tools/fonts/pack.ts made)
//   … --all                                                       names every script of the first page, not only the largest
//
// The steps: pack, install, copy (our components and files), types, build, and to use them: built, dev.
//
// Works in ~/tenoffice/tmp/svelte. Neither the applications nor what they install are dependencies of ours.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import type { Browser, Page } from 'playwright';
import { company } from '../examples/slides/company.ts';
import { budget } from '../examples/sheets/budget.ts';
import { sheetOfSales } from '../examples/sheets/export.ts';
import { letter } from '../examples/word/letter.ts';
import { write } from '../src/index.ts';
import { type BrowserName, isBrowser, openBrowser } from '../tools/browser.ts';
import { entryPoints } from '../tools/size.ts';
import { book } from './book.ts';
import { tryOffice } from './svelte/office.ts';
import { PHONE, tryPhone } from './svelte/phone.ts';
import { trySheet } from './svelte/sheet.ts';
import type { Trial } from './svelte/trial.ts';
import { tryWord } from './svelte/word.ts';

const { values: { only, steps = 'pack,install,copy,types,build,built,dev', files: kinds = 'word,sheet,slide,office,phone', browser: asked = 'chromium', pictures, fonts = join(homedir(), 'tenoffice/font-pack'), profile, all } } = parseArgs({ options: { browser: { type: 'string' }, profile: { type: 'boolean', default: false }, all: { type: 'boolean' }, only: { type: 'string' }, steps: { type: 'string' }, files: { type: 'string' }, pictures: { type: 'string' }, fonts: { type: 'string' } } });
if (!isBrowser(asked)) throw new Error(`There is no browser ${asked}`);
const engine: BrowserName = asked;
const has = (step: string): boolean => steps.split(',').includes(step), uses = (kind: string): boolean => kinds.split(',').includes(kind);
const HERE = import.meta.dirname, ROOT = join(HERE, '..'), WORK = join(homedir(), 'tenoffice/tmp/svelte'), PACKAGE = '@tensorworks-net/tenoffice';
const SOURCES: Readonly<Record<string, string>> = { vite: join(ROOT, 'examples/svelte'), kit: join(HERE, 'svelte/kit') };
const HINTS = /scroll-linked|interactive-widget|preloaded using link preload/; // of browsers, about what others know or do faster
const STATIC: Readonly<Record<string, string>> = { vite: 'public', kit: 'static' };
const { NODE_OPTIONS: _, ...env } = process.env;  // the condition `source` is only for our own tree
const apps = ['vite', 'kit'].filter((app) => !only || app === only);

let failed = 0;
const said = (what: string, value: unknown = ''): void => { console.log(`${what}${value === '' ? '' : `: ${typeof value === 'string' ? value : JSON.stringify(value)}`}`); };
function check(what: string, isRight: boolean, seen: unknown = ''): void {
  if (!isRight) failed++;
  said(`${isRight ? 'ok    ' : 'WRONG '} ${what}`, seen);
}
function run(where: string, command: string, args: readonly string[]): string {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd: where, env, encoding: 'utf8', maxBuffer: 1 << 28 }), text = `${stdout}${stderr}`;
  check(`${[command, ...args].join(' ').slice(0, 90)} in ${where.slice(WORK.length + 1)}`, status === 0, status === 0 ? '' : `\n${text.slice(-4000)}`);
  return text;
}

// ---- the package ----

async function pack(): Promise<void> {
  const tree = join(WORK, 'tree');
  await rm(tree, { recursive: true, force: true });
  await mkdir(tree, { recursive: true });
  await rm(await archive(), { force: true });
  for (const name of ['src', 'package.json', 'tsconfig.json', 'tsconfig.build.json', 'README.md', 'LICENSE']) await cp(join(ROOT, name), join(tree, name), { recursive: true });
  await symlink(join(homedir(), 'tenoffice/node_modules'), join(tree, 'node_modules'));
  // As two steps, for one with a wrong type somewhere is still worth trying.
  run(tree, 'npm', ['run', 'build']);
  run(tree, 'npm', ['pack', '--ignore-scripts', '--silent', '--pack-destination', WORK]);
  const names = run(WORK, 'tar', ['tzf', await archive()]).split('\n').filter(Boolean);
  const strange = names.filter((name) => !/^package\/(?:dist\/.*\.(?:js|d\.ts)|package\.json|README\.md|LICENSE)$/.test(name) || /\.(?:test|fuzz|corpus)\.|testing/.test(name));
  check(`${names.length} files are packed, and nothing that is only for us`, names.length > 1000 && strange.length === 0, strange.slice(0, 20));
  const maps = spawnSync('grep', ['-rl', 'sourceMappingURL', join(tree, 'dist')], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  check('no source map is named', maps.length === 0, maps.slice(0, 5));
}
const archive = async (): Promise<string> => join(WORK, (await readdir(WORK)).find((name) => name.endsWith('.tgz')) ?? 'there is no archive');

// ---- the applications ----

async function install(app: string): Promise<void> {
  const place = join(WORK, app);
  await mkdir(place, { recursive: true });
  for (const name of await readdir(place)) if (name !== 'node_modules') await rm(join(place, name), { recursive: true }); // what an earlier run has left
  await cp(join(SOURCES[app]!, 'package.json'), join(place, 'package.json'));
  await rm(join(place, 'node_modules', PACKAGE), { recursive: true, force: true });
  const before = failed;
  run(place, 'npm', ['install', '--no-audit', '--no-fund', '--prefer-offline', await archive()]);
  if (failed > before) throw new Error(`${app} cannot be installed, so there is nothing else to see`);
}

async function copy(app: string): Promise<void> {
  const place = join(WORK, app);
  await cp(SOURCES[app]!, place, { recursive: true, filter: (path) => !/package\.json$|node_modules/.test(path) });
  await cp(join(SOURCES['vite']!, 'src/components'), join(place, 'src/components'), { recursive: true });
  if (app === 'vite') await writeFile(join(place, 'tsconfig.json'), (await readFile(join(place, 'tsconfig.json'), 'utf8')).replace('"customConditions": ["source"], ', '')); // which are not in the package
  const files = join(place, STATIC[app]!);
  await mkdir(files, { recursive: true });
  await Promise.all(Object.entries({ 'letter.docx': write(letter), 'secret.docx': write(letter, 'docx', { password: 'secret' }), 'budget.xlsx': write(budget), 'book.docx': write(book(300)), 'long.docx': write(book(1600)), 'sales.xlsx': write(sheetOfSales(50_000)), 'company.pptx': write(company) })
    .map(async ([name, data]) => writeFile(join(files, name), await data)));
}

// Everything that can be imported, with the types of an application that also looks into those of its packages.
async function checkTypes(): Promise<void> {
  const place = join(WORK, apps[0]!), names = entryPoints().map((entry) => (entry ? `${PACKAGE}/${entry}` : PACKAGE));
  await writeFile(join(place, 'all.ts'), names.map((name, i) => `export * as m${i} from '${name}';\n`).join(''));
  await writeFile(join(place, 'all.mjs'), `const failed = [];\nfor (const name of ${JSON.stringify(names)}) await import(name).catch((error) => { failed.push(name + ': ' + error.message); });\nconsole.log(failed.length ? failed.join('\\n') : 'all there', typeof document);\nprocess.exit(failed.length);\n`);
  run(place, 'node', ['all.mjs']);         // and so on a server, where there is no document
  for (const [module, resolution] of [['ESNext', 'bundler'], ['Node16', 'node16'], ['NodeNext', 'nodenext']] as const) {
    await writeFile(join(place, 'tsconfig.all.json'), JSON.stringify({ compilerOptions: { target: 'ES2024', module, moduleResolution: resolution, lib: ['ES2024', 'DOM', 'DOM.Iterable'], types: [], strict: true, noEmit: true, skipLibCheck: false }, files: ['all.ts'] }));
    run(place, 'npx', ['tsc', '-p', 'tsconfig.all.json']);
  }
  for (const app of apps) run(join(WORK, app), 'npm', ['run', 'check']);
}

// ---- in the browser ----

const MODES: Readonly<Record<string, readonly (readonly [mode: string, port: number, command: readonly string[], path: string])[]>> = {
  vite: [['built', 5181, ['npx', 'vite', 'preview', '--port', '5181', '--strictPort'], '/'], ['dev', 5182, ['npx', 'vite', '--port', '5182', '--strictPort'], '/']],
  kit: [['built', 5183, ['node', 'build'], '/lazy'], ['dev', 5184, ['npx', 'vite', 'dev', '--port', '5184', '--strictPort'], '/lazy']],
};

async function serve(place: string, port: number, [command, ...args]: readonly string[]): Promise<ChildProcess> {
  const answers = (): Promise<boolean> => fetch(`http://localhost:${port}/`).then(({ ok }) => ok, () => false);
  if (await answers()) throw new Error(`Port ${port} is taken, perhaps by what a run that was stopped has left`);
  const server = spawn(command!, args, { cwd: place, env: { ...env, PORT: String(port), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  servers.add(server);
  let output = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (data) => { output += data; });
  for (let i = 0; i < 400; i++) { // the disk is slow when many work there
    if (await answers()) return server;
    await new Promise((done) => setTimeout(done, 500));
  }
  stop(server);
  throw new Error(`${command} does not answer: ${output.slice(-2000)}`);
}

async function use(browser: Browser, app: string, mode: string, address: string, onPhone = false): Promise<void> {
  const name = `${app}, ${mode}${engine === 'chromium' ? '' : `, ${engine}`}`, isBuilt = mode === 'built', context = await browser.newContext(onPhone ? { ...PHONE, ...(engine !== 'firefox' && { isMobile: true }) } : { viewport: { width: 1200, height: 900 } });
  // The fonts are thousands of files, which are not copied for every build.
  await context.route(({ pathname }) => pathname.startsWith('/fonts/'), async (route) => { await route.fulfill({ path: join(fonts, new URL(route.request().url()).pathname.replace(/^\/fonts\//, '')) }); });
  context.on('page', (page) => {
    page.on('pageerror', (error) => check(`${name}: no error`, false, error.stack ?? error.message));
    page.on('console', (message) => { if ((message.type() === 'error' || message.type() === 'warning') && !HINTS.test(message.text())) check(`${name}: nothing to complain of`, false, message.text()); });
  });
  const open = async (file?: string): Promise<Page> => {
    const page = await context.newPage(), loaded: Promise<readonly [string, number]>[] = [];
    if (!file) {
      await page.goto(address);
      await page.waitForSelector('input[type=file]');
      return page;
    }
    let times = 0;                         // while developing Vite loads a page again when it has found something to prepare
    page.on('load', () => { if (page.url() !== 'about:blank' && times++) check(`${name}, ${file}: loaded only once`, false); });
    page.on('response', (response) => { if (/\.(?:js|css|ts|svelte)(?:\?|$)/.test(response.url())) loaded.push(response.body().then((data) => [response.url(), gzipSync(data).length] as const, () => [response.url(), 0] as const)); });
    const start = performance.now();
    await page.goto(`${address}?url=/${file}`);
    await page.waitForSelector('.page canvas', { timeout: 120_000 });
    const milliseconds = Math.round(performance.now() - start), sizes = await Promise.all(loaded);
    if (!isBuilt) said(`       ${name}, ${file}: ${loaded.length} scripts and styles, first page after ${milliseconds} ms`);
    else said(`       ${name}, ${file}: ${sizes.length} scripts and styles, ${Math.round(sizes.reduce((sum, [, size]) => sum + size, 0) / 1000)} KB compressed, first page after ${milliseconds} ms. The largest: ${sizes.toSorted(([, a], [, b]) => b - a).slice(0, all ? Infinity : 12).map(([url, size]) => `${url.split('/').at(-1)!.replace(/-[\w-]{8}\./, '.')} ${Math.round(size / 1000)}`).join(', ')}`);
    return page;
  };
  const trial: Trial = {
    name, browser: engine, profile, check, say: said, open,
    picture: async (page, what) => { if (pictures) await page.screenshot({ path: join(pictures, `${app}-${isBuilt ? 'built' : 'dev'}-${engine === 'chromium' ? '' : `${engine}-`}${what}.png`) }); },
  };
  const trials: Readonly<Record<string, () => Promise<void>>> = onPhone ? { phone: () => tryPhone(trial) } : {
    word: () => tryWord(trial), sheet: () => trySheet(trial), slide: () => trySlide(trial),
    office: () => tryOffice(trial, join(WORK, app, STATIC[app]!), { everyFormat: app === 'vite' && isBuilt }),
  };
  for (const [kind, work] of Object.entries(trials)) if (uses(kind)) await work().catch((error: Error) => { check(`${name}: ${kind}`, false, error.stack); }); // and on with the others
  await context.close();
}

async function trySlide({ name, check, open, picture }: Trial): Promise<void> {
  const page = await open('company.pptx');
  await page.waitForFunction(() => (document.querySelector('.page')?.textContent ?? '').length > 20, undefined, { timeout: 20_000 }).catch(() => undefined);
  check(`${name}: a slide`, (await page.locator('.page').textContent() ?? '').length > 20);
  await picture(page, 'slide');
  await page.close();
}

// ---- all of it ----

if (pictures) await mkdir(pictures, { recursive: true });
if (has('pack')) await pack();
for (const app of apps) {
  if (has('install')) await install(app);
  if (has('install') || has('copy')) await copy(app);
}
if (has('types')) await checkTypes();
for (const app of has('build') ? apps : []) {
  const place = join(WORK, app), output = run(place, 'npm', ['run', 'build']), chunks = output.split('\n').filter((line) => /\.js\s+[\d.,]+ kB/.test(line));
  said(`       ${app}: ${chunks.length} chunks. The largest`, `\n${chunks.toSorted((a, b) => sizeIn(b) - sizeIn(a)).slice(0, 8).join('\n')}`);
}
const servers = new Set<ChildProcess>(), stop = (server: ChildProcess): void => { if (servers.delete(server) && server.exitCode === null && server.signalCode === null) process.kill(-server.pid!); };
process.on('exit', () => { servers.forEach(stop); }); // also when something was thrown that nobody caught
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => { process.exit(1); });
const browser = has('built') || has('dev') ? await openBrowser(engine) : undefined;
for (const app of browser ? apps : []) {
  for (const [mode, port, command, path] of MODES[app]!) {
    if (!has(mode)) continue;
    const address = `http://localhost:${port}`;
    let server: ChildProcess | undefined;
    try {
      server = await serve(join(WORK, app), port, command);
      if (app === 'kit') {
        const html = await (await fetch(address)).text();
        check(`${app}, ${mode}: rendered on the server`, html.includes('3 views, on the server'), /<p>.*?<\/p>/.exec(html)?.[0] ?? html.slice(0, 500));
      }
      if (kinds !== 'phone') await use(browser!, app, mode, address + path);
      if (uses('phone')) await use(browser!, app, mode, address + path, true);
    } catch (error) {
      check(`${app}, ${mode}`, false, String((error as Error).stack));
    } finally {
      if (server) stop(server);
    }
  }
}
await browser?.close();
console.log(failed ? `${failed} things are wrong` : 'All is right');
process.exitCode = failed ? 1 : 0;

function sizeIn(line: string): number { return Number(/([\d.,]+) kB/.exec(line)?.[1]?.replaceAll(',', '') ?? 0); }
