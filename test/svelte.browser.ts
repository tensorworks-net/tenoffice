// The package as others get it: packed, installed in an application of Svelte and Vite (examples/svelte) and one of SvelteKit
// (test/svelte/kit, with the same components), and used there: types, chunks, on the server, while developing and built. Then the
// applications are used, in Chromium.
//
//   ./dev light node test/svelte.browser.ts                   everything
//   ./dev light node test/svelte.browser.ts --steps build,built     some of the steps, with what the last run has left; this one takes seconds
//   … --only vite (or kit)   --files word,sheet,slide   --pictures directory   --fonts directory (which tools/fonts/pack.ts made)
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
import { sheetOfSales } from '../examples/sheets/export.ts';
import { letter } from '../examples/word/letter.ts';
import { write } from '../src/index.ts';
import { openBrowser } from '../tools/browser.ts';
import { entryPoints } from '../tools/size.ts';
import { book } from './book.ts';

const { values: { only, steps = 'pack,install,copy,types,build,built,dev', files: kinds = 'word,sheet,slide', pictures, fonts = join(homedir(), 'tenoffice/font-pack'), profile, all } } = parseArgs({ options: { profile: { type: 'boolean' }, all: { type: 'boolean' }, only: { type: 'string' }, steps: { type: 'string' }, files: { type: 'string' }, pictures: { type: 'string' }, fonts: { type: 'string' } } });
const has = (step: string): boolean => steps.split(',').includes(step), uses = (kind: string): boolean => kinds.split(',').includes(kind);
const HERE = import.meta.dirname, ROOT = join(HERE, '..'), WORK = join(homedir(), 'tenoffice/tmp/svelte'), PACKAGE = '@tensorworks-net/tenoffice';
const SOURCES: Readonly<Record<string, string>> = { vite: join(ROOT, 'examples/svelte'), kit: join(HERE, 'svelte/kit') };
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
  const files = join(place, app === 'kit' ? 'static' : 'public');
  await mkdir(files, { recursive: true });
  await Promise.all(Object.entries({ 'letter.docx': write(letter), 'book.docx': write(book(300)), 'sales.xlsx': write(sheetOfSales(50_000)), 'company.pptx': write(company) })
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

async function use(browser: Browser, app: string, mode: string, address: string): Promise<void> {
  const name = `${app}, ${mode}`, isBuilt = mode === 'built', context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  // The fonts are thousands of files, which are not copied for every build.
  await context.route(({ pathname }) => pathname.startsWith('/fonts/'), async (route) => { await route.fulfill({ path: join(fonts, new URL(route.request().url()).pathname.replace(/^\/fonts\//, '')) }); });
  const open = async (file: string): Promise<{ page: Page; milliseconds: number }> => {
    const page = await context.newPage(), loaded: Promise<readonly [string, number]>[] = [];
    page.on('pageerror', (error) => check(`${name}: no error`, false, error.stack ?? error.message));
    let times = 0;                         // while developing Vite loads a page again when it has found something to prepare
    page.on('load', () => { if (times++) check(`${name}, ${file}: loaded only once`, false); });
    page.on('console', (message) => { if (message.type() === 'error' || message.type() === 'warning') check(`${name}: nothing to complain of`, false, message.text()); });
    page.on('response', (response) => { if (/\.(?:js|css|ts|svelte)(?:\?|$)/.test(response.url())) loaded.push(response.body().then((data) => [response.url(), gzipSync(data).length] as const, () => [response.url(), 0] as const)); });
    const start = performance.now();
    await page.goto(`${address}?url=/${file}`);
    await page.waitForSelector('.page canvas', { timeout: 120_000 });
    const milliseconds = Math.round(performance.now() - start), sizes = await Promise.all(loaded);
    if (!isBuilt) said(`       ${name}, ${file}: ${loaded.length} scripts and styles, first page after ${milliseconds} ms`);
    else said(`       ${name}, ${file}: ${sizes.length} scripts and styles, ${Math.round(sizes.reduce((sum, [, size]) => sum + size, 0) / 1000)} KB compressed, first page after ${milliseconds} ms. The largest: ${sizes.toSorted(([, a], [, b]) => b - a).slice(0, all ? Infinity : 12).map(([url, size]) => `${url.split('/').at(-1)!.replace(/-[\w-]{8}\./, '.')} ${Math.round(size / 1000)}`).join(', ')}`);
    return { page, milliseconds };
  };
  const picture: Picture = async (page, what) => { if (pictures) await page.screenshot({ path: join(pictures, `${app}-${isBuilt ? 'built' : 'dev'}-${what}.png`) }); };

  if (uses('word')) await write300((await open('book.docx')).page, name, picture);
  if (uses('sheet')) await scrollSheet((await open('sales.xlsx')).page, name, picture);
  if (uses('slide')) {
    const { page } = await open('company.pptx');
    await page.waitForFunction(() => (document.querySelector('.page')?.textContent ?? '').length > 20, undefined, { timeout: 20_000 }).catch(() => undefined);
    check(`${name}: a slide`, (await page.locator('.page').textContent() ?? '').length > 20);
    await picture(page, 'slide');
  }
  await context.close();
}

type Picture = (page: Page, what: string) => Promise<void>;

async function scrollSheet(sheet: Page, name: string, picture: Picture): Promise<void> {
  await sheet.waitForTimeout(1000);
  await picture(sheet, 'sheet');
  await writeCells(sheet, name, picture);
  await movePicture(sheet, 'sheet', name, picture);
  await sheet.keyboard.press('Escape');
  // As fast as a wheel is turned, and then so far each time that nothing of what was there can stay.
  const near = await scroll(sheet, 250, 60), far = await profiled(sheet, () => scroll(sheet, 4000, 40));
  check(`${name}: a sheet scrolls`, far.end > 100_000 && near.median < 40 && far.median < 100, { near, far });
  const shown = await sheet.locator('.page').textContent() ?? '';
  check(`${name}: and shows what is there`, /\d{4,}/.test(shown), shown.slice(0, 80));
  await picture(sheet, 'sheet-scrolled');
  await sheet.close();
}

// Beside the table, and not right beside it, where it would grow by a column.
async function writeCells(sheet: Page, name: string, picture: Picture): Promise<void> {
  const box = (await sheet.locator('.page').boundingBox())!, text = async (): Promise<string> => { await sheet.waitForTimeout(300); return await sheet.locator('.page').textContent() ?? ''; };
  const devtools = await sheet.context().newCDPSession(sheet), { keyboard } = sheet;
  await sheet.mouse.click(box.x + box.width - 120, box.y + 200);
  await keyboard.type('=6*7000001');
  const open = await sheet.locator('.cell').textContent();
  check(`${name}: what is being written stands over the cell`, open === '=6*7000001', open);
  await picture(sheet, 'sheet-writing');
  await keyboard.press('Enter');
  check(`${name}: a formula is entered and calculated`, (await text()).includes('42000006') && await sheet.locator('.cell').count() === 0, (await text()).slice(-80));
  for (const composed of ['k', 'か', 'かん']) await devtools.send('Input.imeSetComposition', { text: composed, selectionStart: composed.length, selectionEnd: composed.length });
  await devtools.send('Input.insertText', { text: '漢字' });
  await keyboard.press('Enter');
  check(`${name}: an input method writes in the cell below`, (await text()).includes('漢字'));
  await keyboard.press('Control+z');
  check(`${name}: undo takes back one cell`, !(await text()).includes('漢字') && (await text()).includes('42000006'));
  await keyboard.press('Control+z');
  check(`${name}: and the one before`, !(await text()).includes('42000006'));
  await keyboard.press('Control+Shift+z');
  check(`${name}: redo`, (await text()).includes('42000006'));
}

// A picture is pasted, taken somewhere else and made larger, by the elements above it for who does not see it.
async function movePicture(page: Page, kind: string, mode: string, picture: Picture): Promise<void> {
  type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  const boxes = async (): Promise<Box[]> => (await Promise.all((await page.locator('.page [role=img]').all()).map((one) => one.boundingBox({ timeout: 1000 }).catch(() => null)))).filter((box) => box !== null);
  // The one that is as it should be, as soon as it is there: while developing much is loaded first.
  const find = async (is: (box: Box) => boolean): Promise<Box | undefined> => {
    for (let i = 0; i < 40; i++) {
      const found = (await boxes()).find(is);
      if (found) return found;
      await page.waitForTimeout(250);
    }
    return undefined;
  };
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 4, before = await boxes(), name = `${mode}, ${kind}`;
  await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 120 }), context = canvas.getContext('2d')!;
    context.fillStyle = '#d95f02';
    context.fillRect(0, 0, 160, 120);
    const file = new File([await new Promise<Blob>((done) => { canvas.toBlob((blob) => { done(blob!); }); })], 'orange.png', { type: 'image/png' }), clipboardData = new DataTransfer();
    clipboardData.items.add(file);
    document.querySelector('[contenteditable]')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  const pasted = await find((box) => !before.some((old) => old.x === box.x && old.y === box.y));
  check(`${name}: a picture is pasted`, pasted !== undefined, pasted);
  if (!pasted) return;
  const { x, y, width, height } = pasted, middle = [x + width / 2, y + height / 2] as const;
  await page.mouse.click(...middle);
  await page.waitForTimeout(600);          // or it was a second click
  await picture(page, `${kind}-picture-selected`);
  await page.mouse.down();
  await page.mouse.move(middle[0] - 200, middle[1] + 90, { steps: 6 });
  await picture(page, `${kind}-picture-dragged`);
  await page.mouse.up();
  const moved = await find((box) => near(box.width, width) && near(box.height, height) && (!near(box.x, x) || !near(box.y, y)));
  check(`${name}: and dragged`, moved !== undefined, moved);
  if (!moved) return;
  await picture(page, `${kind}-picture`);
  await page.mouse.move(moved.x + width, moved.y + height);
  await page.mouse.down();
  await page.mouse.move(moved.x + width + 80, moved.y + height + 60, { steps: 6 });
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { buttons: 0 }))); // let go of where nobody saw it
  await page.mouse.up();
  const larger = await find((box) => near(box.width, width + 80));
  check(`${name}: and made larger by its corner`, larger !== undefined && near(larger.height, height + 60), larger ?? await boxes());
  await page.keyboard.press('Control+z');
  check(`${name}: which undo takes back`, await find((box) => near(box.width, width) && near(box.x, moved.x)) !== undefined);
}

// Scrolls by so many pixels in each of some frames, and says how long they took.
const scroll = (page: Page, step: number, count: number): Promise<{ median: number; longest: number; end: number; canvases: number }> => page.evaluate(async ([step, count]) => {
  const element = document.querySelector('.window')!, times: number[] = [];
  let canvases = 0, last = await new Promise<number>(requestAnimationFrame);
  for (let i = 0; i < count; i++) {
    element.scrollTop += step;
    const now = await new Promise<number>(requestAnimationFrame);
    times.push(now - last);
    last = now;
    canvases = Math.max(canvases, document.querySelectorAll('canvas').length);
  }
  times.sort((a, b) => a - b);
  return { median: Math.round(times[count >> 1]!), longest: Math.round(times.at(-1)!), end: Math.round(element.scrollTop), canvases };
}, [step, count] as const);

// With --profile it says as well in which functions the time went, best where they have their names: --steps dev.
async function profiled<T>(page: Page, work: () => Promise<T>): Promise<T> {
  if (!profile) return work();
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Profiler.enable');
  await devtools.send('Profiler.start');
  const result = await work(), { profile: { nodes, samples = [], timeDeltas = [] } } = await devtools.send('Profiler.stop');
  const own = new Map<number, number>(), parents = new Map(nodes.flatMap(({ id, children = [] }) => children.map((child) => [child, id] as const)));
  samples.forEach((id, i) => { own.set(id, (own.get(id) ?? 0) + timeDeltas[i]!); });
  const named = new Map(nodes.map(({ id, callFrame: { functionName, url, lineNumber } }) => [id, `${functionName || '-'} ${url.split('/').at(-1)!.split('?')[0]}:${lineNumber + 1}`]));
  const times = new Map<string, [total: number, self: number]>();
  for (const [id, time] of own) {
    const seen = new Set<string>();
    for (let at: number | undefined = id; at !== undefined; at = parents.get(at)) {
      const name = named.get(at)!, entry = times.get(name) ?? [0, 0];
      if (seen.has(name)) continue;
      seen.add(name);
      times.set(name, [entry[0] + time, entry[1] + (at === id ? time : 0)]);
    }
  }
  for (const by of [0, 1] as const) said(`       ${by ? 'by itself' : 'with all it calls'}\n${[...times].toSorted(([, a], [, b]) => b[by] - a[by]).slice(0, 40).map(([name, time]) => `${String(Math.round(time[by] / 1000)).padStart(7)} ms ${name}`).join('\n')}`);
  return result;
}

async function write300(page: Page, name: string, picture: Picture): Promise<void> {
  const text = async (): Promise<string> => await page.locator('.page').first().textContent() ?? '';
  const says = async (what: string, words: string, isThere = true): Promise<void> => {
    await page.waitForFunction(([words, isThere]) => (document.querySelector('.page')?.textContent ?? '').includes(words) === isThere, [words, isThere] as const, { timeout: 10_000 }).catch(() => undefined);
    const now = await text();
    check(`${name}: ${what}`, now.includes(words) === isThere, now.slice(0, 60));
  };
  const devtools = await page.context().newCDPSession(page);
  await page.waitForFunction(() => document.querySelector('.all')!.clientHeight > 300 * 1000, undefined, { timeout: 120_000 });
  await picture(page, 'word');
  const frames = await profiled(page, () => scroll(page, 5000, 80));
  check(`${name}: 300 pages scroll, and only those in sight are drawn`, frames.canvases <= 4 && frames.end > 300_000 && frames.median < 50, frames);
  await picture(page, 'word-scrolled');
  await page.evaluate(() => { document.querySelector('.window')!.scrollTop = 0; });
  await page.waitForTimeout(300);

  const first = (await page.locator('.page').first().boundingBox())!, at = (x: number, y: number): [number, number] => [first.x + x, first.y + y];
  await page.mouse.click(...at(96, 104));  // before the first letter of the heading
  await page.keyboard.press('Home');
  await page.keyboard.type('Hello ');
  await says('a click and typing', 'Hello Chapter 1');
  await page.waitForTimeout(1100);         // what is typed within a second is one step
  for (const composed of ['k', 'か', 'かn', 'かん', '漢字']) await devtools.send('Input.imeSetComposition', { text: composed, selectionStart: composed.length, selectionEnd: composed.length });
  await picture(page, 'word-composing');
  await devtools.send('Input.insertText', { text: '漢字' });
  await says('an input method', 'Hello 漢字Chapter 1');
  await page.keyboard.press('Control+z');
  await says('undo', 'Hello Chapter 1');
  await page.keyboard.press('Control+z');
  await says('undo again', 'Hello', false);
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('Control+Shift+z');
  await says('redo', 'Hello 漢字Chapter 1');

  await movePicture(page, 'word', name, picture);
  for (let i = 0; i < 2; i++) await page.keyboard.press('Control+z'); // that it was dragged, and pasted
  await page.waitForFunction(() => !document.querySelector('.page [role=img]'), undefined, { timeout: 10_000 }).catch(() => undefined);
  check(`${name}, word: and all of it is gone again`, await page.locator('.page [role=img]').count() === 0 && (await text()).includes('Hello 漢字Chapter 1'));

  await page.mouse.move(...at(150, 200));
  await page.mouse.down();
  await page.mouse.move(first.x + 200, 899, { steps: 3 });
  await page.waitForTimeout(1500);
  const beyond = await page.evaluate(() => document.querySelector('.window')!.scrollTop);
  check(`${name}: held at the lower edge it goes on`, beyond > 300, beyond);
  await page.mouse.up();
  await page.evaluate(() => { document.querySelector('.window')!.scrollTop = 0; });
  await page.waitForTimeout(300);
  await page.mouse.move(...at(150, 200));
  await page.mouse.down();
  await page.mouse.move(...at(400, 300), { steps: 5 });
  await page.mouse.up();
  const marked = await page.locator('.marks i').count();
  check(`${name}: dragging selects lines`, marked > 1, marked);
  await picture(page, 'word-selected');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+End');
  await page.waitForFunction(() => document.querySelector('.window')!.scrollTop > 300_000, undefined, { timeout: 15_000 }).catch(() => undefined);
  await page.keyboard.press('Control+v');
  await page.waitForTimeout(1000);
  const last = await page.locator('.page').last().textContent() ?? '', low = await page.evaluate(() => document.querySelector('.window')!.scrollTop);
  check(`${name}: copied, to the end, and pasted there`, low > 300_000 && last.includes('quick brown fox'), [low, last.slice(-60)]);
  await picture(page, 'word-end');
  const times: number[] = [];
  for (const letter of 'nobody minds') {
    const start = performance.now();
    await page.keyboard.type(letter);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(undefined))));
    times.push(performance.now() - start);
  }
  said(`       ${name}: a letter on the last page takes ${Math.round(times.toSorted((a, b) => a - b)[6]!)} ms, at most ${Math.round(Math.max(...times))}`);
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
const browser = has('built') || has('dev') ? await openBrowser('chromium') : undefined;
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
      await use(browser!, app, mode, address + path);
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
